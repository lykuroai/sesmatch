import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/session-rsc";
import { prisma } from "@/server/db";
import { listProjects } from "@/server/services/projects";
import { listEngineers } from "@/server/services/engineers";
import { passingProjectMatchesForEngineer } from "@/server/services/matching";
import { expandSearchTerms } from "@/server/services/skill-aliases";
import { isNew, PROJECT_WORKFLOW_LABELS, PUBLISH_STATUS_LABELS, REMOTE_LEVEL_LABELS } from "@/lib/constants";
import { IngestPanel } from "@/components/IngestPanel";
import { SavedSearchPanel } from "@/components/SavedSearchPanel";
import { PendingIngestions } from "@/components/PendingIngestions";
import { Pager, parsePage, slicePage } from "@/components/Pager";
import { NewBadge } from "@/components/NewBadge";
import { ProjectImage } from "@/components/ProjectImage";
import { classifyProjectImage } from "@/lib/project-image";
import { SkillChipsInput } from "@/components/SkillChipsInput";

// 一覧のイメージ画像: 案件の内容（業種・案件名・概要・スキル）から種別を判定（表示のみに使用）
const imageKindOf = (p: {
  industry: string | null;
  name: string;
  anonymousSummary: string;
  requiredSkills: { name: string }[];
  preferredSkills: { name: string }[];
}) =>
  classifyProjectImage({
    industry: p.industry,
    name: p.name,
    summary: p.anonymousSummary,
    skills: [...p.requiredSkills, ...p.preferredSkills].map((s) => s.name),
  });

const START_WITHIN_OPTIONS: [string, string][] = [
  ["1", "1か月以内"],
  ["3", "3か月以内"],
  ["6", "6か月以内"],
];

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().toLowerCase();
  const source = sp.source ?? "all"; // all | own | other（掲載元）
  const wf = sp.wf ?? "RECRUITING"; // 案件状況（既定: 募集中）
  const engineerId = sp.engineerId ?? ""; // 対象人材（自社人材）
  const skills = (sp.skills ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const rateMin = sp.rateMin ? parseInt(sp.rateMin) : null; // 万円
  const rateMax = sp.rateMax ? parseInt(sp.rateMax) : null;
  const remote = sp.remote ?? "all";
  const location = sp.location ?? "all";
  const startWithin = sp.start ?? "all"; // 開始時期（か月以内）
  // 対象人材選択時のマッチ条件チップ（トグル式）
  const f90 = sp.f90 === "1"; // マッチ度90%以上
  const frate = sp.frate === "1"; // 単価条件一致
  const fremote = sp.fremote === "1"; // リモート可（出社条件が人材の許容内）
  const fstart = sp.fstart === "1"; // 開始日一致
  const page = parsePage(sp.page);

  // 用語辞書で検索語を同義語群（小文字化）に展開（名寄せ検索。例: 保険業務⇄保険、ポスグレ⇄PostgreSQL）
  const qTerms = q ? (await expandSearchTerms(q)).map((v) => v.toLowerCase()) : [];
  const skillTerms = new Map(
    await Promise.all(
      skills.map(async (s) => [s, (await expandSearchTerms(s)).map((v) => v.toLowerCase())] as const)
    )
  );

  const [own, pub, engineers, pendingJobs, processingCount] = await Promise.all([
    listProjects(auth, "own"),
    listProjects(auth, "public"),
    listEngineers(auth, "own"),
    prisma.ingestionJob.findMany({
      where: {
        tenantCompanyId: auth.companyId,
        status: "REVIEW_REQUIRED",
        sourceDocument: { kind: "PROJECT_DESCRIPTION" },
      },
      include: { sourceDocument: { select: { filename: true } } },
      orderBy: { createdAt: "desc" },
    }),
    // 解析中（種別確定前なので案件/人材の区別なし）
    prisma.ingestionJob.count({
      where: { tenantCompanyId: auth.companyId, status: { in: ["RECEIVED", "MASKING", "EXTRACTING"] } },
    }),
  ]);
  const all = [...own.items, ...pub.items];
  // 対象人材が選択されていれば、その人材がハードフィルターを通過する案件に絞る
  const matches = engineerId ? await passingProjectMatchesForEngineer(auth, engineerId) : null;
  const targetEngineer = engineerId ? engineers.items.find((e) => e.id === engineerId) : null;

  const startLimit =
    startWithin !== "all"
      ? new Date(new Date().setMonth(new Date().getMonth() + parseInt(startWithin)))
      : null;

  const filtered = all.filter((p) => {
    if (source === "own" && !p.own) return false;
    if (source === "other" && p.own) return false;
    // 下書き（非公開）は「下書き」条件でのみ表示し、募集中などの進行状態の条件には含めない
    const isDraft = p.own && p.status !== "PUBLISHED";
    if (wf === "DRAFT") {
      if (!isDraft) return false;
    } else if (wf !== "all") {
      if (isDraft || p.workflowStatus !== wf) return false;
    }
    if (matches) {
      const m = matches.get(p.id);
      if (!m) return false;
      if (f90 && m.score < 90) return false;
      if (frate && !m.rateOk) return false;
      if (fremote && !m.remoteOk) return false;
      if (fstart && !m.startOk) return false;
    }
    if (skills.length > 0) {
      // スキル名に加え業種・工程も対象。指定スキルごとに同義語群のいずれかが部分一致すればよい
      const names = [
        ...[...p.requiredSkills, ...p.preferredSkills].map((s) => s.name),
        p.industry ?? "",
        ...p.processes,
      ].map((n) => n.toLowerCase());
      if (
        !skills.every((s) => {
          const vs = skillTerms.get(s) ?? [s.toLowerCase()];
          return names.some((n) => vs.some((v) => n.includes(v)));
        })
      )
        return false;
    }
    // 単価: 案件の単価帯（下限〜上限）と指定範囲が重なるか
    if (rateMin && p.rateMaxYen < rateMin * 10_000) return false;
    if (rateMax && (p.rateMinYen ?? 0) > rateMax * 10_000) return false;
    if (remote !== "all" && p.remoteLevel !== remote) return false;
    if (location !== "all" && p.locationCity !== location) return false;
    if (startLimit && new Date(p.startDate) > startLimit) return false;
    if (q) {
      const haystack = [
        p.code,
        p.name,
        p.anonymousSummary,
        p.industry ?? "",
        ...p.processes,
        ...p.requiredSkills.map((s) => s.name),
        ...p.preferredSkills.map((s) => s.name),
      ]
        .join("\n")
        .toLowerCase();
      if (!qTerms.some((v) => haystack.includes(v))) return false;
    }
    return true;
  });
  const projects = slicePage(filtered, page);

  // 勤務地の選択肢は登録済み案件の勤務地から生成
  const locations = [...new Set(all.map((p) => p.locationCity).filter(Boolean))].sort() as string[];

  const advancedUsed =
    skills.length > 0 || rateMin != null || rateMax != null || remote !== "all" || location !== "all" || startWithin !== "all";
  const filterParams: Record<string, string | undefined> = {
    q: sp.q || undefined,
    source: source !== "all" ? source : undefined,
    wf: wf !== "RECRUITING" ? wf : undefined,
    engineerId: engineerId || undefined,
    skills: skills.length > 0 ? skills.join(",") : undefined,
    rateMin: sp.rateMin || undefined,
    rateMax: sp.rateMax || undefined,
    remote: remote !== "all" ? remote : undefined,
    location: location !== "all" ? location : undefined,
    start: startWithin !== "all" ? startWithin : undefined,
    f90: f90 ? "1" : undefined,
    frate: frate ? "1" : undefined,
    fremote: fremote ? "1" : undefined,
    fstart: fstart ? "1" : undefined,
  };
  // マッチ条件チップの切替リンク（対象のフラグだけ反転し、他の条件は維持）
  const chipHref = (key: string, active: boolean) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...filterParams, [key]: active ? undefined : "1" })) if (v) p.set(k, v);
    const qs = p.toString();
    return qs ? `/projects?${qs}` : "/projects";
  };
  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 text-xs ${active ? "border-orange-700 bg-orange-700 text-white" : "border-stone-300 bg-white text-stone-600 hover:bg-stone-50"}`;

  const select = "rounded border border-stone-300 bg-white px-2 py-1.5 text-sm";
  const label = "w-20 shrink-0 text-xs text-stone-600";

  // 状態バッジ（テーブル表示とモバイルのカード表示で共用）
  const statusBadges = (p: (typeof projects)[number]) => (
    <>
      {p.own && p.status !== "PUBLISHED" && (
        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-700">
          {PUBLISH_STATUS_LABELS[p.status]}
        </span>
      )}
      {/* 未公開の案件は応募を受けられないため「募集中」は表示しない */}
      {(p.status === "PUBLISHED" || p.workflowStatus !== "RECRUITING") && (
        <span
          className={`rounded px-1.5 py-0.5 text-xs ${
            p.workflowStatus === "RECRUITING"
              ? "bg-orange-50 text-orange-800"
              : p.workflowStatus === "CONTRACTED"
                ? "bg-emerald-50 text-emerald-700"
                : "bg-stone-100 text-stone-600"
          }`}
        >
          {PROJECT_WORKFLOW_LABELS[p.workflowStatus]}
        </span>
      )}
    </>
  );

  return (
    <div>
      <IngestPanel
        title="案件"
        expectedKind="PROJECT_DESCRIPTION"
        label="案件票・紹介メールから取込"
        hint="案件票や紹介メールの本文を貼り付け・アップロードするだけで登録できます。"
        bulkEnabled={auth.plan !== "FREE"}
        note={
          "複数案件の同時取込について: 1つのファイル・貼り付けに複数の案件が含まれる場合、「案件名」「概要」などの見出しを検出して案件ごとに自動分割します（最大10件）。見出しの書式が特殊な資料や、スキャン・撮影書類のOCR読み取り精度によっては、うまく分割できず1件にまとまる・件数が合わないことがあります。その場合は取込履歴で該当の取込を削除し、案件ごとにファイルや貼り付けを分けて取り込み直してください。" +
          (auth.plan !== "FREE" ? " PRO 版では複数の案件票ファイルを選んで一括取込（最大20ファイル）できます。" : "")
        }
        action={
          <Link
            href="/projects/new"
            className="rounded bg-stone-200 px-4 py-2 text-sm font-medium text-stone-900 hover:bg-stone-300"
          >
            案件を登録
          </Link>
        }
      />
      <PendingIngestions
        jobs={pendingJobs.map((j) => ({
          id: j.id,
          filename: j.sourceDocument.filename,
          createdAt: j.createdAt,
        }))}
        processingCount={processingCount}
        kind="project"
      />

      {/* 検索条件 */}
      <form method="GET" action="/projects" className="mb-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center gap-2">
          <span className={label}>キーワード</span>
          <input
            name="q"
            defaultValue={sp.q ?? ""}
            placeholder="案件名・ID・スキル・業務内容"
            className={`${select} min-w-0 w-full max-w-96`}
          />
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-2">
          <span className="flex items-center gap-2">
            <span className={label}>掲載元</span>
            <select name="source" defaultValue={source} className={select}>
              <option value="all">すべて</option>
              <option value="own">自社案件</option>
              <option value="other">他社案件</option>
            </select>
          </span>
          <span className="flex items-center gap-2">
            <span className={label}>案件状況</span>
            <select name="wf" defaultValue={wf} className={select}>
              <option value="RECRUITING">募集中</option>
              <option value="NEGOTIATING">商談中</option>
              <option value="CONTRACTED">成約</option>
              <option value="ENDED">終了</option>
              <option value="DRAFT">下書き</option>
              <option value="all">すべて</option>
            </select>
          </span>
          <span className="flex min-w-0 max-w-full items-center gap-2">
            <span className={label}>対象人材</span>
            {/* 人材名が長いとセレクトが画面幅を超えるため、モバイルでは縮めて省略表示 */}
            <select name="engineerId" defaultValue={engineerId} className={`${select} min-w-0 max-w-full`}>
              <option value="">指定なし</option>
              {/* 下書き（非公開）・成約・稼働中の人材は対象にしない（マッチング候補と同じ仕様） */}
              {engineers.items
                .filter((e) => e.status === "PUBLISHED" && !["CONTRACTED", "WORKING"].includes(e.workStatus))
                .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.code}
                  {e.name ? ` ${e.name}` : ""}
                </option>
              ))}
            </select>
          </span>
        </div>

        {/* 詳細条件（いずれかが指定されていれば開いた状態にする） */}
        <details open={advancedUsed} className="mb-3">
          <summary className="cursor-pointer text-sm font-medium text-stone-600 hover:text-stone-800">
            詳細条件
          </summary>
          <div className="mt-3 space-y-3">
            <div className="flex items-start gap-2">
              <span className={`${label} pt-1.5`}>必須スキル</span>
              <SkillChipsInput name="skills" initial={skills} />
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <span className="flex items-center gap-2">
                <span className={label}>単価</span>
                <input type="number" name="rateMin" min={0} defaultValue={sp.rateMin ?? ""} className={`${select} w-20`} />
                <span className="text-xs text-stone-500">万円 〜</span>
                <input type="number" name="rateMax" min={0} defaultValue={sp.rateMax ?? ""} className={`${select} w-20`} />
                <span className="text-xs text-stone-500">万円</span>
              </span>
              <span className="flex items-center gap-2">
                <span className={label}>勤務形態</span>
                <select name="remote" defaultValue={remote} className={select}>
                  <option value="all">すべて</option>
                  {Object.entries(REMOTE_LEVEL_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </span>
              <span className="flex items-center gap-2">
                <span className={label}>勤務地</span>
                <select name="location" defaultValue={location} className={select}>
                  <option value="all">すべて</option>
                  {locations.map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
              </span>
              <span className="flex items-center gap-2">
                <span className={label}>開始時期</span>
                <select name="start" defaultValue={startWithin} className={select}>
                  <option value="all">すべて</option>
                  {START_WITHIN_OPTIONS.map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </span>
            </div>
          </div>
        </details>

        <div className="flex gap-2">
          <button type="submit" className="rounded bg-stone-800 px-4 py-1.5 text-sm font-medium text-white hover:bg-stone-700">
            検索
          </button>
          <Link href="/projects" className="rounded border border-stone-300 bg-white px-4 py-1.5 text-sm text-stone-600 hover:bg-stone-50">
            条件をクリア
          </Link>
        </div>
      </form>

      {/* PRO: 保存した検索条件と新着アラート（PRO版仕様書 §4.3）。判定はサーバー側でも行う */}
      {auth.plan !== "FREE" && (
        <SavedSearchPanel
          kind="PROJECT"
          basePath="/projects"
          currentCriteria={{
            q: sp.q || undefined,
            skills: skills.length > 0 ? skills : undefined,
            rateMin: rateMin ?? undefined,
            rateMax: rateMax ?? undefined,
            remote: remote !== "all" ? remote : undefined,
            location: location !== "all" ? location : undefined,
            start: startWithin !== "all" ? startWithin : undefined,
          }}
          currentQuery={[sp.q, skills.join(","), sp.rateMin, sp.rateMax, remote !== "all" ? remote : "", location !== "all" ? location : "", startWithin !== "all" ? startWithin : ""].filter(Boolean).join("&")}
        />
      )}

      {/* 対象人材選択時: 対象の表示とマッチ条件チップ */}
      {targetEngineer && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-orange-200 bg-orange-50 px-4 py-2.5">
          <span className="text-sm font-medium text-orange-950">
            対象人材：{targetEngineer.code}
            {targetEngineer.name ? ` ${targetEngineer.name}` : ""}
          </span>
          <Link href={chipHref("f90", f90)} className={chip(f90)}>マッチ度90%以上</Link>
          <Link href={chipHref("frate", frate)} className={chip(frate)}>単価条件一致</Link>
          <Link href={chipHref("fremote", fremote)} className={chip(fremote)}>リモート可</Link>
          <Link href={chipHref("fstart", fstart)} className={chip(fstart)}>開始日一致</Link>
        </div>
      )}

      <p className="mb-3 text-xs text-stone-500">{filtered.length}件が該当</p>

      {/* モバイル: カード表示（md 未満） */}
      <div className="space-y-3 md:hidden">
        {projects.map((p) => (
          <Link
            key={p.id}
            href={`/projects/${p.id}`}
            className="flex gap-3 rounded-xl border border-stone-200 bg-white p-4 shadow-sm active:bg-stone-50"
          >
            <ProjectImage kind={imageKindOf(p)} size={44} className="mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-orange-800">{p.code}</span>
                {isNew(p.createdAt) && (
                  <NewBadge />
                )}
                <span className={`rounded px-1.5 py-0.5 text-xs ${p.own ? "bg-orange-50 text-orange-800" : p.partnerCompanyName ? "bg-emerald-50 text-emerald-700" : "bg-stone-100 text-stone-600"}`}>
                  {p.own ? "自社" : (p.partnerCompanyName ?? "他社")}
                </span>
                {statusBadges(p)}
              </div>
              <p className="mt-1.5 text-sm font-medium text-stone-800">{p.name}</p>
              <p className="mt-2 text-xs text-stone-500">
                開始 {new Date(p.startDate).toLocaleDateString("ja-JP")} ／ 単価上限{" "}
                {(p.rateMaxYen / 10_000).toLocaleString()}万円 ／ {REMOTE_LEVEL_LABELS[p.remoteLevel]} ／ 登録{" "}
                {new Date(p.createdAt).toLocaleDateString("ja-JP")}
              </p>
              {p.requiredSkills.length > 0 && (
                <p className="mt-1 truncate text-xs text-stone-500">
                  必須: {p.requiredSkills.map((s) => s.name).join(", ")}
                </p>
              )}
            </div>
          </Link>
        ))}
        {projects.length === 0 && (
          <div className="rounded-xl border border-stone-200 bg-white px-4 py-8 text-center text-sm text-stone-400 shadow-sm">
            該当する案件がありません
          </div>
        )}
      </div>

      {/* PC: テーブル表示。案件ID と案件名は同じ列に縦積み（上段: ID、下段: 案件名）で各行 2 段（2026-11-10 郭指示） */}
      <div className="hidden overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm md:block">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-xs text-stone-500">
            <tr>
              <th className="px-4 py-3">案件ID／案件名</th>
              <th className="whitespace-nowrap px-4 py-3">掲載元</th>
              <th className="whitespace-nowrap px-4 py-3">開始日</th>
              <th className="whitespace-nowrap px-4 py-3">単価上限</th>
              <th className="whitespace-nowrap px-4 py-3">出社/在宅</th>
              <th className="w-full px-4 py-3">必須スキル</th>
              <th className="whitespace-nowrap px-4 py-3">状態</th>
              <th className="whitespace-nowrap px-4 py-3">登録日</th>
            </tr>
          </thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.id} className="border-t border-stone-100 hover:bg-stone-50">
                {/* 上段: 案件ID（＋NEW）、下段: 案件名（長い名前は省略表示、全文はツールチップ） */}
                <td className="max-w-64 px-4 py-2" title={p.name}>
                  <span className="flex items-center gap-2.5">
                    <ProjectImage kind={imageKindOf(p)} size={32} />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 whitespace-nowrap">
                        <Link href={`/projects/${p.id}`} className="font-medium text-orange-800 hover:underline">
                          {p.code}
                        </Link>
                        {isNew(p.createdAt) && <NewBadge />}
                      </span>
                      <Link href={`/projects/${p.id}`} className="block truncate text-stone-800 hover:underline">
                        {p.name}
                      </Link>
                    </span>
                  </span>
                </td>
                <td className="whitespace-nowrap px-4 py-3">
                  <span className={`rounded px-1.5 py-0.5 text-xs ${p.own ? "bg-orange-50 text-orange-800" : p.partnerCompanyName ? "bg-emerald-50 text-emerald-700" : "bg-stone-100 text-stone-600"}`}>
                    {p.own ? "自社" : (p.partnerCompanyName ?? "他社")}
                  </span>
                </td>
                <td className="whitespace-nowrap px-4 py-3">{new Date(p.startDate).toLocaleDateString("ja-JP")}</td>
                <td className="whitespace-nowrap px-4 py-3">{(p.rateMaxYen / 10_000).toLocaleString()}万円</td>
                {/* 出社/在宅は幅を制限し、長いラベル（フルリモート（緊急出社あり）等）は折り返す（2026-11-10 郭指示） */}
                <td className="min-w-28 max-w-32 px-4 py-3 text-xs">{REMOTE_LEVEL_LABELS[p.remoteLevel]}</td>
                <td className="w-full px-4 py-3 text-xs">{p.requiredSkills.map((s) => s.name).join(", ")}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  <span className="flex items-center gap-1.5">{statusBadges(p)}</span>
                </td>
                <td className="whitespace-nowrap px-4 py-3">{new Date(p.createdAt).toLocaleDateString("ja-JP")}</td>
              </tr>
            ))}
            {projects.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-stone-400">
                  該当する案件がありません
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pager total={filtered.length} page={page} basePath="/projects" params={filterParams} />
    </div>
  );
}
