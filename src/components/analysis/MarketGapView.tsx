"use client";

// 市場需要とのギャップ（人材単体、PRO）。公開案件の必須スキル出現頻度（5件未満は根拠にしない）と保有スキルの差分
import { useEffect } from "react";
import { PRIORITY_LABELS, analysisMeta, useAnalysis } from "./useAnalysis";

type Result = {
  summary: string;
  recommendations: { skill: string; reason: string; pathFrom: string | null; priority: "high" | "medium" | "low" }[];
  strengthsInDemand: string[];
};
type DemandRow = { skill: string; count: number; held: boolean };
type Demand = { month: string; totalProjects: number; domainProjects: number; overall: DemandRow[]; domain: DemandRow[] };

export function MarketGapView({ engineerId }: { engineerId: string }) {
  const a = useAnalysis<Result, { demand: Demand }>(`/api/v1/engineers/${engineerId}/analyses/market-gap`);
  const load = a.load;
  useEffect(() => {
    void load();
  }, [load]);
  const d = a.status?.demand;
  const r = a.status?.analysis?.result;
  const chips = (rows: DemandRow[]) =>
    rows.map((x) => (
      <span key={x.skill} className={`rounded px-1.5 py-0.5 text-xs ${x.held ? "bg-emerald-50 text-emerald-700" : "bg-stone-100 text-stone-600"}`} title={x.held ? "保有" : "未保有"}>
        {x.skill} {x.count}
      </span>
    ));
  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-stone-500">公開中案件の必須スキル出現頻度（機械集計）と保有スキルの差分。5件未満の技術は根拠にしません</p>
        <button onClick={() => a.run()} disabled={a.loading} className="rounded bg-orange-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-orange-800 disabled:opacity-50">
          {a.loading ? "分析中..." : a.status?.analysis ? (a.status.stale || a.status.skillOutdated ? "再分析" : "再分析（同じ結果）") : "分析する"}
        </button>
      </div>
      {a.error && <p className="text-xs text-red-600">{a.error}</p>}
      {a.status && (a.status.stale || a.status.skillOutdated) && a.status.analysis && (
        <p className="rounded bg-amber-100 px-3 py-2 text-xs text-amber-800">
          {a.status.stale && "人材情報または市場データ（集計月）が分析時点から変わっています。"}
          {a.status.skillOutdated && "新しい分析観点があります。"}「再分析」で更新できます。
        </p>
      )}
      {d && (
        <div className="space-y-2">
          <p className="text-xs text-stone-500">
            集計月 {d.month} / 公開中案件 {d.totalProjects} 件（主軸領域 {d.domainProjects} 件）。数字は必須スキルとして挙げた案件数、緑は保有
          </p>
          {d.domain.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-bold text-stone-500">主軸領域（業種・工程が重なる案件）の需要上位</p>
              <div className="flex flex-wrap gap-1">{chips(d.domain)}</div>
            </div>
          )}
          <div>
            <p className="mb-1 text-xs font-bold text-stone-500">全体の需要上位</p>
            <div className="flex flex-wrap gap-1">{d.overall.length > 0 ? chips(d.overall) : <span className="text-xs text-stone-400">母数5件以上の技術がありません</span>}</div>
          </div>
        </div>
      )}
      {r && a.status?.analysis && (
        <>
          <p className="text-stone-700">{r.summary}</p>
          {r.strengthsInDemand.length > 0 && <p className="text-emerald-700">需要上位かつ保有: {r.strengthsInDemand.join("・")}</p>}
          {r.recommendations.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-bold text-stone-500">伸ばすと提案機会が増える技術（AI の助言）</p>
              <ul className="space-y-1.5">
                {r.recommendations.map((x, i) => (
                  <li key={i} className="rounded bg-white p-2">
                    <span className="mr-2 rounded bg-stone-100 px-1.5 py-0.5 text-[11px] text-stone-600">優先度 {PRIORITY_LABELS[x.priority]}</span>
                    <span className="font-medium">{x.skill}</span>
                    <p className="mt-1 text-stone-700">{x.reason}</p>
                    {x.pathFrom && <p className="mt-0.5 text-xs text-stone-500">筋道: {x.pathFrom}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-[11px] text-stone-500">{analysisMeta(a.status.analysis)}。需要の集計は公開案件からの機械集計、優先順位は AI による助言です。</p>
        </>
      )}
      {a.status && !a.status.analysis && !a.loading && <p className="text-xs text-stone-500">まだ分析していません。「分析する」を押すと市場需要との差分から伸ばすべき技術を助言します。</p>}
    </div>
  );
}
