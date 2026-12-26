"use client";

// 一般の Web 会議（商談に紐づかない会議室）の作成（2026-11-07 郭指示）。題名・開始予定・メモを入れて POST /meetings/rooms。
// 作成後は社外の相手に送る共有 URL を表示する（URL は一覧の「URL」からいつでも再表示できる）
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CopyText } from "./CopyText";

export function MeetingRoomCreateForm({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guestUrl, setGuestUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const res = await fetch("/api/v1/meetings/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: String(f.get("title") ?? "").trim(),
        scheduledAt: new Date(String(f.get("scheduledAt"))).toISOString(),
        note: String(f.get("note") ?? "").trim() || null,
      }),
    });
    setLoading(false);
    const b = await res.json().catch(() => null);
    if (res.ok) {
      setGuestUrl(b?.guestUrl ?? null);
      router.refresh();
    } else {
      setError(b?.error?.message ?? "作成に失敗しました");
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => { setOpen(true); setGuestUrl(null); setError(null); }}
        disabled={!enabled}
        className="rounded bg-indigo-700 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-800 disabled:opacity-50"
      >
        Web 会議を作成
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm shadow-sm">
      <h3 className="mb-3 font-bold">Web 会議を作成</h3>
      {guestUrl ? (
        <div className="rounded border border-amber-300 bg-amber-50 p-3 text-xs text-slate-700">
          <p className="mb-1 font-medium">作成しました。社外の相手にはこの共有 URL を送ってください（開始予定の1時間前から3時間後まで参加できます。一覧の「URL」からいつでも再表示できます）。</p>
          <CopyText text={guestUrl} />
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[14rem] flex-1">
            <label className="mb-1 block text-xs text-slate-500">題名</label>
            <input name="title" required maxLength={100} placeholder="例: ○○社 定例打合せ" className="w-full rounded border border-slate-300 bg-white px-2 py-1.5" />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">開始予定</label>
            <input type="datetime-local" name="scheduledAt" required className="rounded border border-slate-300 bg-white px-2 py-1.5" />
          </div>
          <div className="min-w-[12rem] flex-1">
            <label className="mb-1 block text-xs text-slate-500">メモ（任意）</label>
            <input name="note" maxLength={500} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5" />
          </div>
          <button type="submit" disabled={loading} className="rounded bg-indigo-700 px-3 py-1.5 font-medium text-white hover:bg-indigo-800 disabled:opacity-50">
            作成
          </button>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => { setOpen(false); setGuestUrl(null); setError(null); }} className="rounded border border-slate-300 bg-white px-3 py-1.5 text-slate-600 hover:bg-slate-50">
          {guestUrl ? "閉じる" : "取消"}
        </button>
        {!guestUrl && <span className="text-xs text-slate-500">案件・人材・商談とは紐づけません。自社の担当者は一覧の「参加」から、社外の相手は共有 URL から参加します。</span>}
      </div>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </form>
  );
}
