// 営業担当（2026-11-10 郭指示）: 人材・案件の salesMemberId が商談申込み・メッセージの受信通知の第一宛先になる
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addMemberWithRoles, makeCompany, truncateAll, futureDate, iso } from "./helpers";
import { createProject, getProject, publishProject, updateProject } from "@/server/services/projects";
import { addConsent, createEngineer, getEngineer, publishEngineer, updateEngineer } from "@/server/services/engineers";
import { createEntry, sendMessage } from "@/server/services/entries";

const sent: { to: string; subject: string; body: string }[] = [];
vi.mock("@/server/mail", () => ({
  appBaseUrl: () => "http://test.local",
  sendMail: async (m: { to: string; subject: string; body: string }) => {
    sent.push(m);
  },
}));

beforeEach(async () => {
  await truncateAll();
  sent.length = 0;
});

async function project(owner: Awaited<ReturnType<typeof makeCompany>>, salesMemberId?: string | null) {
  const r = await createProject(owner, {
    name: "営業担当テスト案件",
    anonymousSummary: "x",
    startDate: iso(futureDate(30)),
    contractType: "準委任",
    rateMaxYen: 700_000,
    requiredSkills: [{ name: "Java" }],
    ...(salesMemberId !== undefined ? { salesMemberId } : {}),
  });
  if ("error" in r) throw new Error(String(r.error));
  await publishProject(owner, r.project.id);
  return r.project;
}

async function engineer(owner: Awaited<ReturnType<typeof makeCompany>>, salesMemberId?: string | null) {
  const e = await createEngineer(owner, {
    name: "秘密",
    ageBand: 30,
    affiliationType: "EMPLOYEE",
    desiredRateYen: 600_000,
    skills: [{ category: "LANGUAGE", name: "Java", months: 36 }],
    ...(salesMemberId !== undefined ? { salesMemberId } : {}),
  });
  await addConsent(owner, e.id, { method: "メール", documentVersion: "v1", purposes: ["マッチング"] });
  await publishEngineer(owner, e.id);
  return e;
}

describe("営業担当と受信通知の宛先", () => {
  it("案件への提案: 案件の営業担当だけに届く（登録者ではない）。未設定なら登録者", async () => {
    const demandOwner = await makeCompany("需要株式会社");
    const demandSales = await addMemberWithRoles(demandOwner, ["SALES"]);
    const supply = await makeCompany("供給株式会社");
    const p = await project(demandOwner, demandSales.memberId);
    expect((await getProject(demandOwner, p.id))?.salesMemberId).toBe(demandSales.memberId);

    const e = await engineer(supply);
    const r = await createEntry(supply, { type: "PROPOSAL", projectId: p.id, engineerId: e.id });
    expect(r.error).toBeUndefined();
    const mails = sent.filter((m) => m.subject.includes("案件への商談の申込み"));
    expect(mails.map((m) => m.to)).toEqual([demandSales.email]);
    expect(mails[0].body).toContain("■ 提案された人材の情報");

    // 未設定（null）の案件は登録者へ
    sent.length = 0;
    const p2 = await project(demandOwner, null);
    const e2 = await engineer(supply);
    await createEntry(supply, { type: "PROPOSAL", projectId: p2.id, engineerId: e2.id });
    expect(sent.filter((m) => m.subject.includes("案件への商談の申込み")).map((m) => m.to)).toEqual([demandOwner.email]);
  });

  it("人材へのスカウト: 人材の営業担当に届き、既定（未指定）は登録者。更新で営業担当を変えられ、未指定の更新では維持される", async () => {
    const supplyOwner = await makeCompany("供給株式会社");
    const supplySales = await addMemberWithRoles(supplyOwner, ["SALES"]);
    const demand = await makeCompany("需要株式会社");
    const p = await project(demand);

    // 既定は登録者（supplyOwner）
    const e = await engineer(supplyOwner);
    expect((await getEngineer(supplyOwner, e.id))?.salesMemberId).toBe(supplyOwner.memberId);
    // 営業担当を変更（salesMemberId 以外の項目は同じ）
    const upd = await updateEngineer(supplyOwner, e.id, {
      ageBand: 30, affiliationType: "EMPLOYEE", desiredRateYen: 600_000,
      skills: [{ category: "LANGUAGE", name: "Java", months: 36 }], salesMemberId: supplySales.memberId,
    });
    expect("error" in upd && upd.error).toBeFalsy();
    // 未指定の更新では維持
    await updateEngineer(supplyOwner, e.id, { ageBand: 30, affiliationType: "EMPLOYEE", desiredRateYen: 600_000, skills: [] });
    expect((await getEngineer(supplyOwner, e.id))?.salesMemberId).toBe(supplySales.memberId);

    const r = await createEntry(demand, { type: "SCOUT", projectId: p.id, engineerId: e.id, note: "ご検討ください" });
    expect(r.error).toBeUndefined();
    const mails = sent.filter((m) => m.subject.includes("人材への商談の申込み"));
    expect(mails.map((m) => m.to)).toEqual([supplySales.email]);
    expect(mails[0].body).toContain("■ 対象案件の情報");
    expect(mails[0].body).toContain("ご検討ください");

    // メッセージ受信通知も営業担当を含む
    sent.length = 0;
    const m = await sendMessage(demand, r.entry!.id, "こんにちは");
    expect("error" in m && m.error).toBeFalsy();
    const msgMails = sent.filter((m) => m.subject.includes("メッセージ"));
    expect(msgMails.map((m) => m.to)).toContain(supplySales.email);
  });

  it("他社の担当者や退職者は営業担当に指定できない", async () => {
    const a = await makeCompany("A株式会社");
    const b = await makeCompany("B株式会社");
    const r = await createProject(a, {
      name: "x", anonymousSummary: "x", startDate: iso(futureDate(30)), contractType: "準委任", rateMaxYen: 500_000,
      salesMemberId: b.memberId,
    });
    expect("error" in r && r.error).toContain("営業担当");
    const p = await project(a);
    const u = await updateProject(a, p.id, {
      name: "x", anonymousSummary: "x", startDate: iso(futureDate(30)), contractType: "準委任", rateMaxYen: 500_000,
      salesMemberId: "no-such-member",
    });
    expect("error" in u && u.error).toContain("営業担当");
  });
});
