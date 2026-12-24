// 新着メール（基本版にも提供。2026-12-24 郭指示）の統合テスト。専用DB sesmatch_test に対して実行する。
// - 既定は全担当者が受信（設定行なし＝ON・条件なし）。開始日前・休日は配信しない。1日1通
// - 新着は「初めて公開を検知した他社の案件・人材」。配信開始前から公開済み・自社・非公開は含めない
// - 本文は Level 1 のみ（氏名・実額単価・年代なし）。基本版は掲載企業名なし、PRO は掲載企業名あり
// - 条件での絞り込み、OFF、メール内リンクでの停止（未認証）
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { makeCompany, setPlan, truncateAll, futureDate, iso } from "./helpers";
import { createProject, publishProject } from "@/server/services/projects";
import { addConsent, createEngineer, publishEngineer } from "@/server/services/engineers";
import {
  getNewArrivalMailSetting,
  registerNewArrivals,
  runNewArrivalDigest,
  stopNewArrivalMailByToken,
  stopToken,
  updateNewArrivalMailSetting,
  verifyStopToken,
} from "@/server/services/new-arrival-mail";
import { app } from "@/server/api/app";

const sent: { to: string; subject: string; body: string }[] = [];
vi.mock("@/server/mail", () => ({
  appBaseUrl: () => "http://test.local",
  sendMail: async (m: { to: string; subject: string; body: string }) => {
    sent.push(m);
  },
}));

const jst = (s: string) => new Date(`${s}+09:00`);
const WED = jst("2027-01-13T08:30:00"); // 配信日（水）
const BEFORE = jst("2027-01-05T10:00:00"); // 開始前から公開済みの検知時刻

beforeEach(async () => {
  await truncateAll();
  sent.length = 0;
  process.env.NEW_ARRIVAL_MAIL_START = "2027-01-12";
});
afterEach(() => {
  delete process.env.NEW_ARRIVAL_MAIL_START;
});

type Co = Awaited<ReturnType<typeof makeCompany>>;
async function publishProjectOf(owner: Co, name: string, skill: string) {
  const r = await createProject(owner, {
    name,
    anonymousSummary: "匿名概要",
    startDate: iso(futureDate(30)),
    contractType: "準委任",
    rateMaxYen: 800_000,
    requiredSkills: [{ name: skill }],
  });
  if ("error" in r) throw new Error(String(r.error));
  await publishProject(owner, r.project.id);
  return r.project.id;
}
async function publishEngineerOf(owner: Co, name: string, skill: string) {
  const e = await createEngineer(owner, {
    name,
    ageBand: 30,
    affiliationType: "EMPLOYEE",
    desiredRateYen: 750_000,
    availableFrom: iso(futureDate(10)),
    skills: [{ category: "LANGUAGE", name: skill, months: 60 }],
  });
  await addConsent(owner, e.id, { method: "メール", documentVersion: "v1", purposes: ["マッチング"] });
  await publishEngineer(owner, e.id);
  return e.id;
}
const mailsTo = (co: Co) => sent.filter((m) => m.to === co.email);

describe("新着メールの配信", () => {
  it("設定していない担当者にも、開始前から公開済み・自社・非公開を除く新着を1日1通だけ送る", async () => {
    const me = await makeCompany("受信基本版株式会社");
    const other = await makeCompany("掲載株式会社");
    await publishProjectOf(other, "以前からの案件", "Java");
    await registerNewArrivals(BEFORE); // 配信開始前に検知済み

    const javaId = await publishProjectOf(other, "新着Java案件", "Java");
    await publishProjectOf(other, "新着PHP案件", "PHP");
    await publishProjectOf(me, "自社の案件", "Java");
    const draft = await createProject(other, {
      name: "非公開の案件",
      anonymousSummary: "x",
      startDate: iso(futureDate(30)),
      contractType: "準委任",
      rateMaxYen: 700_000,
      requiredSkills: [{ name: "Java" }],
    });
    if ("error" in draft) throw new Error("draft");

    const first = await runNewArrivalDigest({ now: WED });
    expect(first.registered).toBe(3);
    const mine = mailsTo(me);
    expect(mine).toHaveLength(1);
    expect(mine[0].subject).toBe("【SES DirectMatch】新着のお知らせ（案件2件）");
    expect(mine[0].body).toContain("新着Java案件");
    expect(mine[0].body).toContain("新着PHP案件");
    expect(mine[0].body).toContain(`http://test.local/projects/${javaId}`);
    expect(mine[0].body).not.toContain("以前からの案件");
    expect(mine[0].body).not.toContain("自社の案件");
    expect(mine[0].body).not.toContain("非公開の案件");
    expect(mine[0].body).not.toContain("掲載株式会社"); // 基本版は取引先以外の企業名を出さない
    // フッター: 配信停止の方法（設定画面・ワンクリック停止）と免責事項
    expect(mine[0].body).toContain("■ 配信停止の方法");
    expect(mine[0].body).toContain("http://test.local/company/alerts");
    expect(mine[0].body).toContain(`http://test.local/alerts/stop?token=${encodeURIComponent(stopToken(me.memberId))}`);
    expect(mine[0].body).toContain("■ 免責事項");
    // 相手企業の担当者には、こちらの公開案件だけが届く
    expect(mailsTo(other)).toHaveLength(1);
    expect(mailsTo(other)[0].body).toContain("自社の案件");
    expect(mailsTo(other)[0].body).not.toContain("新着Java案件");

    // 同じ日の再実行（15分後）では送らない
    await runNewArrivalDigest({ now: jst("2027-01-13T08:45:00") });
    expect(sent).toHaveLength(2);
    // 翌日: 新着がなければ送らない。内容の更新は新着扱いにしない
    await prisma.project.update({ where: { id: javaId }, data: { headcount: 2 } });
    const next = await runNewArrivalDigest({ now: jst("2027-01-14T08:30:00") });
    expect(next.sent).toBe(0);
    expect(sent).toHaveLength(2);
  });

  it("開始日前・未設定・配信時間外・休日は送らず、休日分は翌営業日にまとめて送る", async () => {
    const me = await makeCompany("受信株式会社");
    const other = await makeCompany("掲載株式会社");
    await registerNewArrivals(BEFORE);
    await publishProjectOf(other, "金曜の案件", "Java");

    process.env.NEW_ARRIVAL_MAIL_START = "2027-02-01";
    expect((await runNewArrivalDigest({ now: jst("2027-01-15T08:30:00") })).evaluated).toBe(0); // 開始日前（検知だけ行う）
    delete process.env.NEW_ARRIVAL_MAIL_START;
    expect((await runNewArrivalDigest({ now: jst("2027-01-15T08:45:00") })).evaluated).toBe(0); // 開始日未設定
    process.env.NEW_ARRIVAL_MAIL_START = "2027-01-12";
    expect((await runNewArrivalDigest({ now: jst("2027-01-15T13:00:00") })).evaluated).toBe(0); // 配信時間外
    await publishProjectOf(other, "土曜の案件", "PHP");
    expect((await runNewArrivalDigest({ now: jst("2027-01-16T08:30:00") })).evaluated).toBe(0); // 土曜
    expect(sent).toHaveLength(0);

    const monday = await runNewArrivalDigest({ now: jst("2027-01-18T08:30:00") });
    expect(monday.sent).toBe(1);
    const mine = mailsTo(me);
    expect(mine).toHaveLength(1);
    expect(mine[0].body).toContain("金曜の案件");
    expect(mine[0].body).toContain("土曜の案件");
  });

  it("人材は匿名情報のみ（氏名・実額単価・年代なし）。PRO 企業には掲載企業名を載せる", async () => {
    const free = await makeCompany("基本版株式会社");
    const pro = await setPlan(await makeCompany("PRO株式会社"), "PRO");
    const other = await makeCompany("供給株式会社");
    await registerNewArrivals(BEFORE);
    const engineerId = await publishEngineerOf(other, "秘密 太郎", "Java");

    await runNewArrivalDigest({ now: WED });
    const f = mailsTo(free);
    expect(f).toHaveLength(1);
    expect(f[0].subject).toBe("【SES DirectMatch】新着のお知らせ（人材1件）");
    expect(f[0].body).toContain("70〜80万円");
    expect(f[0].body).toContain(`http://test.local/engineers/${engineerId}`);
    for (const ng of ["秘密 太郎", "秘密", "750000", "750,000", "30代", "供給株式会社"]) expect(f[0].body).not.toContain(ng);
    const p = mailsTo(pro);
    expect(p).toHaveLength(1);
    expect(p[0].body).toContain("供給株式会社");
    expect(p[0].body).not.toContain("秘密 太郎");
    expect(p[0].body).not.toContain("30代");
  });

  it("条件で絞り込める。種別ごとの OFF、全体の OFF は送らず、ON に戻すとその時点以降の新着だけを送る", async () => {
    const me = await makeCompany("条件株式会社");
    const other = await makeCompany("掲載株式会社");
    await registerNewArrivals(BEFORE);
    await updateNewArrivalMailSetting(me, { enabled: true, engineerEnabled: false, projectCriteria: { skills: ["Java"], remote: "all", location: "all" } });
    const view = await getNewArrivalMailSetting(me);
    expect(view.projectCriteria).toEqual({ skills: ["Java"] }); // "all" は保存しない
    expect(view.engineerEnabled).toBe(false);

    await publishProjectOf(other, "新着Java案件", "Java");
    await publishProjectOf(other, "新着PHP案件", "PHP");
    await publishEngineerOf(other, "人材 一郎", "Java");
    await runNewArrivalDigest({ now: WED });
    const mine = mailsTo(me);
    expect(mine).toHaveLength(1);
    expect(mine[0].subject).toBe("【SES DirectMatch】新着のお知らせ（案件1件）");
    expect(mine[0].body).toContain("新着Java案件");
    expect(mine[0].body).toContain("条件: スキル: Java");
    expect(mine[0].body).toContain("http://test.local/projects?skills=Java");
    expect(mine[0].body).not.toContain("新着PHP案件");
    expect(mine[0].body).not.toContain("新着人材");

    // OFF の間の新着は、ON に戻しても送らない
    await updateNewArrivalMailSetting(me, { enabled: false });
    await publishProjectOf(other, "停止中のJava案件", "Java");
    await runNewArrivalDigest({ now: jst("2027-01-14T08:30:00") });
    expect(mailsTo(me)).toHaveLength(1);
    await updateNewArrivalMailSetting(me, { enabled: true });
    await prisma.newArrivalMailSetting.update({ where: { memberId: me.memberId }, data: { lastEvaluatedAt: jst("2027-01-14T15:00:00") } }); // ON に戻した時刻
    await runNewArrivalDigest({ now: jst("2027-01-15T08:30:00") });
    expect(mailsTo(me)).toHaveLength(1);
    await publishProjectOf(other, "再開後のJava案件", "Java");
    await runNewArrivalDigest({ now: jst("2027-01-18T08:30:00") });
    expect(mailsTo(me)).toHaveLength(2);
    expect(mailsTo(me)[1].body).toContain("再開後のJava案件");
    expect(mailsTo(me)[1].body).not.toContain("停止中のJava案件");
  });

  it("停止中の担当者・停止中の企業には送らない", async () => {
    const me = await makeCompany("停止株式会社");
    const suspended = await makeCompany("企業停止株式会社");
    const other = await makeCompany("掲載株式会社");
    await registerNewArrivals(BEFORE);
    await prisma.companyMember.update({ where: { id: me.memberId }, data: { status: "SUSPENDED" } });
    await prisma.company.update({ where: { id: suspended.companyId }, data: { status: "SUSPENDED" } });
    await publishProjectOf(other, "新着案件", "Java");
    await runNewArrivalDigest({ now: WED });
    expect(mailsTo(me)).toHaveLength(0);
    expect(mailsTo(suspended)).toHaveLength(0);
  });
});

describe("受信設定と停止", () => {
  it("メール内リンクの署名を検証し、未認証の API で本人の分だけ停止できる", async () => {
    const me = await makeCompany("リンク停止株式会社");
    const other = await makeCompany("掲載株式会社");
    await registerNewArrivals(BEFORE);
    const token = stopToken(me.memberId);
    expect(verifyStopToken(token)).toBe(me.memberId);
    expect(verifyStopToken(`${other.memberId}.${token.split(".")[1]}`)).toBeNull(); // 他人の ID に付け替えた署名は無効
    expect(verifyStopToken("x")).toBeNull();
    expect("error" in (await stopNewArrivalMailByToken("改ざん.abc"))).toBe(true);

    const peek = await app.request(`/api/v1/alerts/stop?token=${encodeURIComponent(token)}`);
    expect(peek.status).toBe(200);
    const info = (await peek.json()) as { emailHint: string; enabled: boolean };
    expect(info.enabled).toBe(true);
    expect(info.emailHint).not.toBe(me.email); // 宛先は一部だけ表示
    expect((await getNewArrivalMailSetting(me)).enabled).toBe(true); // GET では停止しない

    const bad = await app.request("/api/v1/alerts/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "x.y" }),
    });
    expect(bad.status).toBe(404);
    const res = await app.request("/api/v1/alerts/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    expect(res.status).toBe(200);
    expect((await getNewArrivalMailSetting(me)).enabled).toBe(false);
    expect((await getNewArrivalMailSetting(other)).enabled).toBe(true);

    await publishProjectOf(other, "停止後の案件", "Java");
    await publishProjectOf(me, "こちらの案件", "Java");
    await runNewArrivalDigest({ now: WED });
    expect(mailsTo(me)).toHaveLength(0);
    expect(mailsTo(other)).toHaveLength(1);
  });

  it("受信設定の API は認証が必要", async () => {
    const res = await app.request("/api/v1/company/new-arrival-mail");
    expect(res.status).toBe(401);
  });
});
