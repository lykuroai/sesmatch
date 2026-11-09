import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/session-rsc";
import { hasPermission } from "@/server/auth/rbac";
import { hasFeature } from "@/server/plan/features";
import { listCompanyInterviews, listSchedulableEntries, meetingAvailable } from "@/server/services/meetings";
import { listMeetingRooms } from "@/server/services/meeting-rooms";
import { MeetingRoomCreateForm } from "@/components/MeetingRoomCreateForm";
import { MeetingRoomActions } from "@/components/MeetingRoomActions";
import { MeetingCreateForm } from "@/components/MeetingCreateForm";
import { InterviewEditForm } from "@/components/InterviewEditForm";
import { FREE_MEETING_COOLDOWN_MINUTES, FREE_MEETING_LIMIT_MINUTES } from "@/lib/meeting-limit";
import { MeetingControls } from "@/components/MeetingControls";

// Web 会議（左メニュー。2026-11-05 郭指示）: 自社が当事者の面談を一覧にし、Web 会議（組込み）の面談はここから参加する。
// 2026-11-07 郭指示: 面談の登録（商談を選んで日時・方法を入力）と、各行での編集（日時・方法・メモ）・会議室の作成／再発行／無効化も
// この画面上で行えるようにした（商談詳細の面談欄と同じ API・同じ部品を使う）。
// 同日 郭指示: 商談に紐づかない「一般の Web 会議」（社外の相手に共有 URL を送る会議室）もここで作成・編集・取消する（services/meeting-rooms.ts）
// 2026-11-09 郭指示: 一般の Web 会議のみ、各行の「削除」でレコードごと物理削除できる（interview.manage。取消済みの会議も削除できる）。面談には削除を付けない
export const metadata = { title: "Web 会議" };

const fmt = (d: Date) => d.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit" });

export default async function MeetingsPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!hasPermission(auth.roles, "entry.read")) {
    return (
      <div>
        <h1 className="mb-4 text-2xl font-bold">Web 会議</h1>
        <p className="text-sm text-stone-500">商談の閲覧権限がありません（entry.read）。</p>
      </div>
    );
  }
  const canInterview = hasPermission(auth.roles, "interview.manage");
  // 2026-11-09 郭指示: Web 会議は基本版にも提供（基本版が主催する会議は1回40分で自動終了、PRO は無制限）
  const webMeetingOn = meetingAvailable();
  const unlimited = hasFeature(auth, "web_meeting");
  const [rows, schedulable, rooms] = await Promise.all([listCompanyInterviews(auth), canInterview ? listSchedulableEntries(auth) : Promise.resolve([]), listMeetingRooms(auth)]);
  const upcomingRooms = rooms.filter((r) => r.upcoming);
  const recentRooms = rooms.filter((r) => !r.upcoming).reverse();
  const upcoming = rows.filter((r) => r.upcoming);
  const recent = rows.filter((r) => !r.upcoming).reverse();

  const table = (list: typeof rows, emptyText: string) =>
    list.length === 0 ? (
      <p className="rounded-xl border border-stone-200 bg-white p-6 text-sm text-stone-400 shadow-sm">{emptyText}</p>
    ) : (
      <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-xs text-stone-500">
            <tr>
              <th className="px-3 py-2">日時</th>
              <th className="px-3 py-2">案件</th>
              <th className="hidden px-3 py-2 sm:table-cell">人材</th>
              <th className="hidden px-3 py-2 md:table-cell">相手企業</th>
              <th className="px-3 py-2">方法</th>
              <th className="px-3 py-2 text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => {
              const scheduled = r.status === "SCHEDULED";
              return (
                <tr key={r.id} className="border-t border-stone-100 align-top">
                  <td className="whitespace-nowrap px-3 py-2 font-medium">
                    {fmt(r.scheduledAt)}
                    {!scheduled && <span className="ml-1 text-xs text-stone-400">{r.status === "DONE" ? "終了" : "取消"}</span>}
                  </td>
                  <td className="px-3 py-2">
                    <span className={`mr-1 rounded px-1.5 py-0.5 text-xs ${r.side === "DEMAND" ? "bg-orange-100 text-orange-900" : "bg-purple-100 text-purple-800"}`}>
                      {r.side === "DEMAND" ? "自社案件" : "自社人材"}
                    </span>
                    {r.projectCode} {r.projectName}
                  </td>
                  <td className="hidden px-3 py-2 sm:table-cell">
                    {r.engineerCode}
                    {r.engineerName ? ` ${r.engineerName}` : ""}
                  </td>
                  <td className="hidden px-3 py-2 md:table-cell">{r.counterpartCompanyName ?? "-"}</td>
                  <td className="px-3 py-2">
                    {r.method}
                    {r.note && <span className="ml-1 text-xs text-stone-400">{r.note}</span>}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {r.hasMeeting && scheduled && (
                        <Link href={`/entries/${r.entryId}/meeting/${r.id}`} className="rounded bg-orange-700 px-3 py-1 text-xs font-medium text-white hover:bg-orange-800">
                          参加
                        </Link>
                      )}
                      {/* 編集（日時・方法・メモ）: 予定中のみ、interview.manage 権限。商談詳細の面談欄と同じ部品 */}
                      {scheduled && canInterview && (
                        <InterviewEditForm
                          interviewId={r.id}
                          scheduledAt={r.scheduledAt.toISOString()}
                          method={r.method}
                          note={r.note ?? null}
                          webMeeting={webMeetingOn}
                        />
                      )}
                      {/* 会議室の作成／再発行（PRO）・無効化: 参加リンクは上の「参加」で出すので hasMeeting でも重複表示しない */}
                      {scheduled && canInterview && (webMeetingOn || r.hasMeeting) && (
                        <MeetingControls
                          entryId={r.entryId}
                          interviewId={r.id}
                          hasMeeting={r.hasMeeting}
                          canCreate={webMeetingOn}
                          canManage
                          guestExpiresAt={r.guestExpiresAt ? r.guestExpiresAt.toISOString() : null}
                          hideJoin
                        />
                      )}
                      <Link href={`/entries/${r.entryId}`} className="text-xs text-orange-800 hover:underline">
                        商談を開く
                      </Link>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );

  const roomTable = (list: typeof rooms, emptyText: string) =>
    list.length === 0 ? (
      <p className="rounded-xl border border-stone-200 bg-white p-6 text-sm text-stone-400 shadow-sm">{emptyText}</p>
    ) : (
      <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-xs text-stone-500">
            <tr>
              <th className="px-3 py-2">開始予定</th>
              <th className="px-3 py-2">題名</th>
              <th className="hidden px-3 py-2 sm:table-cell">メモ</th>
              <th className="px-3 py-2 text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => {
              const scheduled = r.status === "SCHEDULED";
              return (
                <tr key={r.id} className="border-t border-stone-100 align-top">
                  <td className="whitespace-nowrap px-3 py-2 font-medium">
                    {fmt(r.scheduledAt)}
                    {!scheduled && <span className="ml-1 text-xs text-stone-400">取消</span>}
                  </td>
                  <td className="px-3 py-2">{r.title}</td>
                  <td className="hidden px-3 py-2 text-stone-500 sm:table-cell">{r.note}</td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {scheduled && webMeetingOn && (
                        <Link href={`/meetings/rooms/${r.id}`} className="rounded bg-orange-700 px-3 py-1 text-xs font-medium text-white hover:bg-orange-800">
                          参加
                        </Link>
                      )}
                      {canInterview && (
                        <MeetingRoomActions id={r.id} title={r.title} scheduledAt={r.scheduledAt.toISOString()} note={r.note} status={r.status} />
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );

  return (
    <div>
      <h1 className="mb-2 text-2xl font-bold">Web 会議</h1>
      <p className="mb-4 text-sm text-stone-500">
        自社が当事者の面談の一覧です。Web会議（組込み）の面談は「参加」からコンソール内で参加できます（面談予定の前後1時間が目安）。
        面談の登録・日時の変更・会議室の作成はこの画面か、商談詳細の面談欄で行えます。
        {webMeetingOn && !unlimited && (
          <span className="ml-1">
            基本版のため、自社が主催する会議（商談の両社とも基本版の面談を含む）は開始から{FREE_MEETING_LIMIT_MINUTES}分で自動終了し、終了から{FREE_MEETING_COOLDOWN_MINUTES}分後に再開できます。PRO 版は時間無制限です。
            <Link href="/pricing" target="_blank" className="ml-1 text-orange-800 hover:underline">料金・機能比較</Link>
          </span>
        )}
        {!webMeetingOn && <span className="ml-1">Web 会議は現在ご利用いただけません（基盤が未設定です）。</span>}
      </p>

      {canInterview && (
        <div className="mb-6">
          <MeetingCreateForm entries={schedulable} webMeeting={webMeetingOn} />
        </div>
      )}

      <h2 className="mb-2 font-bold">今後の面談</h2>
      <div className="mb-8">{table(upcoming, "予定されている面談はありません")}</div>

      <h2 className="mb-2 font-bold">最近の面談（7日以内）</h2>
      <div className="mb-10">{table(recent, "最近の面談はありません")}</div>

      {/* 一般の Web 会議（商談に紐づかない会議室。2026-11-07 郭指示） */}
      <h2 className="mb-1 text-xl font-bold">一般の Web 会議</h2>
      <p className="mb-4 text-sm text-stone-500">
        案件・人材・商談に紐づけない Web 会議です。社外の相手には共有 URL（ログイン不要。開始予定の1時間前〜3時間後に参加可）を送り、自社の担当者は「参加」からコンソール内で参加します。
        不要になった会議は「削除」で記録ごと消せます（取消済みの会議も削除できます）。
        {webMeetingOn && !unlimited && <span className="ml-1">基本版の会議は開始から{FREE_MEETING_LIMIT_MINUTES}分で自動終了します（終了から{FREE_MEETING_COOLDOWN_MINUTES}分後に担当者の「参加」で再開できます）。</span>}
      </p>
      {canInterview && (
        <div className="mb-6">
          <MeetingRoomCreateForm enabled={webMeetingOn} />
        </div>
      )}
      <h3 className="mb-2 font-bold">今後の会議</h3>
      <div className="mb-8">{roomTable(upcomingRooms, "予定されている会議はありません")}</div>
      <h3 className="mb-2 font-bold">最近の会議（7日以内）</h3>
      {roomTable(recentRooms, "最近の会議はありません")}
    </div>
  );
}
