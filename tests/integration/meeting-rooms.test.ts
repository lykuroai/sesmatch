// 一般の Web 会議（商談に紐づかない会議室。2026-11-07）の統合テスト。専用DB sesmatch_test に対して実行する。Jitsi 基盤は環境変数で模す
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeCompany, setPlan, truncateAll } from "./helpers";
import { cancelMeetingRoom, createMeetingRoom, deleteMeetingRoom, getMeetingRoomGuestUrl, joinMeetingRoom, listMeetingRooms, updateMeetingRoom } from "@/server/services/meeting-rooms";
import { prisma } from "@/server/db";
import { joinMeetingAsGuest, peekGuestMeeting } from "@/server/services/meetings";
import { verifyMeetingJwt } from "@/server/meeting/jitsi";

vi.mock("@/server/mail", () => ({ appBaseUrl: () => "http://test.local", sendMail: async () => {} }));
process.env.JITSI_DOMAIN = "meet.example.test";
process.env.JITSI_APP_ID = "sesmatch";
process.env.JITSI_APP_SECRET = "test-secret";
const cfg = { appId: "sesmatch", appSecret: "test-secret", domain: "meet.example.test" };

beforeEach(async () => {
  await truncateAll();
});

describe("一般の Web 会議", () => {
  it("PRO 企業が作成でき、共有 URL は再表示できる。基本版も作成できる（40分制限付き）", async () => {
    const pro = await setPlan(await makeCompany("PRO株式会社"), "PRO");
    const free = await makeCompany("基本版株式会社");
    const start = new Date(Date.now() + 2 * 3600_000);
    const r = await createMeetingRoom(pro, { title: "定例打合せ", scheduledAt: start.toISOString(), note: "議題: 進捗" });
    if ("error" in r) throw new Error(String(r.error?.code));
    expect(r.guestUrl).toMatch(/^http:\/\/test\.local\/m\/[0-9a-f]{48}$/);
    expect(r.room.guestValidFrom.getTime()).toBe(start.getTime() - 3600_000);
    expect(r.room.guestValidTo.getTime()).toBe(start.getTime() + 3 * 3600_000);
    const again = await getMeetingRoomGuestUrl(pro, r.room.id);
    if ("error" in again) throw new Error("guest-url");
    expect(again.guestUrl).toBe(r.guestUrl); // 暗号化保存により再表示できる

    expect(r.limitMinutes).toBeNull();
    const byFree = await createMeetingRoom(free, { title: "x", scheduledAt: start.toISOString() });
    if ("error" in byFree) throw new Error(String(byFree.error?.code));
    expect(byFree.limitMinutes).toBe(40);
    const bad = await createMeetingRoom(pro, { title: "   ", scheduledAt: start.toISOString() });
    expect("error" in bad && bad.error?.code).toBe("VALIDATION_ERROR");
  });

  it("一覧は自社分のみ。担当者はモデレーターとして参加でき、他社からは 404", async () => {
    const pro = await setPlan(await makeCompany("PRO株式会社"), "PRO");
    const other = await setPlan(await makeCompany("他社株式会社"), "PRO");
    const r = await createMeetingRoom(pro, { title: "打合せ", scheduledAt: new Date(Date.now() + 3600_000).toISOString() });
    if ("error" in r) throw new Error("create");
    expect((await listMeetingRooms(pro)).map((x) => x.id)).toEqual([r.room.id]);
    expect(await listMeetingRooms(other)).toEqual([]);
    const j = await joinMeetingRoom(pro, r.room.id);
    if ("error" in j) throw new Error("join");
    expect(verifyMeetingJwt(cfg, j.token)?.room).toBe(j.room);
    expect(j.room).not.toContain("打合せ"); // 会議室名に題名を含めない
    expect("error" in (await joinMeetingRoom(other, r.room.id)) && (await joinMeetingRoom(other, r.room.id)).error?.code).toBe("NOT_FOUND");
    expect("error" in (await getMeetingRoomGuestUrl(other, r.room.id))).toBe(true);
    expect("error" in (await updateMeetingRoom(other, r.room.id, { title: "乗っ取り" }))).toBe(true);
  });

  it("共有 URL のゲストは開始1時間前〜3時間後だけ参加でき、開始予定の変更で有効期間が移り、取消で無効になる", async () => {
    const pro = await setPlan(await makeCompany("PRO株式会社"), "PRO");
    const start = new Date(Date.now() + 24 * 3600_000);
    const r = await createMeetingRoom(pro, { title: "打合せ", scheduledAt: start.toISOString() });
    if ("error" in r) throw new Error("create");
    const token = r.guestUrl.split("/m/")[1];
    const peek = await peekGuestMeeting(token, new Date());
    expect(peek?.title).toBe("打合せ");
    expect(peek?.open).toBe(false);
    // 開始2時間前は不可、30分前は可、2時間半後も可（3時間後まで）
    expect("error" in (await joinMeetingAsGuest(token, "G", new Date(start.getTime() - 2 * 3600_000)))).toBe(true);
    const ok = await joinMeetingAsGuest(token, "ゲスト A", new Date(start.getTime() - 30 * 60_000));
    if ("error" in ok) throw new Error("guest join");
    // 参加時刻が未来のため nbf 検証はできない。ペイロードを復号して表示名・会議室を確認する
    const payload = JSON.parse(Buffer.from(ok.token.split(".")[1], "base64url").toString()) as { room: string; context: { user: { name: string; moderator: string } } };
    expect(payload.context.user.name).toBe("ゲスト A");
    expect(payload.context.user.moderator).toBe("false");
    expect(payload.room).toBe(ok.room);
    expect("error" in (await joinMeetingAsGuest(token, "G", new Date(start.getTime() + 2.5 * 3600_000)))).toBe(false);
    expect("error" in (await joinMeetingAsGuest(token, "G", new Date(start.getTime() + 3.5 * 3600_000)))).toBe(true);

    // 開始予定を1日後ろへ: 同じ URL のまま有効期間が移る
    const moved = new Date(start.getTime() + 24 * 3600_000);
    const u = await updateMeetingRoom(pro, r.room.id, { scheduledAt: moved.toISOString(), title: "打合せ（変更）" });
    if ("error" in u) throw new Error("update");
    expect(u.room.title).toBe("打合せ（変更）");
    expect("error" in (await joinMeetingAsGuest(token, "G", new Date(start.getTime() - 30 * 60_000)))).toBe(true);
    expect("error" in (await joinMeetingAsGuest(token, "G", new Date(moved.getTime() - 30 * 60_000)))).toBe(false);

    // 取消で共有 URL と参加が無効
    const c = await cancelMeetingRoom(pro, r.room.id);
    expect("ok" in c && c.ok).toBe(true);
    expect(await peekGuestMeeting(token)).toBeNull();
    expect("error" in (await joinMeetingAsGuest(token, "G", new Date(moved.getTime())))).toBe(true);
    expect("error" in (await joinMeetingRoom(pro, r.room.id))).toBe(true);
    expect("error" in (await updateMeetingRoom(pro, r.room.id, { title: "x" }))).toBe(true);
  });

  it("削除は自社分だけ行え、予定中・取消済みのどちらも一覧から消えて共有 URL も使えなくなる（2026-11-09）", async () => {
    const pro = await setPlan(await makeCompany("PRO株式会社"), "PRO");
    const other = await setPlan(await makeCompany("他社株式会社"), "PRO");
    const start = new Date(Date.now() + 2 * 3600_000);
    const a = await createMeetingRoom(pro, { title: "予定中の会議", scheduledAt: start.toISOString() });
    if ("error" in a) throw new Error("create a");
    const b = await createMeetingRoom(pro, { title: "取消済みの会議", scheduledAt: start.toISOString() });
    if ("error" in b) throw new Error("create b");
    const idA = a.room.id;
    const idB = b.room.id;
    const tokenA = a.guestUrl.split("/m/")[1];
    expect("ok" in (await cancelMeetingRoom(pro, idB))).toBe(true);
    expect((await listMeetingRooms(pro)).map((r) => r.status).sort()).toEqual(["CANCELLED", "SCHEDULED"]);

    // 他社からは 404 で消えない
    const denied = await deleteMeetingRoom(other, idA);
    expect("error" in denied && denied.error?.code).toBe("NOT_FOUND");
    expect((await listMeetingRooms(pro)).length).toBe(2);

    // 予定中の会議を削除: 一覧・共有 URL とも無効
    expect("ok" in (await deleteMeetingRoom(pro, idA))).toBe(true);
    expect(await peekGuestMeeting(tokenA)).toBeNull();
    expect("error" in (await joinMeetingAsGuest(tokenA, "G", start))).toBe(true);
    // 取消済みの会議も削除できる
    expect("ok" in (await deleteMeetingRoom(pro, idB))).toBe(true);
    expect(await listMeetingRooms(pro)).toEqual([]);
    expect(await prisma.meetingRoom.count({ where: { tenantCompanyId: pro.companyId } })).toBe(0);
    // 二重削除は 404
    expect("error" in (await deleteMeetingRoom(pro, idB))).toBe(true);
    // 監査には ID だけで題名を残さない
    const logs = await prisma.auditEvent.findMany({ where: { action: "MeetingRoomDeleted" } });
    expect(logs.length).toBe(2);
    expect(JSON.stringify(logs)).not.toContain("予定中の会議");
  });

  it("基本版が主催する会議は1回40分: 最初の参加から数え、終了後10分は誰も入れず、その後の担当者の参加で新しい会議室に再開する（2026-11-09）", async () => {
    const free = await makeCompany("基本版株式会社");
    const start = new Date(Date.now() + 10 * 60_000);
    const r = await createMeetingRoom(free, { title: "打合せ", scheduledAt: start.toISOString() });
    if ("error" in r) throw new Error("create");
    const token = r.guestUrl.split("/m/")[1];
    expect((await peekGuestMeeting(token, start))?.limitMinutes).toBe(40);

    // ゲストが最初に参加してもセッションは始まる
    const g1 = await joinMeetingAsGuest(token, "G", start);
    if ("error" in g1) throw new Error("guest join");
    expect(g1.limitEndsAt?.getTime()).toBe(start.getTime() + 40 * 60_000);
    const j1 = await joinMeetingRoom(free, r.room.id, new Date(start.getTime() + 5 * 60_000));
    if ("error" in j1) throw new Error("join");
    expect(j1.limitEndsAt?.getTime()).toBe(start.getTime() + 40 * 60_000);
    expect(j1.room).toBe(g1.room);

    // 40分後: ゲストは終了メッセージ。担当者も終了から10分は再開できない
    const tCool = new Date(start.getTime() + 40 * 60_000);
    expect("error" in (await joinMeetingAsGuest(token, "G", tCool))).toBe(true);
    const jCool = await joinMeetingRoom(free, r.room.id, tCool);
    expect("error" in jCool && jCool.error?.code).toBe("MEETING_NOT_AVAILABLE");
    expect("error" in jCool && jCool.error?.message).toContain("10分後");
    // 終了から10分後: 担当者は新しい会議室で再開、同じ共有 URL で再入室できる
    const t1 = new Date(start.getTime() + 50 * 60_000);
    const gLate = await joinMeetingAsGuest(token, "G", t1);
    expect("error" in gLate && gLate.error?.code).toBe("MEETING_NOT_AVAILABLE");
    const j2 = await joinMeetingRoom(free, r.room.id, t1);
    if ("error" in j2) throw new Error("rejoin");
    expect(j2.room).not.toBe(j1.room);
    expect(j2.limitEndsAt?.getTime()).toBe(t1.getTime() + 40 * 60_000);
    const g2 = await joinMeetingAsGuest(token, "G", new Date(t1.getTime() + 60_000));
    if ("error" in g2) throw new Error("guest rejoin");
    expect(g2.room).toBe(j2.room);
  });

  it("PRO の会議は無制限。主催企業が基本版に戻ると40分制限で参加できる（作成済みの会議は残る）", async () => {
    const pro = await setPlan(await makeCompany("PRO株式会社"), "PRO");
    const start = new Date(Date.now() + 10 * 60_000);
    const r = await createMeetingRoom(pro, { title: "打合せ", scheduledAt: start.toISOString() });
    if ("error" in r) throw new Error("create");
    const token = r.guestUrl.split("/m/")[1];
    const g = await joinMeetingAsGuest(token, "G", start);
    if ("error" in g) throw new Error("guest");
    expect(g.limitEndsAt).toBeNull();
    const j = await joinMeetingRoom(pro, r.room.id, start);
    if ("error" in j) throw new Error("join");
    expect(j.limitEndsAt).toBeNull();
    const downgraded = await setPlan(pro, "FREE");
    const t = new Date(start.getTime() + 2 * 3600_000); // 開始から2時間: 基本版なら終了扱い → 担当者の参加で再開
    const gLate = await joinMeetingAsGuest(token, "G", t);
    expect("error" in gLate && gLate.error?.code).toBe("MEETING_NOT_AVAILABLE");
    const jd = await joinMeetingRoom(downgraded, r.room.id, t);
    if ("error" in jd) throw new Error("rejoin");
    expect(jd.limitEndsAt?.getTime()).toBe(t.getTime() + 40 * 60_000);
    expect((await listMeetingRooms(downgraded)).length).toBe(1);
  });
});
