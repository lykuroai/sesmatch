import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/session-rsc";
import { prisma } from "@/server/db";
import { INGESTION_STATUS_LABELS } from "@/lib/constants";
import { ActionButton } from "@/components/ActionButton";
import { DeleteResourceButton } from "@/components/DeleteResourceButton";
import { ConfirmIngestionForm } from "@/components/ConfirmIngestionForm";
import { hasPermission } from "@/server/auth/rbac";
import { Pager, parsePage } from "@/components/Pager";
import { LIST_PAGE_SIZE } from "@/lib/constants";
import { AutoRefresh } from "@/components/AutoRefresh";
import type { Prisma } from "@prisma/client";

type JobWithRelations = Prisma.IngestionJobGetPayload<{
  include: { sourceDocument: true; extraction: true };
}>;

// 取込履歴（§9.2）: 人手確認待ちの確認・確定と、過去の取込履歴の閲覧。
// 取込の実行（貼り付け・ファイル・カメラ撮影）は案件・人材画面の取込パネルから行う
export default async function IngestionsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; kind?: string }>;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const { page: pageParam, kind: kindParam } = await searchParams;
  const page = parsePage(pageParam);
  // 案件の取込履歴／人材の取込履歴を分けて表示する（2026-11-09 郭指示）。kind 未指定は全件（ホームの「人手確認待ち」カードから）
  const kind = kindParam === "project" ? "project" : kindParam === "engineer" ? "engineer" : null;
  const docKind = kind === "project" ? ("PROJECT_DESCRIPTION" as const) : kind === "engineer" ? ("ENGINEER_SHEET" as const) : null;
  // 取込元パネルの期待種別（expectedKind）で分け、期待種別の無い古い取込は書類の分類結果で分ける
  const kindWhere: Prisma.IngestionJobWhereInput = docKind
    ? { OR: [{ expectedKind: docKind }, { expectedKind: null, sourceDocument: { kind: docKind } }] }
    : {};
  const tenant = { tenantCompanyId: auth.companyId, ...kindWhere };
  const kindTitle = kind === "project" ? "案件の取込履歴" : kind === "engineer" ? "人材の取込履歴" : "取込履歴";
  const backHref = kind === "engineer" ? "/engineers" : "/projects";
  const backLabel = kind === "engineer" ? "← 人材へ戻る" : "← 案件へ戻る";
  const tabs = [
    { key: "project", label: "案件", href: "/ingestions?kind=project" },
    { key: "engineer", label: "人材", href: "/ingestions?kind=engineer" },
    { key: null, label: "すべて", href: "/ingestions" },
  ];
  // 履歴は人手確認待ち以外（確認待ちは上の専用セクションに全件表示する）
  const historyWhere = { ...tenant, status: { not: "REVIEW_REQUIRED" as const } };
  const [pending, total, jobs, processingCount] = await Promise.all([
    prisma.ingestionJob.findMany({
      where: { ...tenant, status: "REVIEW_REQUIRED" },
      include: { sourceDocument: true, extraction: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.ingestionJob.count({ where: historyWhere }),
    prisma.ingestionJob.findMany({
      where: historyWhere,
      include: { sourceDocument: true, extraction: true },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * LIST_PAGE_SIZE,
      take: LIST_PAGE_SIZE,
    }),
    prisma.ingestionJob.count({
      where: { ...tenant, status: { in: ["RECEIVED", "MASKING", "EXTRACTING"] } },
    }),
  ]);
  const canConfirm = hasPermission(auth.roles, "ingestion.confirm");

  const kindLabel = (job: JobWithRelations) =>
    job.sourceDocument.kind === "ENGINEER_SHEET"
      ? "スキルシート"
      : job.sourceDocument.kind === "PROJECT_DESCRIPTION"
        ? "案件票"
        : "未分類";

  const jobCard = (job: JobWithRelations) => (
    <div key={job.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="break-all font-medium">{job.sourceDocument.filename}</p>
          <p className="mt-1 text-xs text-slate-500">
            {new Date(job.createdAt).toLocaleString("ja-JP")} / {kindLabel(job)}
            {job.batchId && (
              <span className="ml-2 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-700" title={`一括取込 ${job.batchId}`}>
                一括 #{job.batchId.slice(0, 6)}
              </span>
            )}
          </p>
        </div>
        <span className="flex items-center gap-2">
          <span
            className={`rounded px-2 py-1 text-xs font-medium ${
              job.status === "REVIEW_REQUIRED"
                ? "bg-amber-50 text-amber-700"
                : job.status === "CONFIRMED"
                  ? "bg-emerald-50 text-emerald-700"
                  : job.status === "FAILED"
                    ? "bg-red-50 text-red-700"
                    : "bg-slate-100 text-slate-600"
            }`}
          >
            {INGESTION_STATUS_LABELS[job.status]}
          </span>
          {/* 誤った取込の破棄（確定前のみ）。原本・抽出値ごと削除する */}
          {canConfirm && ["REVIEW_REQUIRED", "FAILED"].includes(job.status) && (
            <DeleteResourceButton
              path={`/api/v1/ingestions/${job.id}`}
              confirmText="この取込を削除しますか？（原本・抽出値ごと削除され、元に戻せません）"
              redirectTo={kind ? `/ingestions?kind=${kind}` : "/ingestions"}
            />
          )}
        </span>
      </div>
      {job.error && <p className="mt-2 text-xs text-red-600">{job.error}</p>}
      {job.status === "FAILED" && (
        <div className="mt-2">
          <ActionButton path={`/api/v1/ingestions/${job.id}/retry`} label="再実行" />
        </div>
      )}
      {canConfirm &&
        job.status === "REVIEW_REQUIRED" &&
        job.extraction &&
        job.sourceDocument.kind !== "UNKNOWN" && (
          <ConfirmIngestionForm
            jobId={job.id}
            kind={job.sourceDocument.kind as "ENGINEER_SHEET" | "PROJECT_DESCRIPTION"}
            extracted={job.extraction.extractedJson as never}
          />
        )}
      {job.extraction && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-slate-500">
            取込テキスト・抽出値を表示
          </summary>
          <div className="mt-2 grid grid-cols-1 gap-4 md:grid-cols-2">
            <pre className="overflow-x-auto rounded bg-slate-50 p-3 text-xs">
              {job.extraction.maskedText}
            </pre>
            <pre className="overflow-x-auto rounded bg-slate-50 p-3 text-xs">
              {JSON.stringify(job.extraction.extractedJson, null, 2)}
            </pre>
          </div>
        </details>
      )}
    </div>
  );

  return (
    <div>
      {/* 解析中のジョブがある間は自動更新して完了を反映する */}
      <AutoRefresh active={processingCount > 0} />
      {/* 左メニューから外したため、案件・人材画面への戻り導線と、案件／人材／すべての切替を置く（2026-11-09 郭指示） */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{kindTitle}</h1>
        <div className="flex items-center gap-2 text-sm">
          <span className="flex items-center gap-1">
            {tabs.map((t) => (
              <Link
                key={t.label}
                href={t.href}
                className={`rounded-full border px-3 py-1 text-xs ${
                  t.key === kind ? "border-indigo-700 bg-indigo-700 text-white" : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {t.label}
              </Link>
            ))}
          </span>
          <Link href={backHref} className="rounded bg-slate-200 px-3 py-1.5 font-medium text-slate-900 hover:bg-slate-300">
            {backLabel}
          </Link>
        </div>
      </div>
      <p className="mb-6 text-xs text-slate-500">
        取込の実行（貼り付け・ファイル・カメラ撮影）は、案件・人材画面の「〜から取込」ボタンから行えます。
      </p>
      {processingCount > 0 && (
        <div className="mb-6 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-900">
          解析中の取込が {processingCount} 件あります（OCR・AI解析に1分ほどかかります。完了すると自動でここに表示されます）
        </div>
      )}

      {/* 人手確認待ち（全件表示） */}
      <h2 className="mb-3 text-lg font-bold">
        人手確認待ち
        {pending.length > 0 && (
          <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-sm font-medium text-amber-800">
            {pending.length}件
          </span>
        )}
      </h2>
      <div className="mb-8 space-y-4">
        {pending.map(jobCard)}
        {pending.length === 0 && <p className="text-sm text-slate-400">人手確認待ちの取込はありません</p>}
      </div>

      {/* 取込履歴（確認待ち以外） */}
      <h2 className="mb-3 text-lg font-bold">{kindTitle}</h2>
      <div className="space-y-4">
        {jobs.map(jobCard)}
        {jobs.length === 0 && <p className="text-sm text-slate-400">取込履歴はありません</p>}
      </div>
      <Pager total={total} page={page} basePath="/ingestions" params={{ kind: kind ?? undefined }} />
    </div>
  );
}
