"use client";

// 人材分析の取得・生成（PRO版仕様書 §4.16）。要求時のみ生成の共通手順:
// GET で保存結果を取得し、無い・入力が変わった・スキルが改訂された場合だけ POST で生成する
import { useCallback, useState } from "react";

export type AnalysisStatus<R, X = Record<string, unknown>> = {
  analysis: { id: string; result: R; skillVersion: string; model: string; createdAt: string; reused: boolean } | null;
  stale: boolean;
  skillOutdated: boolean;
  currentSkillVersion: string;
} & X;

export function useAnalysis<R, X = Record<string, unknown>>(path: string, query?: Record<string, string>, body?: object) {
  const [status, setStatus] = useState<AnalysisStatus<R, X> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qs = query ? `?${new URLSearchParams(query).toString()}` : "";
  const bodyJson = body ? JSON.stringify(body) : undefined;

  const request = useCallback(
    async (method: "GET" | "POST"): Promise<AnalysisStatus<R, X> | null> => {
      const res =
        method === "GET"
          ? await fetch(`${path}${qs}`)
          : await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: bodyJson });
      if (!res.ok) {
        const b = await res.json().catch(() => null);
        setError(b?.error?.message ?? "分析結果の取得に失敗しました");
        return null;
      }
      return (await res.json()) as AnalysisStatus<R, X>;
    },
    [path, qs, bodyJson]
  );

  // 保存結果のみ取得（LLM は呼ばない）
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const s = await request("GET");
    setLoading(false);
    if (s) setStatus(s);
    return s;
  }, [request]);

  // 生成（同じ入力・スキル版の保存結果があればサーバー側で再利用される）
  const run = useCallback(async () => {
    setLoading(true);
    setError(null);
    const s = await request("POST");
    setLoading(false);
    if (s) setStatus(s);
    return s;
  }, [request]);

  // 「開く」: 保存結果が最新ならそれを使い、無い・古い場合だけ生成する
  const open = useCallback(async () => {
    setLoading(true);
    setError(null);
    let s = await request("GET");
    if (s && (!s.analysis || s.stale || s.skillOutdated)) s = await request("POST");
    setLoading(false);
    if (s) setStatus(s);
    return s;
  }, [request]);

  return { status, loading, error, load, run, open };
}

export const PRIORITY_LABELS: Record<string, string> = { high: "高", medium: "中", low: "低" };
export const STATUS_LABELS: Record<string, string> = { OK: "充足", SHORT: "経験不足", STALE: "要確認（最終使用が古い）", MISSING: "未保有" };

// 共通フッター文言用
export function analysisMeta(a: { createdAt: string; skillVersion: string; reused: boolean }) {
  return `分析日時: ${new Date(a.createdAt).toLocaleString("ja-JP")} / スキル版: ${a.skillVersion}${a.reused ? " / 保存結果を再利用" : ""}`;
}
