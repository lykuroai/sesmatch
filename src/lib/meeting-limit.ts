// Web 会議の利用時間制限（2026-11-09 郭指示）: 基本版が主催する会議は1回40分で自動終了し、終了後10分間は再開できない。
// PRO（TRIAL 含む）は無制限。クライアント（カウントダウン表示）とサーバー（参加 API）の両方から参照する純粋な定数・関数。
// Node 固有 API を使わないこと
export const FREE_MEETING_LIMIT_MINUTES = 40;
export const FREE_MEETING_LIMIT_MS = FREE_MEETING_LIMIT_MINUTES * 60 * 1000;
export const FREE_MEETING_COOLDOWN_MINUTES = 10;
export const FREE_MEETING_COOLDOWN_MS = FREE_MEETING_COOLDOWN_MINUTES * 60 * 1000;

export type MeetingSession =
  | { kind: "NEW"; endsAt: Date } // まだ誰も参加していない: 今から新しいセッションを開始する（起点は now）
  | { kind: "ACTIVE"; endsAt: Date } // 開始済みで上限内
  | { kind: "COOLDOWN"; resumeAt: Date } // 上限に達して終了。resumeAt までは誰も参加できない
  | { kind: "ENDED" } // 終了し、待ち時間も過ぎた。担当者なら新しいセッションとして再開できる（ゲストは不可）
  | { kind: "UNLIMITED" }; // PRO: 制限なし

// startedAt: 最初の参加時刻（未参加なら null）。unlimited: 主催側が PRO か
export function meetingSession(startedAt: Date | null | undefined, unlimited: boolean, now: Date = new Date()): MeetingSession {
  if (unlimited) return { kind: "UNLIMITED" };
  if (!startedAt) return { kind: "NEW", endsAt: new Date(now.getTime() + FREE_MEETING_LIMIT_MS) };
  const endsAt = new Date(startedAt.getTime() + FREE_MEETING_LIMIT_MS);
  if (now.getTime() < endsAt.getTime()) return { kind: "ACTIVE", endsAt };
  const resumeAt = new Date(endsAt.getTime() + FREE_MEETING_COOLDOWN_MS);
  if (now.getTime() < resumeAt.getTime()) return { kind: "COOLDOWN", resumeAt };
  return { kind: "ENDED" };
}

const fmtJst = (d: Date) => d.toLocaleTimeString("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" });

// 再開待ち中に担当者が参加しようとしたときのメッセージ
export function cooldownMessage(resumeAt: Date, now: Date = new Date()): string {
  const left = Math.max(1, Math.ceil((resumeAt.getTime() - now.getTime()) / 60_000));
  return `この会議は基本版の上限（${FREE_MEETING_LIMIT_MINUTES}分）に達して終了しました。再開できるのは終了から${FREE_MEETING_COOLDOWN_MINUTES}分後（${fmtJst(resumeAt)} 以降、あと約${left}分）です`;
}

// 制限付きセッションの参加 JWT の有効秒数（終了時刻＋1分の猶予。最低60秒）
export function limitedJwtTtlSec(endsAt: Date, now: Date = new Date()): number {
  return Math.max(60, Math.ceil((endsAt.getTime() - now.getTime()) / 1000) + 60);
}

// ゲスト向け（終了後・再開待ち中のどちらも）
export const MEETING_ENDED_MESSAGE = `この会議は基本版の上限（${FREE_MEETING_LIMIT_MINUTES}分）に達して終了しました。終了から${FREE_MEETING_COOLDOWN_MINUTES}分後に主催企業の担当者が「参加」から再開すると、新しい会議室で続けられます`;
