"use client";

// 適正単価の助言（自社人材のみ、PRO）。市場レンジは公開案件の「単価上限」の集計（希望・成約単価ではない）
import { useEffect } from "react";
import { analysisMeta, useAnalysis } from "./useAnalysis";

type Result = {
  summary: string;
  assessment: "BELOW" | "IN_RANGE" | "ABOVE" | "INSUFFICIENT_DATA";
  reasons: string[];
  negotiationPoints: string[];
  skillsToRaiseRate: string[];
  caveats: string[];
};
type Position = "BELOW_Q1" | "IN_RANGE" | "ABOVE_Q3";
type Assessment = {
  month: string;
  rateBand: string;
  rows: { skill: string; prefecture: string; count: number; q1Yen: number; medianYen: number; q3Yen: number; position: Position }[];
  overall: Position | "INSUFFICIENT_DATA";
};

const ASSESS_LABELS: Record<Result["assessment"], string> = {
  BELOW: "案件上限レンジより低め（引き上げ余地の可能性）",
  IN_RANGE: "案件上限レンジの範囲内",
  ABOVE: "案件上限レンジより高め（交渉で抑えられる可能性）",
  INSUFFICIENT_DATA: "市場データ不足のため判断不可",
};
const POS_LABELS: Record<Position, string> = { BELOW_Q1: "下位25%未満", IN_RANGE: "範囲内", ABOVE_Q3: "上位25%超" };
const man = (yen: number) => `${Math.round(yen / 10_000)}万円`;

export function RateAdviceView({ engineerId }: { engineerId: string }) {
  const a = useAnalysis<Result, { assessment: Assessment }>(`/api/v1/engineers/${engineerId}/analyses/rate-advice`);
  const load = a.load;
  useEffect(() => {
    void load();
  }, [load]);
  const s = a.status?.assessment;
  const r = a.status?.analysis?.result;
  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-start justify-between gap-3">
        <p className="rounded bg-stone-100 px-3 py-2 text-xs text-stone-600">
          市場レンジは公開中案件が提示する<strong>月額単価の上限</strong>をスキル×都道府県で集計したものです（異常値除外、母数5件以上）。人材の希望単価や成約単価ではありません。人材側は10万円幅の帯で比較します。
        </p>
        <button onClick={() => a.run()} disabled={a.loading} className="shrink-0 rounded bg-orange-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-orange-800 disabled:opacity-50">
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
      {s && (
        <div>
          <p className="mb-1 text-xs font-bold text-stone-500">希望単価帯 {s.rateBand} と市場レンジの位置（集計月 {s.month}）</p>
          {s.rows.length === 0 ? (
            <p className="text-xs text-stone-400">主要スキルに対応する市場データ（母数5件以上）がありません</p>
          ) : (
            <table className="w-full text-xs">
              <thead className="text-left text-stone-500">
                <tr>
                  <th className="py-1">スキル</th>
                  <th className="py-1">地域</th>
                  <th className="py-1">母数</th>
                  <th className="py-1">下位25%</th>
                  <th className="py-1">中央値</th>
                  <th className="py-1">上位25%</th>
                  <th className="py-1">希望帯の位置</th>
                </tr>
              </thead>
              <tbody>
                {s.rows.map((row, i) => (
                  <tr key={i} className="border-t border-stone-100">
                    <td className="py-1 font-medium">{row.skill}</td>
                    <td className="py-1">{row.prefecture}</td>
                    <td className="py-1">{row.count}</td>
                    <td className="py-1">{man(row.q1Yen)}</td>
                    <td className="py-1">{man(row.medianYen)}</td>
                    <td className="py-1">{man(row.q3Yen)}</td>
                    <td className="py-1">{POS_LABELS[row.position]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      {r && a.status?.analysis && (
        <>
          <p className="font-medium text-stone-800">{ASSESS_LABELS[r.assessment]}</p>
          <p className="text-stone-700">{r.summary}</p>
          {r.reasons.length > 0 && <List title="根拠" items={r.reasons} />}
          {r.negotiationPoints.length > 0 && <List title="交渉の論点" items={r.negotiationPoints} />}
          {r.skillsToRaiseRate.length > 0 && <p className="text-stone-700">単価に効く技術: {r.skillsToRaiseRate.join("・")}</p>}
          {r.caveats.length > 0 && <List title="注意点" items={r.caveats} muted />}
          <p className="text-[11px] text-stone-500">{analysisMeta(a.status.analysis)}。位置の判定は機械計算、文章は AI による助言です。単価の提示・交渉は担当者が行ってください。</p>
        </>
      )}
      {a.status && !a.status.analysis && !a.loading && <p className="text-xs text-stone-500">まだ分析していません。「分析する」を押すと希望単価帯の妥当性と交渉の論点を助言します。</p>}
    </div>
  );
}

function List({ title, items, muted }: { title: string; items: string[]; muted?: boolean }) {
  return (
    <div>
      <p className="mb-1 text-xs font-bold text-stone-500">{title}</p>
      <ul className={`list-disc space-y-0.5 pl-5 ${muted ? "text-stone-500" : "text-stone-700"}`}>
        {items.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </div>
  );
}
