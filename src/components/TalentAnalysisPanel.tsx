"use client";

// LLM 人材分析（PRO版仕様書 §4.16）: 人材詳細の「AI 分析」欄（タブ: プロフィール／市場とのギャップ／適正単価（自社のみ）／案件とのギャップ／シート改善（自社のみ））。
// 要求時のみ生成: 開いた時点では保存結果だけを取得（GET、LLM は呼ばない）。「分析する」「再分析」で POST。
// 結果は助言として表示し、分析日時・スキル版を併記する
import { useEffect, useState } from "react";
import Link from "next/link";
import { analysisMeta, useAnalysis } from "./analysis/useAnalysis";
import { MarketGapView } from "./analysis/MarketGapView";
import { RateAdviceView } from "./analysis/RateAdviceView";
import { SkillGapView } from "./analysis/SkillGapView";
import { SheetAdviceView } from "./analysis/SheetAdviceView";

type ProfileResult = {
  strengths: string[];
  concerns: string[];
  suitableProjects: string[];
  appealText: string;
  confidence: "high" | "medium" | "low";
};

const CONFIDENCE_LABELS = { high: "高", medium: "中", low: "低" } as const;

export type TalentAnalysisTab = "profile" | "market" | "rate" | "gap" | "sheet";
type Tab = TalentAnalysisTab;

export function TalentAnalysisPanel({
  engineerId,
  pro,
  own,
  gapProjectOptions,
  initialTab,
}: {
  engineerId: string;
  pro: boolean;
  own: boolean; // 自社人材か（適正単価・シート改善タブは自社のみ）
  gapProjectOptions: { id: string; label: string }[]; // 「案件とのギャップ」で選べる案件（他社人材=自社の公開案件、自社人材=他社の公開案件）
  initialTab?: TalentAnalysisTab; // 他画面からの導線（スキルシート印刷画面 → シート改善）
}) {
  const [tab, setTab] = useState<Tab>(initialTab && (own || !["rate", "sheet"].includes(initialTab)) ? initialTab : "profile");
  const [gapProject, setGapProject] = useState<string>("");

  const tabs: { key: Tab; label: string }[] = [
    { key: "profile", label: "プロフィール" },
    { key: "market", label: "市場とのギャップ" },
    ...(own ? [{ key: "rate" as const, label: "適正単価" }] : []),
    { key: "gap", label: "案件とのギャップ" },
    ...(own ? [{ key: "sheet" as const, label: "シート改善" }] : []),
  ];

  return (
    <section className="mt-6 rounded-xl border border-amber-200 bg-amber-50/40 p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-bold">
          <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">PRO</span>
          AI 分析
        </h2>
        {pro && (
          <div className="flex flex-wrap gap-1 text-xs">
            {tabs.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`rounded px-2.5 py-1 ${tab === t.key ? "bg-indigo-700 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {!pro && (
        <p className="mt-2 text-sm text-slate-600">
          人材の強み・懸念点・向く案件像・アピール文案、案件とのスキルギャップ、市場需要との差分、適正単価の助言、スキルシートの改善提案を AI が作成します。PRO 版の機能です。
          <Link href="/pricing" className="ml-2 text-emerald-700 hover:underline">料金を見る →</Link>
        </p>
      )}
      {pro && (
        <div className="mt-3">
          {tab === "profile" && <ProfileView engineerId={engineerId} />}
          {tab === "market" && <MarketGapView engineerId={engineerId} />}
          {tab === "rate" && own && <RateAdviceView engineerId={engineerId} />}
          {tab === "sheet" && own && <SheetAdviceView engineerId={engineerId} />}
          {tab === "gap" && (
            <div className="space-y-3 text-sm">
              <label className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                対象案件
                <select
                  value={gapProject}
                  onChange={(e) => setGapProject(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-sm"
                >
                  <option value="">選択してください</option>
                  {gapProjectOptions.map((o) => (
                    <option key={o.id} value={o.id}>{o.label}</option>
                  ))}
                </select>
                <span className="text-slate-400">{own ? "他社の公開中案件" : "自社の公開中案件"}に対する必須・歓迎スキルの充足と補い方を分析します</span>
              </label>
              {gapProjectOptions.length === 0 && <p className="text-xs text-slate-400">対象にできる案件がありません</p>}
              {gapProject && <SkillGapView key={gapProject} engineerId={engineerId} projectId={gapProject} />}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function ProfileView({ engineerId }: { engineerId: string }) {
  const a = useAnalysis<ProfileResult>(`/api/v1/engineers/${engineerId}/analyses/profile`);
  const load = a.load;
  useEffect(() => {
    void load();
  }, [load]);
  const status = a.status;
  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500">強み・懸念点・向く案件像・アピール文案（匿名情報のみから作成）</p>
        <button
          onClick={() => a.run()}
          disabled={a.loading}
          className="rounded bg-indigo-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-800 disabled:opacity-50"
        >
          {a.loading ? "分析中..." : status?.analysis ? (status.stale || status.skillOutdated ? "再分析" : "再分析（同じ結果）") : "分析する"}
        </button>
      </div>
      {a.error && <p className="text-red-600">{a.error}</p>}
      {status && !status.analysis && !a.loading && !a.error && (
        <p className="text-slate-600">
          まだ分析していません。「分析する」を押すと、登録済みのスキル・工程・稼働条件（匿名情報のみ）から強み・懸念点・向く案件像・アピール文案を作成します。結果は保存され、人材情報が変わるまで再利用されます。
        </p>
      )}
      {status?.analysis && (
        <>
          {(status.stale || status.skillOutdated) && (
            <p className="rounded bg-amber-100 px-3 py-2 text-xs text-amber-800">
              {status.stale && "人材情報が分析時点から変わっています。"}
              {status.skillOutdated && "新しい分析観点があります。"}
              「再分析」で最新の結果に更新できます。
            </p>
          )}
          <Block title="強み" items={status.analysis.result.strengths} tone="emerald" />
          <Block title="懸念点・確認すべき点" items={status.analysis.result.concerns} tone="amber" empty="特になし" />
          <Block title="向く案件像" items={status.analysis.result.suitableProjects} tone="slate" />
          <div>
            <p className="mb-1 text-xs font-bold text-slate-500">アピール文案</p>
            <p className="whitespace-pre-wrap rounded bg-white p-3 text-slate-700">{status.analysis.result.appealText}</p>
          </div>
          <p className="text-xs text-slate-500">
            {analysisMeta(status.analysis)} / 確からしさ: {CONFIDENCE_LABELS[status.analysis.result.confidence]}
            。この結果は AI による助言であり、採否や条件の判断は担当者が行ってください。
          </p>
        </>
      )}
    </div>
  );
}

function Block({ title, items, tone, empty }: { title: string; items: string[]; tone: "emerald" | "amber" | "slate"; empty?: string }) {
  const color = tone === "emerald" ? "text-emerald-700" : tone === "amber" ? "text-amber-800" : "text-slate-700";
  return (
    <div>
      <p className="mb-1 text-xs font-bold text-slate-500">{title}</p>
      {items.length === 0 ? (
        <p className="text-slate-400">{empty ?? "-"}</p>
      ) : (
        <ul className={`list-disc space-y-0.5 pl-5 ${color}`}>
          {items.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
