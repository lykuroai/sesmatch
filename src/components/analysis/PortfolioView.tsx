"use client";

// 自社ポートフォリオ分析（企業単位、PRO。§4.16 第3段階）。分析ページに表示。
// 機械集計（人数・スキル分布・需要との差分）は常に表示し、AI の助言は「分析する」を押したときだけ生成する
import { useEffect } from "react";
import { PRIORITY_LABELS, analysisMeta, useAnalysis } from "./useAnalysis";

type Result = {
  summary: string;
  strengths: { area: string; evidence: string }[];
  gaps: { skill: string; evidence: string; priority: "high" | "medium" | "low" }[];
  concentrationRisks: string[];
  benchStatus: string;
  ratePositioning: string;
  recommendations: { kind: "TRAINING" | "HIRING" | "SALES" | "REGISTRATION"; action: string; rationale: string; priority: "high" | "medium" | "low" }[];
  caveats: string[];
};
type CountRow = { name: string; count: number };
type Summary = {
  month: string;
  headcount: { total: number; published: number; unpublished: number; byWorkStatus: CountRow[]; byAffiliation: CountRow[] };
  availableSoon: number;
  skills: { skill: string; holders: number; avgMonths: number; staleHolders: number; share: number }[];
  industries: CountRow[];
  rateBands: { band: string; count: number }[];
  demand: { totalProjects: number; overall: { skill: string; count: number; holders: number }[]; uncovered: { skill: string; count: number; holders: number }[] };
  marketRates: { skill: string; holders: number; ownBandMode: string | null; count: number; q1Yen: number; medianYen: number; q3Yen: number }[];
  funnel: { months: number; submitted: number; approved: number; interviewed: number; contracted: number } | null;
};

const KIND_LABELS: Record<Result["recommendations"][number]["kind"], string> = {
  TRAINING: "育成",
  HIRING: "採用・パートナー",
  SALES: "営業",
  REGISTRATION: "登録整備",
};
// 各ブロックの見出し（左に橙の帯。2026-11-11 郭指示: タイトルをはっきり表示）
const TITLE = "mb-2 border-l-4 border-indigo-600 pl-2 text-sm font-bold text-slate-900";
const yen = (v: number) => `${Math.round(v / 10_000)}万円`;

export function PortfolioView() {
  const a = useAnalysis<Result, { summary: Summary }>("/api/v1/analytics/portfolio");
  const load = a.load;
  useEffect(() => {
    void load();
  }, [load]);
  const s = a.status?.summary;
  const r = a.status?.analysis?.result;
  const empty = s ? s.headcount.total === 0 : false;

  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center justify-end gap-3">
        <button
          onClick={() => a.run()}
          disabled={a.loading || empty}
          className="rounded bg-indigo-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-800 disabled:opacity-50"
        >
          {a.loading ? "分析中..." : a.status?.analysis ? (a.status.stale || a.status.skillOutdated ? "再分析" : "再分析（同じ結果）") : "分析する"}
        </button>
      </div>
      {a.error && <p className="text-xs text-red-600">{a.error}</p>}
      {empty && <p className="text-xs text-slate-500">分析対象の自社人材がありません。人材を登録すると分析できます。</p>}
      {a.status && (a.status.stale || a.status.skillOutdated) && a.status.analysis && (
        <p className="rounded bg-amber-100 px-3 py-2 text-xs text-amber-800">
          {a.status.stale && "自社人材または市場データ（集計月）が分析時点から変わっています。"}
          {a.status.skillOutdated && "新しい分析観点があります。"}「再分析」で更新できます。
        </p>
      )}
      {s && !empty && (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded bg-white p-3">
            <p className={TITLE}>自社人材の構成（集計月 {s.month}）</p>
            <p className="text-slate-700">
              {s.headcount.total}名（公開中 {s.headcount.published} / 未公開 {s.headcount.unpublished}）、3か月以内に稼働可能 {s.availableSoon}名
            </p>
            <p className="mt-1 text-xs text-slate-500">稼働状態: {s.headcount.byWorkStatus.map((x) => `${x.name} ${x.count}`).join(" / ") || "-"}</p>
            <p className="text-xs text-slate-500">所属区分: {s.headcount.byAffiliation.map((x) => `${x.name} ${x.count}`).join(" / ") || "-"}</p>
            <p className="text-xs text-slate-500">単価帯: {s.rateBands.map((x) => `${x.band} ${x.count}`).join(" / ") || "-"}</p>
            {s.funnel && (
              <p className="text-xs text-slate-500">
                直近{s.funnel.months}か月の商談: 申込 {s.funnel.submitted} → 承認 {s.funnel.approved} → 面談 {s.funnel.interviewed} → 契約 {s.funnel.contracted}
              </p>
            )}
          </div>
          <div className="rounded bg-white p-3">
            <p className={TITLE}>保有スキル上位（人数）</p>
            <div className="flex flex-wrap gap-1">
              {s.skills.slice(0, 15).map((x) => (
                <span key={x.skill} className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600" title={`平均経験 ${x.avgMonths}か月 / 最終使用2年超 ${x.staleHolders}名`}>
                  {x.skill} {x.holders}
                </span>
              ))}
              {s.skills.length === 0 && <span className="text-xs text-slate-400">スキルの登録がありません</span>}
            </div>
            <p className={`mt-4 ${TITLE}`}>市場需要上位（必須とする公開案件数 / 自社の保有人数）</p>
            <div className="flex flex-wrap gap-1">
              {s.demand.overall.map((x) => (
                <span key={x.skill} className={`rounded px-1.5 py-0.5 text-xs ${x.holders <= 1 ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-700"}`}>
                  {x.skill} {x.count} / {x.holders}名
                </span>
              ))}
              {s.demand.overall.length === 0 && <span className="text-xs text-slate-400">母数5件以上の技術がありません（公開案件 {s.demand.totalProjects} 件）</span>}
            </div>
          </div>
        </div>
      )}
      {r && a.status?.analysis && (
        <div className="space-y-5">
          <div>
            <p className={TITLE}>AI の総評</p>
            <p className="text-slate-700">{r.summary}</p>
          </div>
          {r.strengths.length > 0 && (
            <div>
              <p className={TITLE}>強み</p>
              <ul className="list-disc space-y-0.5 pl-5 text-emerald-700">
                {r.strengths.map((x, i) => (
                  <li key={i}>
                    <span className="font-medium">{x.area}</span>: {x.evidence}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {r.gaps.length > 0 && (
            <div>
              <p className={TITLE}>市場需要に対する空白領域</p>
              <ul className="space-y-1">
                {r.gaps.map((x, i) => (
                  <li key={i} className="rounded bg-white p-2">
                    <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">優先度 {PRIORITY_LABELS[x.priority]}</span>
                    <span className="font-medium">{x.skill}</span>
                    <p className="mt-0.5 text-slate-700">{x.evidence}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {r.concentrationRisks.length > 0 && (
            <div>
              <p className={TITLE}>偏り</p>
              <ul className="list-disc space-y-0.5 pl-5 text-amber-800">
                {r.concentrationRisks.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <p className={TITLE}>待機状況と短期の営業方向</p>
              <p className="rounded bg-white p-3 text-slate-700">{r.benchStatus}</p>
            </div>
            <div>
              <p className={TITLE}>単価の位置づけ（市場レンジは案件側の上限）</p>
              <p className="rounded bg-white p-3 text-slate-700">{r.ratePositioning}</p>
            </div>
          </div>
          <div>
            <p className={TITLE}>次の一手（AI の提案）</p>
            <ul className="space-y-1.5">
              {r.recommendations.map((x, i) => (
                <li key={i} className="rounded bg-white p-2">
                  <span className="mr-2 rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] text-indigo-800">{KIND_LABELS[x.kind]}</span>
                  <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">優先度 {PRIORITY_LABELS[x.priority]}</span>
                  <span className="font-medium">{x.action}</span>
                  <p className="mt-0.5 text-xs text-slate-600">{x.rationale}</p>
                </li>
              ))}
            </ul>
          </div>
          {r.caveats.length > 0 && (
            <div>
              <p className={TITLE}>留意点</p>
              <ul className="list-disc space-y-0.5 pl-5 text-xs text-slate-500">
                {r.caveats.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-[11px] text-slate-500">{analysisMeta(a.status.analysis)}。集計は機械処理、解釈と提案は AI による助言です。採用・単価・公開の判断は担当者が行ってください。</p>
        </div>
      )}
      {a.status && !a.status.analysis && !a.loading && !empty && (
        <p className="text-xs text-slate-500">まだ分析していません。「分析する」を押すと、上の集計をもとに強み・空白領域・次の一手を AI が助言します。結果は保存され、人材・市場データが変わるまで再利用されます。</p>
      )}
    </div>
  );
}
