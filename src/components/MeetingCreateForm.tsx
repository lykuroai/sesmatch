"use client";

// 「Web 会議」画面からの面談登録（2026-11-07 郭指示: 画面上で Web 会議を作成・編集できるように）。
// 商談（双方承認後のもの）を選び、日時・方法・メモを入れて POST /entries/:id/interviews を呼ぶ。
// 方法に Web 会議（組込み）を選んだ場合（PRO）は会議室も作られ、本人用 URL をこの場で一度だけ表示する
import { useState } from "react";
import { useRouter } from "next/navigation";

const WEB_MEETING = "Web会議（組込み）";

export type SchedulableEntry = {
  id: string;
  side: "DEMAND" | "SUPPLY";
  projectCode: string;
  projectName: string;
  engineerCode: string;
  engineerName: string | null;
  counterpartCompanyName: string | null;
};

export function MeetingCreateForm({ entries, webMeeting }: { entries: SchedulableEntry[]; webMeeting: boolean }) {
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
    const entryId = String(f.get("entryId") ?? "");
    const res = await fetch(`/api/v1/entries/${entryId}/interviews`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scheduledAt: new Date(String(f.get("scheduledAt"))).toISOString(),
        method: f.get("method"),
        note: String(f.get("note") ?? "").trim() || undefined,
      }),
    });
    setLoading(false);
    const b = await res.json().catch(() => null);
    if (res.ok) {
      if (b?.meetingError) setError(`面談は登録しましたが、Web 会議を作成できませんでした: ${b.meetingError}`);
      if (b?.meeting?.guestUrl) setGuestUrl(b.meeting.guestUrl);
      else if (!b?.meetingError) setOpen(false);
      router.refresh();
    } else {
      setError(b?.error?.message ?? "登録に失敗しました");
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => { setOpen(true); setGuestUrl(null); setError(null); }}
        className="rounded bg-orange-700 px-4 py-2 text-sm font-medium text-white hover:bg-orange-800"
      >
        面談を登録
      </button>
    );
  }
  const label = (en: SchedulableEntry) =>
    `${en.side === "DEMAND" ? "自社案件" : "自社人材"}｜${en.projectCode} ${en.projectName}｜${en.engineerCode}${en.engineerName ? ` ${en.engineerName}` : ""}${en.counterpartCompanyName ? `｜${en.counterpartCompanyName}` : ""}`;
  return (
    <form onSubmit={submit} className="rounded-xl border border-orange-200 bg-orange-50 p-4 text-sm shadow-sm">
      <h2 className="mb-3 font-bold">面談を登録</h2>
      {entries.length === 0 ? (
        <p className="mb-3 text-xs text-stone-500">面談を設定できる商談（商談開始後のもの）がありません。商談管理で双方承認を済ませてください。</p>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full">
            <label className="mb-1 block text-xs text-stone-500">商談</label>
            <select name="entryId" required className="w-full rounded border border-stone-300 bg-white px-2 py-1.5">
              {entries.map((en) => (
                <option key={en.id} value={en.id}>
                  {label(en)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-stone-500">日時</label>
            <input type="datetime-local" name="scheduledAt" required className="rounded border border-stone-300 bg-white px-2 py-1.5" />
          </div>
          <div>
            <label className="mb-1 block text-xs text-stone-500">方法</label>
            <select name="method" className="rounded border border-stone-300 bg-white px-2 py-1.5">
              {webMeeting && <option>{WEB_MEETING}</option>}
              <option>オンライン</option>
              <option>対面</option>
            </select>
          </div>
          <div className="min-w-[12rem] flex-1">
            <label className="mb-1 block text-xs text-stone-500">メモ</label>
            <input name="note" className="w-full rounded border border-stone-300 bg-white px-2 py-1.5" />
          </div>
          <button type="submit" disabled={loading} className="rounded bg-orange-700 px-3 py-1.5 font-medium text-white hover:bg-orange-800 disabled:opacity-50">
            登録
          </button>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => { setOpen(false); setGuestUrl(null); setError(null); }} className="rounded border border-stone-300 bg-white px-3 py-1.5 text-stone-600 hover:bg-stone-50">
          {guestUrl ? "閉じる" : "取消"}
        </button>
        {webMeeting && <span className="text-xs text-stone-500">方法に「{WEB_MEETING}」を選ぶと会議室が同時に作成され、人材本人用の参加 URL が表示されます。</span>}
      </div>
      {guestUrl && (
        <p className="mt-3 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-stone-700">
          人材本人用の参加 URL（面談予定の前後1時間のみ有効。本人へ転送してください。再表示はできません）:
          <code className="ml-1 break-all">{guestUrl}</code>
        </p>
      )}
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </form>
  );
}
