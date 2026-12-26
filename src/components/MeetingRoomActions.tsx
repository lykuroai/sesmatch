"use client";

// 一般の Web 会議の行操作（2026-11-07 郭指示）: 共有 URL の再表示・編集（題名・開始予定・メモ）・取消
// 2026-11-09 郭指示: レコードの削除を追加。取消済みの行は「削除」だけを出す
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CopyText } from "./CopyText";

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function MeetingRoomActions({ id, title, scheduledAt, note, status }: { id: string; title: string; scheduledAt: string; note: string | null; status: "SCHEDULED" | "CANCELLED" }) {
  const router = useRouter();
  const [mode, setMode] = useState<"none" | "url" | "edit">("none");
  const [guestUrl, setGuestUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function showUrl() {
    setError(null);
    const res = await fetch(`/api/v1/meetings/rooms/${id}/guest-url`);
    const b = await res.json().catch(() => null);
    if (res.ok) {
      setGuestUrl(b.guestUrl);
      setMode("url");
    } else setError(b?.error?.message ?? "URL を取得できませんでした");
  }
  async function cancel() {
    if (!window.confirm("この Web 会議を取り消しますか？（共有 URL も無効になります）")) return;
    const res = await fetch(`/api/v1/meetings/rooms/${id}/cancel`, { method: "POST" });
    if (res.ok) router.refresh();
    else setError("取消に失敗しました");
  }
  async function remove() {
    const msg = status === "SCHEDULED" ? "この Web 会議を削除しますか？（一覧から消え、共有 URL も使えなくなります。元に戻せません）" : "この Web 会議の記録を削除しますか？（元に戻せません）";
    if (!window.confirm(msg)) return;
    const res = await fetch(`/api/v1/meetings/rooms/${id}`, { method: "DELETE" });
    if (res.ok) router.refresh();
    else setError("削除に失敗しました");
  }
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const res = await fetch(`/api/v1/meetings/rooms/${id}`, {
      method: "PUT",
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
      setMode("none");
      router.refresh();
    } else setError(b?.error?.message ?? "変更に失敗しました");
  }

  const btn = "rounded border border-slate-300 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50";
  const dangerBtn = "rounded border border-red-200 px-2 py-1 text-xs text-red-700 hover:bg-red-50";
  if (status !== "SCHEDULED") {
    return (
      <span className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" onClick={remove} className={dangerBtn}>削除</button>
        {error && <span className="w-full text-xs text-red-600">{error}</span>}
      </span>
    );
  }
  if (mode === "edit") {
    return (
      <form onSubmit={save} className="flex w-full flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-left text-sm">
        <div className="min-w-[12rem] flex-1">
          <label className="mb-1 block text-xs text-slate-500">題名</label>
          <input name="title" required maxLength={100} defaultValue={title} className="w-full rounded border border-slate-300 px-2 py-1.5" />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-500">開始予定</label>
          <input type="datetime-local" name="scheduledAt" required defaultValue={toLocalInput(scheduledAt)} className="rounded border border-slate-300 px-2 py-1.5" />
        </div>
        <div className="min-w-[10rem] flex-1">
          <label className="mb-1 block text-xs text-slate-500">メモ</label>
          <input name="note" maxLength={500} defaultValue={note ?? ""} className="w-full rounded border border-slate-300 px-2 py-1.5" />
        </div>
        <button type="submit" disabled={loading} className="rounded bg-indigo-700 px-3 py-1.5 font-medium text-white hover:bg-indigo-800 disabled:opacity-50">変更を保存</button>
        <button type="button" onClick={() => { setMode("none"); setError(null); }} className="rounded border border-slate-300 px-3 py-1.5 text-slate-600 hover:bg-white">取消</button>
        <p className="w-full text-xs text-slate-500">開始予定を変えても共有 URL はそのまま使え、有効期間は新しい開始予定の1時間前〜3時間後になります。</p>
        {error && <p className="w-full text-xs text-red-600">{error}</p>}
      </form>
    );
  }
  return (
    <span className="flex flex-wrap items-center justify-end gap-2">
      <button type="button" onClick={showUrl} className={btn}>URL</button>
      <button type="button" onClick={() => { setMode("edit"); setError(null); }} className={btn}>編集</button>
      <button type="button" onClick={cancel} className={btn}>取消</button>
      <button type="button" onClick={remove} className={dangerBtn}>削除</button>
      {mode === "url" && guestUrl && (
        <span className="w-full rounded border border-amber-300 bg-amber-50 p-2 text-left text-xs text-slate-700">
          社外の相手に送る共有 URL（開始予定の1時間前〜3時間後に参加できます）:
          <span className="mt-1 block"><CopyText text={guestUrl} /></span>
          <button type="button" onClick={() => setMode("none")} className="mt-1 text-slate-500 hover:underline">閉じる</button>
        </span>
      )}
      {error && <span className="w-full text-xs text-red-600">{error}</span>}
    </span>
  );
}
