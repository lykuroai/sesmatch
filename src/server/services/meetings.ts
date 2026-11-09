// Web 会議（コンソール組込みの自前 Jitsi）のサービス（PRO版仕様書 §4.8）
//
// - 面談に紐づく会議室を両社いずれかの担当者が作成する。2026-11-09 郭指示: 基本版にも提供し、商談の両社とも基本版のときは
//   1回40分で自動終了（src/lib/meeting-limit.ts）。いずれかが PRO なら時間無制限
// - 両社の担当者はコンソール内で参加（参加 JWT）。人材本人はゲスト URL（/m/<token>、ログイン不要、面談前後1時間）
// - 録画・文字起こしはしない。監査には作成・開始・終了・参加者種別のみ記録し、会話内容・氏名は記録しない
// - 面談のキャンセル・日時変更で会議室とゲスト URL を無効化する

import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import type { AuthContext } from "@/server/auth/session";
import { effectivePlan } from "@/server/plan/features";
import { appBaseUrl } from "@/server/mail";
import { GUEST_WINDOW_MS, guestWindow, hashGuestToken, isWithinGuestWindow, jitsiConfig, meetingUrl, newGuestToken, newRoomId, signMeetingJwt } from "@/server/meeting/jitsi";
import { FREE_MEETING_LIMIT_MINUTES, MEETING_ENDED_MESSAGE, cooldownMessage, limitedJwtTtlSec, meetingSession } from "@/lib/meeting-limit";

// 商談の両社いずれかが PRO なら時間無制限
async function interviewUnlimited(entry: { demandCompanyId: string; supplyCompanyId: string }, now = new Date()) {
  const companies = await prisma.company.findMany({ where: { id: { in: [entry.demandCompanyId, entry.supplyCompanyId] } }, select: { plan: true, planExpiresAt: true } });
  return companies.some((c) => effectivePlan(c, now) !== "FREE");
}
import { joinRoomAsGuest, peekRoomGuest } from "./meeting-rooms";

async function loadInterviewForParty(auth: AuthContext, interviewId: string) {
  const iv = await prisma.interview.findUnique({ where: { id: interviewId }, include: { entry: { select: { id: true, demandCompanyId: true, supplyCompanyId: true, status: true } } } });
  if (!iv) return null;
  if (iv.entry.demandCompanyId !== auth.companyId && iv.entry.supplyCompanyId !== auth.companyId) return null; // 当事者外は 404
  return iv;
}

export function meetingAvailable(): boolean {
  return jitsiConfig() != null;
}

// 会議室の作成（再発行）。両社いずれかの担当者（interview.manage）が作成できる
export async function createMeeting(auth: AuthContext, interviewId: string) {
  if (!meetingAvailable()) return { error: { code: "MEETING_NOT_AVAILABLE" as const, message: "Web 会議は現在ご利用いただけません（基盤が未設定です）" } };
  const iv = await loadInterviewForParty(auth, interviewId);
  if (!iv) return { error: { code: "NOT_FOUND" as const } };
  if (iv.status !== "SCHEDULED") return { error: { code: "VERSION_CONFLICT" as const, message: "キャンセル・終了した面談には会議室を作成できません" } };
  const token = newGuestToken();
  const window = guestWindow(iv.scheduledAt);
  const updated = await prisma.interview.update({
    where: { id: iv.id },
    data: {
      meetingProvider: "JITSI",
      meetingRoomId: iv.meetingRoomId ?? newRoomId(),
      guestTokenHash: hashGuestToken(token),
      guestExpiresAt: window.to,
      method: "Web会議（組込み）",
    },
  });
  await audit({ tenantCompanyId: auth.companyId, actorUserId: auth.userAccountId, action: "MeetingCreated", targetType: "Interview", targetId: iv.id, metadata: { reissued: iv.meetingRoomId != null } });
  return { ok: true, interviewId: iv.id, roomId: updated.meetingRoomId, guestUrl: `${appBaseUrl()}/m/${token}`, guestValidFrom: window.from, guestValidTo: window.to };
}

// 会議室の無効化（面談のキャンセル等）
export async function revokeMeeting(auth: AuthContext, interviewId: string) {
  const iv = await loadInterviewForParty(auth, interviewId);
  if (!iv) return { error: { code: "NOT_FOUND" as const } };
  await prisma.interview.update({ where: { id: iv.id }, data: { meetingProvider: "NONE", meetingRoomId: null, guestTokenHash: null, guestExpiresAt: null } });
  await audit({ tenantCompanyId: auth.companyId, actorUserId: auth.userAccountId, action: "MeetingRevoked", targetType: "Interview", targetId: iv.id });
  return { ok: true };
}

// 担当者の参加 JWT（両社の当事者。会議室が無効なら 403）
// 基本版同士の商談は1回40分: 最初の参加でセッション開始（meetingStartedAt）。上限後10分は誰も参加できず、その後に担当者が
// 参加すると新しい会議室で再開する（本人用 URL はそのまま使える）。limitEndsAt は制限付きのときだけ返す
export async function joinMeeting(auth: AuthContext, interviewId: string, now = new Date()) {
  const cfg = jitsiConfig();
  if (!cfg) return { error: { code: "MEETING_NOT_AVAILABLE" as const, message: "Web 会議は現在ご利用いただけません" } };
  const iv = await loadInterviewForParty(auth, interviewId);
  if (!iv) return { error: { code: "NOT_FOUND" as const } };
  if (iv.meetingProvider !== "JITSI" || !iv.meetingRoomId || iv.status !== "SCHEDULED")
    return { error: { code: "MEETING_NOT_AVAILABLE" as const, message: "この面談の Web 会議は無効化されています" } };
  const session = meetingSession(iv.meetingStartedAt, await interviewUnlimited(iv.entry, now), now);
  if (session.kind === "COOLDOWN") return { error: { code: "MEETING_NOT_AVAILABLE" as const, message: cooldownMessage(session.resumeAt, now) } };
  let roomId = iv.meetingRoomId;
  let limitEndsAt: Date | null = null;
  let restarted = false;
  if (session.kind === "ENDED") {
    // 再開: 新しい会議室・新しいセッション（並行再開は会議室名の一致を条件に1回だけ）
    const r = await prisma.interview.updateMany({ where: { id: iv.id, meetingRoomId: iv.meetingRoomId }, data: { meetingRoomId: newRoomId(), meetingStartedAt: now } });
    const latest = await prisma.interview.findUnique({ where: { id: iv.id }, select: { meetingRoomId: true, meetingStartedAt: true } });
    roomId = latest?.meetingRoomId ?? roomId;
    const s2 = meetingSession(latest?.meetingStartedAt ?? now, false, now);
    limitEndsAt = s2.kind === "ACTIVE" || s2.kind === "NEW" ? s2.endsAt : null;
    restarted = r.count > 0;
  } else {
    if (session.kind === "NEW" || session.kind === "UNLIMITED") await prisma.interview.updateMany({ where: { id: iv.id, meetingStartedAt: null }, data: { meetingStartedAt: now } });
    if (session.kind === "NEW" || session.kind === "ACTIVE") limitEndsAt = session.endsAt;
  }
  const token = signMeetingJwt(cfg, { room: roomId, displayName: auth.userName, moderator: true, ttlSec: limitEndsAt ? limitedJwtTtlSec(limitEndsAt, now) : undefined }, now);
  await audit({ tenantCompanyId: auth.companyId, actorUserId: auth.userAccountId, action: "MeetingJoined", targetType: "Interview", targetId: iv.id, metadata: { participant: "member", limited: limitEndsAt != null, restarted } });
  return { ok: true, domain: cfg.domain, room: roomId, token, url: meetingUrl(cfg.domain, roomId, token), limitEndsAt, limitMinutes: limitEndsAt ? FREE_MEETING_LIMIT_MINUTES : null };
}

// 人材本人のゲスト参加（ログイン不要。トークンの hash 照合・有効時間内のみ）
// 同じ URL 形式（/m/<token>）で一般の Web 会議（meeting-rooms.ts）の共有 URL も受け付ける
export async function joinMeetingAsGuest(guestToken: string, displayName: string, now = new Date()) {
  const cfg = jitsiConfig();
  if (!cfg) return { error: { code: "MEETING_NOT_AVAILABLE" as const, message: "Web 会議は現在ご利用いただけません" } };
  const iv = await prisma.interview.findFirst({ where: { guestTokenHash: hashGuestToken(guestToken), meetingProvider: "JITSI" }, include: { entry: { select: { demandCompanyId: true, supplyCompanyId: true } } } });
  if (!iv) return joinRoomAsGuest(guestToken, displayName, now);
  if (!iv.meetingRoomId || iv.status !== "SCHEDULED") return { error: { code: "NOT_FOUND" as const } };
  if (!isWithinGuestWindow(iv.scheduledAt, now))
    return { error: { code: "MEETING_NOT_AVAILABLE" as const, message: "この参加 URL は面談予定の前後1時間のみ有効です" } };
  // 基本版同士の商談は40分。上限後の再開は担当者のみ（ゲストは待つ）
  const session = meetingSession(iv.meetingStartedAt, await interviewUnlimited(iv.entry, now), now);
  if (session.kind === "ENDED" || session.kind === "COOLDOWN") return { error: { code: "MEETING_NOT_AVAILABLE" as const, message: MEETING_ENDED_MESSAGE } };
  if (session.kind === "NEW" || session.kind === "UNLIMITED") await prisma.interview.updateMany({ where: { id: iv.id, meetingStartedAt: null }, data: { meetingStartedAt: now } });
  const limitEndsAt = session.kind === "NEW" || session.kind === "ACTIVE" ? session.endsAt : null;
  const name = displayName.trim().slice(0, 30) || "ゲスト";
  const token = signMeetingJwt(cfg, { room: iv.meetingRoomId, displayName: name, moderator: false, ttlSec: limitEndsAt ? limitedJwtTtlSec(limitEndsAt, now) : undefined }, now);
  await audit({ tenantCompanyId: iv.entry.demandCompanyId, action: "MeetingJoined", targetType: "Interview", targetId: iv.id, metadata: { participant: "guest", limited: limitEndsAt != null } });
  return { ok: true, domain: cfg.domain, room: iv.meetingRoomId, token, limitEndsAt, limitMinutes: limitEndsAt ? FREE_MEETING_LIMIT_MINUTES : null };
}

// ゲスト URL の有効性（参加ページの表示用。表示名入力前）
export async function peekGuestMeeting(guestToken: string, now = new Date()) {
  const iv = await prisma.interview.findFirst({ where: { guestTokenHash: hashGuestToken(guestToken), meetingProvider: "JITSI" }, include: { entry: { select: { demandCompanyId: true, supplyCompanyId: true } } } });
  if (!iv) return peekRoomGuest(guestToken, now);
  if (iv.status !== "SCHEDULED") return null;
  const w = guestWindow(iv.scheduledAt);
  const limitMinutes = (await interviewUnlimited(iv.entry, now)) ? null : FREE_MEETING_LIMIT_MINUTES;
  return { scheduledAt: iv.scheduledAt, validFrom: w.from, validTo: w.to, open: isWithinGuestWindow(iv.scheduledAt, now), available: meetingAvailable(), title: null, kind: "INTERVIEW" as const, limitMinutes };
}

// 面談のキャンセル・日時変更に連動した無効化（entries 側から呼ぶ）
export async function invalidateMeetingForInterview(interviewId: string) {
  await prisma.interview.updateMany({ where: { id: interviewId, meetingProvider: "JITSI" }, data: { meetingProvider: "NONE", meetingRoomId: null, guestTokenHash: null, guestExpiresAt: null } });
}

// 「Web 会議」画面（左メニュー。2026-11-05 郭指示）: 自社が当事者の面談を一覧にする。
// 今後の面談（予定時刻の1時間前まで遡る）と、直近7日の面談。相手の名前・企業名は Level 2 開示済みの範囲のみ
export async function listCompanyInterviews(auth: AuthContext, now = new Date()) {
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const rows = await prisma.interview.findMany({
    where: {
      scheduledAt: { gte: since },
      entry: { OR: [{ demandCompanyId: auth.companyId }, { supplyCompanyId: auth.companyId }] },
    },
    include: {
      entry: {
        select: {
          id: true,
          demandCompanyId: true,
          supplyCompanyId: true,
          project: { select: { code: true, name: true } },
          engineer: { select: { code: true } },
          disclosure: { select: { payload: true } },
        },
      },
    },
    orderBy: { scheduledAt: "asc" },
  });
  const upcomingFrom = now.getTime() - GUEST_WINDOW_MS;
  return rows.map((iv) => {
    const side = iv.entry.demandCompanyId === auth.companyId ? ("DEMAND" as const) : ("SUPPLY" as const);
    const payload = (iv.entry.disclosure?.payload ?? null) as { engineerName?: string; demandCompanyName?: string; supplyCompanyName?: string } | null;
    return {
      id: iv.id,
      entryId: iv.entry.id,
      scheduledAt: iv.scheduledAt,
      method: iv.method,
      note: iv.note,
      status: iv.status,
      hasMeeting: iv.meetingProvider === "JITSI" && iv.meetingRoomId != null,
      guestExpiresAt: iv.meetingProvider === "JITSI" && iv.meetingRoomId != null ? iv.guestExpiresAt : null,
      upcoming: iv.status === "SCHEDULED" && iv.scheduledAt.getTime() >= upcomingFrom,
      side,
      projectCode: iv.entry.project.code,
      projectName: iv.entry.project.name,
      engineerCode: iv.entry.engineer.code,
      engineerName: payload?.engineerName ?? null,
      counterpartCompanyName: (side === "DEMAND" ? payload?.supplyCompanyName : payload?.demandCompanyName) ?? null,
    };
  });
}

// 「Web 会議」画面から面談を登録できる商談（2026-11-07 郭指示: 画面上で作成・編集できるように）。
// 面談を設定できるのは双方承認後（商談中／面談調整中）の商談のみ（§20.2）。双方承認後なので人材氏名・相手企業名は Level 2 開示済み
export async function listSchedulableEntries(auth: AuthContext) {
  const entries = await prisma.entry.findMany({
    where: {
      status: { in: ["MUTUALLY_APPROVED", "INTERVIEW"] }, // canScheduleInterview（entries/logic.ts）と同じ条件
      OR: [{ demandCompanyId: auth.companyId }, { supplyCompanyId: auth.companyId }],
    },
    select: {
      id: true,
      status: true,
      demandCompanyId: true,
      supplyCompanyId: true,
      project: { select: { code: true, name: true } },
      engineer: { select: { code: true } },
      disclosure: { select: { payload: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
  return entries.map((e) => {
    const side = e.demandCompanyId === auth.companyId ? ("DEMAND" as const) : ("SUPPLY" as const);
    const payload = (e.disclosure?.payload ?? null) as { engineerName?: string; demandCompanyName?: string; supplyCompanyName?: string } | null;
    return {
      id: e.id,
      status: e.status,
      side,
      projectCode: e.project.code,
      projectName: e.project.name,
      engineerCode: e.engineer.code,
      engineerName: payload?.engineerName ?? null,
      counterpartCompanyName: (side === "DEMAND" ? payload?.supplyCompanyName : payload?.demandCompanyName) ?? null,
    };
  });
}
