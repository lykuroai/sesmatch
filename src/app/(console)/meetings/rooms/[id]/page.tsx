import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getAuth } from "@/server/session-rsc";
import { joinMeetingRoom } from "@/server/services/meeting-rooms";
import { JitsiRoom } from "@/components/JitsiRoom";

// 一般の Web 会議（商談に紐づかない会議室）への担当者の参加画面（2026-11-07 郭指示）。参加 JWT はサーバー側で発行する
export const metadata = { title: "Web 会議に参加" };

export default async function MeetingRoomPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const { id } = await params;
  const r = await joinMeetingRoom(auth, id);
  if ("error" in r) {
    if (r.error?.code === "NOT_FOUND") notFound();
    return (
      <div>
        <Link href="/meetings" className="text-sm text-indigo-800 hover:underline">← Web 会議の一覧に戻る</Link>
        <p className="mt-4 rounded bg-amber-50 p-3 text-sm text-amber-800">{r.error?.message ?? "参加できません"}</p>
      </div>
    );
  }
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href="/meetings" className="text-sm text-indigo-800 hover:underline">← Web 会議の一覧に戻る</Link>
          <span className="ml-3 text-sm font-medium">{r.title}</span>
        </div>
        <p className="text-xs text-slate-500">録画・文字起こしは行いません。会話内容は保存されません。</p>
      </div>
      <JitsiRoom domain={r.domain} room={r.room} token={r.token} limitEndsAt={r.limitEndsAt ? r.limitEndsAt.toISOString() : null} />
    </div>
  );
}
