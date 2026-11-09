"use client";

// マッチ理由の言語化（PRO版仕様書 §4.16。基本版にも開放）: マッチング結果の各行に付く「理由を見る」。
// 要求時のみ生成: 押したときに保存結果を取得し、無い・古い場合だけ生成する（一覧で自動生成しない）
import { useState } from "react";

type Result = { summary: string; matchedPoints: string[]; gaps: string[]; checkpoints: string[] };
type Status = {
  analysis: { result: Result; skillVersion: string; createdAt: string; reused: boolean } | null;
  stale: boolean;
  skillOutdated: boolean;
};

export function MatchExplain({ engineerId, projectId }: { engineerId: string; projectId: string }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const base = `/api/v1/engineers/${engineerId}/analyses/match-explain`;

  async function fetchStatus(method: "GET" | "POST"): Promise<Status | null> {
    const res =
      method === "GET"
        ? await fetch(`${base}?projectId=${encodeURIComponent(projectId)}`)
        : await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId }) });
    if (!res.ok) {
      const b = await res.json().catch(() => null);
      setError(b?.error?.message ?? "理由の取得に失敗しました");
      return null;
    }
    return (await res.json()) as Status;
  }

  async function show(force = false) {
    setOpen(true);
    if (status && !force) return;
    setLoading(true);
    setError(null);
    // 保存結果があり入力・スキル版とも最新ならそのまま使う。無い・古い場合のみ生成
    let s = force ? null : await fetchStatus("GET");
    if (s && (!s.analysis || s.stale || s.skillOutdated)) s = await fetchStatus("POST");
    if (!s && !error) s = await fetchStatus("POST");
    setLoading(false);
    if (s) setStatus(s);
  }

  return (
    <div className="mt-2">
      {!open ? (
        <button onClick={() => show()} className="text-xs text-orange-800 hover:underline">
          AI にマッチ理由を説明させる
        </button>
      ) : (
        <div className="rounded border border-amber-200 bg-amber-50/50 p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-stone-700">AI によるマッチ理由</span>
            <button onClick={() => setOpen(false)} className="text-stone-500 hover:underline">閉じる</button>
          </div>
          {loading && <p className="mt-1 text-stone-500">説明を作成中...</p>}
          {error && <p className="mt-1 text-red-600">{error}</p>}
          {status?.analysis && !loading && (
            <div className="mt-2 space-y-2 text-stone-700">
              <p>{status.analysis.result.summary}</p>
              {status.analysis.result.matchedPoints.length > 0 && (
                <p className="text-emerald-700">✓ {status.analysis.result.matchedPoints.join(" / ")}</p>
              )}
              {status.analysis.result.gaps.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-amber-800">
                  {status.analysis.result.gaps.map((g, i) => (
                    <li key={i}>{g}</li>
                  ))}
                </ul>
              )}
              {status.analysis.result.checkpoints.length > 0 && (
                <p className="text-stone-600">確認: {status.analysis.result.checkpoints.join(" / ")}</p>
              )}
              <p className="text-[11px] text-stone-500">
                分析日時: {new Date(status.analysis.createdAt).toLocaleString("ja-JP")} / スキル版: {status.analysis.skillVersion}
                {status.analysis.reused && " / 保存結果を再利用"}。点数はマッチングエンジンの算出値で、説明は AI による助言です。
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
