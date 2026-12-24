"use client";

// 新着メールのワンクリック停止（ログイン不要）。メールソフトのリンク先読みで停止されないよう、ボタン押下（POST）で停止する
import { useState } from "react";

export function StopNewArrivalMail({ token, emailHint, enabled }: { token: string; emailHint: string; enabled: boolean }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">(enabled ? "idle" : "done");

  async function stop() {
    setState("busy");
    try {
      const res = await fetch("/api/v1/alerts/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      setState(res.ok ? "done" : "error");
    } catch {
      setState("error");
    }
  }

  if (state === "done")
    return (
      <div className="mt-4 rounded bg-white p-5 text-sm text-stone-700 shadow-sm">
        <p className="font-bold text-stone-900">新着メールの配信を停止しました。</p>
        <p className="mt-2">宛先 {emailHint} への新着メールは、次の配信日から届きません。商談・面談・契約などの通知メールは引き続き届きます。</p>
        <p className="mt-2">再開・条件の変更は、ログイン後の会社マイページ「新着メール」から行えます。</p>
        <a href="/company/alerts" className="mt-3 inline-block text-orange-800 underline">設定画面を開く</a>
      </div>
    );
  return (
    <div className="mt-4 rounded bg-white p-5 text-sm text-stone-700 shadow-sm">
      <p>宛先 <span className="font-bold">{emailHint}</span> への新着メール（平日1日1回）の配信を停止します。</p>
      <button type="button" onClick={stop} disabled={state === "busy"} className="mt-4 rounded bg-orange-700 px-5 py-2 text-sm font-bold text-white hover:bg-orange-800 disabled:opacity-50">
        {state === "busy" ? "停止中…" : "配信を停止する"}
      </button>
      {state === "error" && <p className="mt-3 text-red-600">停止できませんでした。時間をおいて再度お試しいただくか、ログイン後の会社マイページ「新着メール」から停止してください。</p>}
    </div>
  );
}
