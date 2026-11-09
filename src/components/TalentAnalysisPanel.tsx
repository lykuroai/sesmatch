"use client";

// LLM 人材分析（PRO版仕様書 §4.16）: 人材詳細の「AI 分析」欄。
// 要求時のみ生成: 開いた時点では保存結果だけを取得（GET、LLM は呼ばない）。「分析する」「再分析」で POST。
// 結果は助言として表示し、分析日時・スキル版を併記する
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

type ProfileResult = {
  strengths: string[];
  concerns: string[];
  suitableProjects: string[];
  appealText: string;
  confidence: "high" | "medium" | "low";
};
type Status = {
  analysis: { id: string; result: ProfileResult; skillVersion: string; model: string; createdAt: string; reused: boolean } | null;
  stale: boolean;
  skillOutdated: boolean;
  currentSkillVersion: string;
};

const CONFIDENCE_LABELS = { high: "高", medium: "中", low: "低" } as const;

export function TalentAnalysisPanel({ engineerId, pro }: { engineerId: string; pro: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch(`/api/v1/engineers/${engineerId}/analyses/profile`);
    setLoading(false);
    if (!res.ok) {
      const b = await res.json().catch(() => null);
      setError(b?.error?.message ?? "分析結果の取得に失敗しました");
      return;
    }
    setStatus(await res.json());
  }, [engineerId]);

  useEffect(() => {
    if (pro) void load();
  }, [pro, load]);

  async function run() {
    setRunning(true);
    setError(null);
    const res = await fetch(`/api/v1/engineers/${engineerId}/analyses/profile`, { method: "POST" });
    setRunning(false);
    if (!res.ok) {
      const b = await res.json().catch(() => null);
      setError(b?.error?.message ?? "分析に失敗しました");
      return;
    }
    setStatus(await res.json());
  }

  return (
    <section className="mt-6 rounded-xl border border-amber-200 bg-amber-50/40 p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-bold">
          <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">PRO</span>
          AI 分析（人材プロフィール）
        </h2>
        {pro && (
          <button
            onClick={run}
            disabled={running || loading}
            className="rounded bg-orange-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-orange-800 disabled:opacity-50"
          >
            {running ? "分析中..." : status?.analysis ? (status.stale || status.skillOutdated ? "再分析" : "再分析（同じ結果）") : "分析する"}
          </button>
        )}
      </div>
      {!pro && (
        <p className="mt-2 text-sm text-stone-600">
          人材の強み・懸念点・向く案件像・アピール文案を AI が助言として作成します。PRO 版の機能です。
          <Link href="/pricing" className="ml-2 text-emerald-700 hover:underline">料金を見る →</Link>
        </p>
      )}
      {pro && error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      {pro && !status?.analysis && !loading && !error && (
        <p className="mt-2 text-sm text-stone-600">
          まだ分析していません。「分析する」を押すと、登録済みのスキル・工程・稼働条件（匿名情報のみ）から強み・懸念点・向く案件像・アピール文案を作成します。結果は保存され、人材情報が変わるまで再利用されます。
        </p>
      )}
      {pro && status?.analysis && (
        <div className="mt-3 space-y-3 text-sm">
          {(status.stale || status.skillOutdated) && (
            <p className="rounded bg-amber-100 px-3 py-2 text-xs text-amber-800">
              {status.stale && "人材情報が分析時点から変わっています。"}
              {status.skillOutdated && "新しい分析観点があります。"}
              「再分析」で最新の結果に更新できます。
            </p>
          )}
          <Block title="強み" items={status.analysis.result.strengths} tone="emerald" />
          <Block title="懸念点・確認すべき点" items={status.analysis.result.concerns} tone="amber" empty="特になし" />
          <Block title="向く案件像" items={status.analysis.result.suitableProjects} tone="stone" />
          <div>
            <p className="mb-1 text-xs font-bold text-stone-500">アピール文案</p>
            <p className="whitespace-pre-wrap rounded bg-white p-3 text-stone-700">{status.analysis.result.appealText}</p>
          </div>
          <p className="text-xs text-stone-500">
            分析日時: {new Date(status.analysis.createdAt).toLocaleString("ja-JP")} / 確からしさ: {CONFIDENCE_LABELS[status.analysis.result.confidence]} / スキル版: {status.analysis.skillVersion}
            {status.analysis.reused && " / 保存結果を再利用"}
            。この結果は AI による助言であり、採否や条件の判断は担当者が行ってください。
          </p>
        </div>
      )}
    </section>
  );
}

function Block({ title, items, tone, empty }: { title: string; items: string[]; tone: "emerald" | "amber" | "stone"; empty?: string }) {
  const color = tone === "emerald" ? "text-emerald-700" : tone === "amber" ? "text-amber-800" : "text-stone-700";
  return (
    <div>
      <p className="mb-1 text-xs font-bold text-stone-500">{title}</p>
      {items.length === 0 ? (
        <p className="text-stone-400">{empty ?? "-"}</p>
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
