"use client";

// スキルシート改善提案（自社人材のみ、PRO。§4.16 第3段階）。登録内容＋取込原文＋市場需要から、匿名概要の改善案と指摘を作る。
// 改善案は自動反映しない: 「コピー」して編集画面に貼り付ける（郭決定）
import { useEffect, useState } from "react";
import Link from "next/link";
import { analysisMeta, useAnalysis } from "./useAnalysis";

type Result = {
  summaryDraft: string;
  skillNotes: { skill: string; issue: "MONTHS_UNKNOWN" | "STALE" | "UNDERSTATED" | "NOTATION" | "OTHER"; note: string }[];
  missingItems: { item: string; reason: string }[];
  keywordsToAdd: { skill: string; reason: string }[];
  caveats: string[];
};

const ISSUE_LABELS: Record<Result["skillNotes"][number]["issue"], string> = {
  MONTHS_UNKNOWN: "期間不明",
  STALE: "最終使用が古い",
  UNDERSTATED: "書き足りない",
  NOTATION: "表記ゆれ",
  OTHER: "その他",
};

export function SheetAdviceView({ engineerId }: { engineerId: string }) {
  const a = useAnalysis<Result, { hasSourceText: boolean }>(`/api/v1/engineers/${engineerId}/analyses/sheet-advice`);
  const [copied, setCopied] = useState(false);
  const load = a.load;
  useEffect(() => {
    void load();
  }, [load]);
  const r = a.status?.analysis?.result;

  async function copyDraft() {
    if (!r) return;
    try {
      await navigator.clipboard.writeText(r.summaryDraft);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-stone-500">
          登録内容・取込原文・市場需要から、他社に伝わりやすい匿名概要の改善案とスキル欄の指摘を作成します。改善案は自動では反映されません
        </p>
        <button onClick={() => a.run()} disabled={a.loading} className="rounded bg-orange-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-orange-800 disabled:opacity-50">
          {a.loading ? "作成中..." : a.status?.analysis ? (a.status.stale || a.status.skillOutdated ? "再作成" : "再作成（同じ結果）") : "改善提案を作成"}
        </button>
      </div>
      {a.error && <p className="text-xs text-red-600">{a.error}</p>}
      {a.status && !a.status.hasSourceText && (
        <p className="text-xs text-stone-500">取込原文がないため、登録済みの項目のみから作成します（書類から取り込んだ人材は原文も参照します）</p>
      )}
      {a.status && (a.status.stale || a.status.skillOutdated) && a.status.analysis && (
        <p className="rounded bg-amber-100 px-3 py-2 text-xs text-amber-800">
          {a.status.stale && "人材情報または市場データ（集計月）が作成時点から変わっています。"}
          {a.status.skillOutdated && "新しい分析観点があります。"}「再作成」で更新できます。
        </p>
      )}
      {r && a.status?.analysis && (
        <>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-stone-500">匿名概要の改善案（氏名・企業名・実額を含まないことをサーバーで確認済み）</p>
              <span className="flex items-center gap-2 text-xs">
                <button onClick={copyDraft} className="rounded border border-orange-700 px-2 py-0.5 text-orange-800 hover:bg-orange-50">
                  {copied ? "コピーしました" : "コピー"}
                </button>
                <Link href={`/engineers/${engineerId}/edit`} className="text-orange-800 hover:underline">
                  編集画面を開く →
                </Link>
              </span>
            </div>
            <p className="whitespace-pre-wrap rounded bg-white p-3 text-stone-700">{r.summaryDraft}</p>
            <p className="mt-1 text-[11px] text-stone-500">内容を確認のうえ、編集画面の「概要」に貼り付けてください</p>
          </div>
          {r.skillNotes.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-bold text-stone-500">スキル欄の指摘</p>
              <ul className="space-y-1">
                {r.skillNotes.map((x, i) => (
                  <li key={i} className="rounded bg-white p-2">
                    <span className="mr-2 rounded bg-stone-100 px-1.5 py-0.5 text-[11px] text-stone-600">{ISSUE_LABELS[x.issue]}</span>
                    <span className="font-medium">{x.skill}</span>
                    <p className="mt-0.5 text-stone-700">{x.note}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {r.missingItems.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-bold text-stone-500">未入力・不足している項目</p>
              <ul className="list-disc space-y-0.5 pl-5 text-amber-800">
                {r.missingItems.map((x, i) => (
                  <li key={i}>
                    <span className="font-medium">{x.item}</span>: {x.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {r.keywordsToAdd.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-bold text-stone-500">市場需要が高く、経験があるのに登録・概要にない技術</p>
              <ul className="list-disc space-y-0.5 pl-5 text-emerald-700">
                {r.keywordsToAdd.map((x, i) => (
                  <li key={i}>
                    <span className="font-medium">{x.skill}</span>: {x.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {r.caveats.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-stone-500">
              {r.caveats.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-stone-500">{analysisMeta(a.status.analysis)}。この提案は AI による助言であり、反映の判断は担当者が行ってください。</p>
        </>
      )}
      {a.status && !a.status.analysis && !a.loading && (
        <p className="text-xs text-stone-500">まだ作成していません。「改善提案を作成」を押すと、匿名概要の改善案とスキル欄の指摘を作成します。</p>
      )}
    </div>
  );
}
