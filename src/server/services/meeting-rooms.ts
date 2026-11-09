// 一般の Web 会議（商談に紐づかない会議室。2026-11-07 郭指示）
//
// - 担当者（interview.manage）が題名・開始予定・メモで会議室を作る。案件・人材・商談とは紐づけない
//   2026-11-09 郭指示: 基本版にも提供し、基本版が主催する会議は1回40分で自動終了（src/lib/meeting-limit.ts）。PRO は無制限
// - 自社の担当者はコンソール内で参加（参加 JWT、モデレーター）。社外の相手には共有 URL（/m/<token>、ログイン不要、
//   開始予定の1時間前〜3時間後のみ有効）を送る。共有 URL は暗号化保存して再表示できる（照合は hash）
// - 録画・文字起こしはしない。監査には作成・変更・取消・参加（参加者種別）のみ記録し、題名・会話内容は記録しない
// - 企業が PRO でなくなった場合は基本版の制限（40分）で参加できる

import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import type { AuthContext } from "@/server/auth/session";
import { effectivePlan, hasFeature } from "@/server/plan/features";
import { appBaseUrl } from "@/server/mail";
import { decryptString, encryptString } from "@/server/crypto";
import { ROOM_GUEST_AFTER_MS, hashGuestToken, jitsiConfig, meetingUrl, newGuestToken, newRoomId, roomGuestWindow, signMeetingJwt } from "@/server/meeting/jitsi";
import { FREE_MEETING_LIMIT_MINUTES, MEETING_ENDED_MESSAGE, cooldownMessage, limitedJwtTtlSec, meetingSession } from "@/lib/meeting-limit";

const MAX_TITLE = 100;
const MAX_NOTE = 500;

function serialize(r: { id: string; title: string; scheduledAt: Date; note: string | null; status: "SCHEDULED" | "CANCELLED"; guestExpiresAt: Date; startedAt?: Date | null; createdAt: Date }, now = new Date()) {
  const w = roomGuestWindow(r.scheduledAt);
  return {
    id: r.id,
    title: r.title,
    scheduledAt: r.scheduledAt,
    note: r.note,
    status: r.status,
    guestValidFrom: w.from,
    guestValidTo: w.to,
    upcoming: r.status === "SCHEDULED" && r.scheduledAt.getTime() + ROOM_GUEST_AFTER_MS >= now.getTime(),
    startedAt: r.startedAt ?? null,
    createdAt: r.createdAt,
  };
}

type ParsedInput =
  | { error: { code: "VALIDATION_ERROR"; message: string } }
  | { error?: undefined; title: string | undefined; scheduledAt: Date | undefined; note: string | null | undefined };

function parseInput(input: { title?: string; scheduledAt?: string; note?: string | null }): ParsedInput {
  const title = input.title?.trim();
  if (input.title !== undefined && (!title || title.length > MAX_TITLE)) return { error: { code: "VALIDATION_ERROR", message: `題名は1〜${MAX_TITLE}文字で入力してください` } };
  const scheduledAt = input.scheduledAt !== undefined ? new Date(input.scheduledAt) : undefined;
  if (scheduledAt && Number.isNaN(scheduledAt.getTime())) return { error: { code: "VALIDATION_ERROR", message: "開始予定の日時が不正です" } };
  const note = input.note === undefined ? undefined : (input.note?.trim() || null);
  if (note && note.length > MAX_NOTE) return { error: { code: "VALIDATION_ERROR", message: `メモは${MAX_NOTE}文字以内で入力してください` } };
  return { title, scheduledAt, note };
}

async function loadOwn(auth: AuthContext, id: string) {
  const r = await prisma.meetingRoom.findUnique({ where: { id } });
  if (!r || r.tenantCompanyId !== auth.companyId) return null; // 他社は 404（§29）
  return r;
}

// 作成（基盤あり）。共有 URL を返す。基本版も作成できる（40分制限）
export async function createMeetingRoom(auth: AuthContext, input: { title: string; scheduledAt: string; note?: string | null }) {
  if (!jitsiConfig()) return { error: { code: "MEETING_NOT_AVAILABLE" as const, message: "Web 会議は現在ご利用いただけません（基盤が未設定です）" } };
  const p = parseInput(input);
  if (p.error) return { error: p.error };
  if (!p.title || !p.scheduledAt) return { error: { code: "VALIDATION_ERROR" as const, message: "題名と開始予定は必須です" } };
  const token = newGuestToken();
  const room = await prisma.meetingRoom.create({
    data: {
      tenantCompanyId: auth.companyId,
      title: p.title,
      scheduledAt: p.scheduledAt,
      note: p.note ?? null,
      roomId: newRoomId(),
      guestTokenHash: hashGuestToken(token),
      guestTokenEncrypted: encryptString(token),
      guestExpiresAt: roomGuestWindow(p.scheduledAt).to,
      createdByMemberId: auth.memberId,
    },
  });
  await audit({ tenantCompanyId: auth.companyId, actorUserId: auth.userAccountId, action: "MeetingRoomCreated", targetType: "MeetingRoom", targetId: room.id });
  return { room: serialize(room), guestUrl: guestUrlOf(token), limitMinutes: hasFeature(auth, "web_meeting") ? null : FREE_MEETING_LIMIT_MINUTES };
}

const guestUrlOf = (token: string) => `${appBaseUrl()}/m/${token}`;

// 一覧（今後＋直近7日）。自社分のみ
export async function listMeetingRooms(auth: AuthContext, now = new Date()) {
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const rows = await prisma.meetingRoom.findMany({ where: { tenantCompanyId: auth.companyId, scheduledAt: { gte: since } }, orderBy: { scheduledAt: "asc" } });
  return rows.map((r) => serialize(r, now));
}

export async function getMeetingRoom(auth: AuthContext, id: string) {
  const r = await loadOwn(auth, id);
  return r ? serialize(r) : null;
}

// 変更（題名・開始予定・メモ）。予定中のみ。会議室と共有 URL は維持し、有効期間を新しい開始予定に合わせる
export async function updateMeetingRoom(auth: AuthContext, id: string, input: { title?: string; scheduledAt?: string; note?: string | null }) {
  const r = await loadOwn(auth, id);
  if (!r) return { error: { code: "NOT_FOUND" as const } };
  if (r.status !== "SCHEDULED") return { error: { code: "VERSION_CONFLICT" as const, message: "取り消した会議は変更できません" } };
  const p = parseInput(input);
  if (p.error) return { error: p.error };
  const scheduledAt = p.scheduledAt ?? r.scheduledAt;
  const room = await prisma.meetingRoom.update({
    where: { id: r.id },
    data: { title: p.title ?? r.title, scheduledAt, note: p.note === undefined ? r.note : p.note, guestExpiresAt: roomGuestWindow(scheduledAt).to },
  });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "MeetingRoomUpdated",
    targetType: "MeetingRoom",
    targetId: r.id,
    metadata: { scheduledAt: scheduledAt.toISOString(), previousScheduledAt: r.scheduledAt.toISOString() },
  });
  return { room: serialize(room) };
}

// 取消（共有 URL も無効になる）
export async function cancelMeetingRoom(auth: AuthContext, id: string) {
  const r = await loadOwn(auth, id);
  if (!r) return { error: { code: "NOT_FOUND" as const } };
  if (r.status !== "SCHEDULED") return { error: { code: "VERSION_CONFLICT" as const, message: "既に取り消されています" } };
  await prisma.meetingRoom.update({ where: { id: r.id }, data: { status: "CANCELLED" } });
  await audit({ tenantCompanyId: auth.companyId, actorUserId: auth.userAccountId, action: "MeetingRoomCancelled", targetType: "MeetingRoom", targetId: r.id });
  return { ok: true as const };
}

// 削除（2026-11-09 郭指示: Web 会議画面のレコードを消せるように）。予定中・取消済みのどちらも物理削除し、共有 URL も使えなくなる。
// 監査には件名を残さない（ID のみ）
export async function deleteMeetingRoom(auth: AuthContext, id: string) {
  const r = await loadOwn(auth, id);
  if (!r) return { error: { code: "NOT_FOUND" as const } };
  await prisma.meetingRoom.delete({ where: { id: r.id } });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "MeetingRoomDeleted",
    targetType: "MeetingRoom",
    targetId: r.id,
    metadata: { status: r.status, scheduledAt: r.scheduledAt.toISOString() },
  });
  return { ok: true as const };
}

// 共有 URL の再表示（interview.manage）。予定中のみ
export async function getMeetingRoomGuestUrl(auth: AuthContext, id: string) {
  const r = await loadOwn(auth, id);
  if (!r) return { error: { code: "NOT_FOUND" as const } };
  if (r.status !== "SCHEDULED") return { error: { code: "VERSION_CONFLICT" as const, message: "取り消した会議の URL は表示できません" } };
  const w = roomGuestWindow(r.scheduledAt);
  return { guestUrl: guestUrlOf(decryptString(r.guestTokenEncrypted)), guestValidFrom: w.from, guestValidTo: w.to };
}

// 担当者の参加 JWT（自社の担当者）。基本版は1回40分: 最初の参加でセッション開始（startedAt）、上限後10分は参加不可、その後の参加は新しい会議室で再開
// （共有 URL はそのまま使える）。limitEndsAt は制限付きのときだけ返す
export async function joinMeetingRoom(auth: AuthContext, id: string, now = new Date()) {
  const cfg = jitsiConfig();
  if (!cfg) return { error: { code: "MEETING_NOT_AVAILABLE" as const, message: "Web 会議は現在ご利用いただけません" } };
  const r = await loadOwn(auth, id);
  if (!r) return { error: { code: "NOT_FOUND" as const } };
  if (r.status !== "SCHEDULED") return { error: { code: "MEETING_NOT_AVAILABLE" as const, message: "この会議は取り消されています" } };
  const session = meetingSession(r.startedAt, hasFeature(auth, "web_meeting", now), now);
  if (session.kind === "COOLDOWN") return { error: { code: "MEETING_NOT_AVAILABLE" as const, message: cooldownMessage(session.resumeAt, now) } };
  let roomId = r.roomId;
  let limitEndsAt: Date | null = null;
  let restarted = false;
  if (session.kind === "ENDED") {
    const u = await prisma.meetingRoom.updateMany({ where: { id: r.id, roomId: r.roomId }, data: { roomId: newRoomId(), startedAt: now } });
    const latest = await prisma.meetingRoom.findUnique({ where: { id: r.id }, select: { roomId: true, startedAt: true } });
    roomId = latest?.roomId ?? roomId;
    const s2 = meetingSession(latest?.startedAt ?? now, false, now);
    limitEndsAt = s2.kind === "ACTIVE" || s2.kind === "NEW" ? s2.endsAt : null;
    restarted = u.count > 0;
  } else {
    if (session.kind === "NEW" || session.kind === "UNLIMITED") await prisma.meetingRoom.updateMany({ where: { id: r.id, startedAt: null }, data: { startedAt: now } });
    if (session.kind === "NEW" || session.kind === "ACTIVE") limitEndsAt = session.endsAt;
  }
  const token = signMeetingJwt(cfg, { room: roomId, displayName: auth.userName, moderator: true, ttlSec: limitEndsAt ? limitedJwtTtlSec(limitEndsAt, now) : undefined }, now);
  await audit({ tenantCompanyId: auth.companyId, actorUserId: auth.userAccountId, action: "MeetingRoomJoined", targetType: "MeetingRoom", targetId: r.id, metadata: { participant: "member", limited: limitEndsAt != null, restarted } });
  return { ok: true as const, domain: cfg.domain, room: roomId, token, url: meetingUrl(cfg.domain, roomId, token), title: r.title, limitEndsAt, limitMinutes: limitEndsAt ? FREE_MEETING_LIMIT_MINUTES : null };
}

// ゲスト（社外の相手）の照会・参加。meetings.ts の peekGuestMeeting / joinMeetingAsGuest から呼ぶ
export async function peekRoomGuest(guestToken: string, now = new Date()) {
  const r = await prisma.meetingRoom.findUnique({ where: { guestTokenHash: hashGuestToken(guestToken) } });
  if (!r || r.status !== "SCHEDULED") return null;
  const w = roomGuestWindow(r.scheduledAt);
  const company = await prisma.company.findUnique({ where: { id: r.tenantCompanyId }, select: { plan: true, planExpiresAt: true } });
  const limitMinutes = company && effectivePlan(company, now) !== "FREE" ? null : FREE_MEETING_LIMIT_MINUTES;
  return { scheduledAt: r.scheduledAt, validFrom: w.from, validTo: w.to, open: now >= w.from && now <= w.to, available: jitsiConfig() != null, title: r.title, kind: "ROOM" as const, limitMinutes };
}

export async function joinRoomAsGuest(guestToken: string, displayName: string, now = new Date()) {
  const cfg = jitsiConfig();
  if (!cfg) return { error: { code: "MEETING_NOT_AVAILABLE" as const, message: "Web 会議は現在ご利用いただけません" } };
  const r = await prisma.meetingRoom.findUnique({ where: { guestTokenHash: hashGuestToken(guestToken) } });
  if (!r || r.status !== "SCHEDULED") return { error: { code: "NOT_FOUND" as const } };
  const w = roomGuestWindow(r.scheduledAt);
  if (now < w.from || now > w.to) return { error: { code: "MEETING_NOT_AVAILABLE" as const, message: "この参加 URL は開始予定の1時間前から3時間後まで有効です" } };
  // 主催企業が基本版なら40分制限。上限後の再開は主催側の担当者のみ（ゲストは待つ）
  const company = await prisma.company.findUnique({ where: { id: r.tenantCompanyId }, select: { plan: true, planExpiresAt: true } });
  const session = meetingSession(r.startedAt, company != null && effectivePlan(company, now) !== "FREE", now);
  if (session.kind === "ENDED" || session.kind === "COOLDOWN") return { error: { code: "MEETING_NOT_AVAILABLE" as const, message: MEETING_ENDED_MESSAGE } };
  if (session.kind === "NEW" || session.kind === "UNLIMITED") await prisma.meetingRoom.updateMany({ where: { id: r.id, startedAt: null }, data: { startedAt: now } });
  const limitEndsAt = session.kind === "NEW" || session.kind === "ACTIVE" ? session.endsAt : null;
  const name = displayName.trim().slice(0, 30) || "ゲスト";
  const token = signMeetingJwt(cfg, { room: r.roomId, displayName: name, moderator: false, ttlSec: limitEndsAt ? limitedJwtTtlSec(limitEndsAt, now) : undefined }, now);
  await audit({ tenantCompanyId: r.tenantCompanyId, action: "MeetingRoomJoined", targetType: "MeetingRoom", targetId: r.id, metadata: { participant: "guest", limited: limitEndsAt != null } });
  return { ok: true as const, domain: cfg.domain, room: r.roomId, token, limitEndsAt, limitMinutes: limitEndsAt ? FREE_MEETING_LIMIT_MINUTES : null };
}
