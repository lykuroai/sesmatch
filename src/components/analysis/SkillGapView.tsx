"use client";

// スキルギャップ分析（人材 × 案件、PRO）の表示部品。人材詳細のタブとマッチング結果の各行から使う。
// 充足表（機械判定）を先に出し、LLM の助言（補い方・代替候補・提案文・確認事項）を続けて表示する
import { useEffect } from "react";
import { PRIORITY_LABELS, STATUS_LABELS, analysisMeta, useAnalysis } from "./useAnalysis";

type Result = {
  summary: string;
  gaps: { skill: string; advice: string; alternatives: string[]; priority: "high" | "medium" | "low" }[];
  proposalText: string;
  checkpoints: string[];
};
type Row = { name: string; required: boolean; minMonths: number | null; held: boolean; months: number | null; lastUsedAt: string | null; status: "OK" | "SHORT" | "STALE" | "MISSING" };
type Extra = { fulfillment: { rows: Row[]; requiredTotal: number; requiredOk: number; requiredMissing: number; preferredTotal: number; preferredHeld: number } };

const statusClass: Record<Row["status"], string> = {
  OK: "bg-emerald-50 text-emerald-700",
  SHORT: "bg-amber-50 text-amber-800",
  STALE: "bg-amber-50 text-amber-800",
  MISSING: "bg-red-50 text-red-700",
};

export function SkillGapView({ engineerId, projectId }: { engineerId: string; projectId: string }) {
  const a = useAnalysis<Result, Extra>(`/api/v1/engineers/${engineerId}/analyses/skill-gap`, { projectId }, { projectId });
  const open = a.open;
  useEffect(() => {
    void open();
  }, [open]);

  const f = a.status?.fulfillment;
  const r = a.status?.analysis?.result;
  return (
    <div className="space-y-3 text-sm">
      {a.loading && <p className="text-xs text-slate-500">分析中...</p>}
      {a.error && <p className="text-xs text-red-600">{a.error}</p>}
      {f && (
        <div>
          <p className="mb-1 text-xs font-bold text-slate-500">
            スキル充足表（機械判定）: 必須 {f.requiredOk}/{f.requiredTotal} 件充足、歓迎 {f.preferredHeld}/{f.preferredTotal} 件保有
          </p>
          <table className="w-full text-xs">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1">区分</th>
                <th className="py-1">スキル</th>
                <th className="py-1">要件</th>
                <th className="py-1">人材の経験</th>
                <th className="py-1">最終使用</th>
                <th className="py-1">判定</th>
              </tr>
            </thead>
            <tbody>
              {f.rows.map((row, i) => (
                <tr key={i} className="border-t border-slate-100">
                  <td className="py-1 text-slate-500">{row.required ? "必須" : "歓迎"}</td>
                  <td className="py-1 font-medium">{row.name}</td>
                  <td className="py-1">{row.minMonths ? `${row.minMonths}ヶ月〜` : "-"}</td>
                  <td className="py-1">{row.held ? (row.months == null ? "工程・役割・業種欄で保有" : row.months > 0 ? `${row.months}ヶ月` : "期間不明") : "-"}</td>
                  <td className="py-1">{row.lastUsedAt ?? "-"}</td>
                  <td className="py-1">
                    <span className={`rounded px-1.5 py-0.5 ${statusClass[row.status]}`}>{STATUS_LABELS[row.status]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {r && a.status?.analysis && (
        <>
          <p className="text-slate-700">{r.summary}</p>
          {r.gaps.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-bold text-slate-500">不足の補い方（AI の助言）</p>
              <ul className="space-y-1.5">
                {r.gaps.map((g, i) => (
                  <li key={i} className="rounded bg-white p-2">
                    <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">優先度 {PRIORITY_LABELS[g.priority]}</span>
                    <span className="font-medium">{g.skill}</span>
                    <p className="mt-1 text-slate-700">{g.advice}</p>
                    {g.alternatives.length > 0 && <p className="mt-0.5 text-xs text-slate-500">近接する保有技術: {g.alternatives.join("・")}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <p className="mb-1 text-xs font-bold text-slate-500">提案文の案</p>
            <p className="whitespace-pre-wrap rounded bg-white p-3 text-slate-700">{r.proposalText}</p>
          </div>
          {r.checkpoints.length > 0 && <p className="text-xs text-slate-600">確認: {r.checkpoints.join(" / ")}</p>}
          <p className="text-[11px] text-slate-500">{analysisMeta(a.status.analysis)}。充足判定は登録データからの機械判定、補い方は AI による助言です。</p>
        </>
      )}
    </div>
  );
}
