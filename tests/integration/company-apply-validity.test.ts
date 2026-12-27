// 企業申込の入力内容チェック（テスト入力・いたずら入力の防止、法人番号の必須化と国税庁登録情報との照合。2026-12-26 郭指示）
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// LLM はスキップさせる（未設定なら妥当性判定・重複判定とも行わない）
delete process.env.LLM_BASE_URL;
delete process.env.ANTHROPIC_API_KEY;

import { prisma } from "@/server/db";
import { applyCompany, approveCompany } from "@/server/services/companies";
import { truncateAll } from "./helpers";

const VALID_NUMBER = "7000012050002";
let seq = 0;

async function token(): Promise<string> {
  seq++;
  const t = `tok-${seq}-${Date.now()}`;
  await prisma.emailVerification.create({
    data: { email: `apply${seq}@test.example`, token: t, expiresAt: new Date(Date.now() + 3_600_000) },
  });
  return t;
}

const base = {
  companyName: "株式会社ライクロ",
  companyType: "CORPORATION" as const,
  corporateNumber: VALID_NUMBER,
  address: "東京都江東区塩浜2-1-1",
  ownerName: "郭 太郎",
  password: "password123",
  agreedToTerms: true,
};

// 国税庁 Web-API の応答を差し替える
function stubRegistry(corp: { name: string; pref: string } | null, status = 200) {
  const body = corp
    ? `<corporation><corporateNumber>${VALID_NUMBER}</corporateNumber><name>${corp.name}</name><prefectureName>${corp.pref}</prefectureName><cityName>江東区</cityName><streetNumber>塩浜２丁目１－１</streetNumber><closeDate></closeDate></corporation>`
    : "";
  const fetchMock = vi.fn(async (_url: string) => new Response(`<?xml version="1.0"?><corporations><count>${corp ? 1 : 0}</count>${body}</corporations>`, { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(async () => {
  await truncateAll();
  delete process.env.HOUJIN_BANGOU_APP_ID;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("applyCompany の入力内容チェック", () => {
  it("正しい入力は従来どおり即時開通する（照合 ID 未設定時は照会しない）", async () => {
    const fetchMock = stubRegistry(null);
    const r = await applyCompany({ ...base, emailVerificationToken: await token() });
    expect("companyId" in r && r.pendingReview).toBe(false);
    const co = await prisma.company.findFirstOrThrow();
    expect(co.status).toBe("ACTIVE");
    expect(co.approvedAt).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("法人は法人番号が必須。個人事業者は不要", async () => {
    const r = await applyCompany({ ...base, corporateNumber: undefined, emailVerificationToken: await token() });
    expect("error" in r && r.error?.message).toContain("法人番号");
    // 個人事業者は法人番号の代わりに携帯電話番号の SMS 認証が必須（2026-12-27）。ここでは認証済みの状態を用意する
    const soleToken = await token();
    const now = new Date();
    await prisma.phoneVerification.create({
      data: { email: `apply${seq}@test.example`, phone: "09012345678", codeHash: "x", lastSentAt: now, expiresAt: now, verifiedAt: now },
    });
    const sole = await applyCompany({
      ...base,
      companyType: "SOLE_PROPRIETOR",
      companyName: "山田システム開発",
      corporateNumber: undefined,
      mobilePhone: "090-1234-5678",
      emailVerificationToken: soleToken,
    });
    expect("companyId" in sole).toBe(true);
  });

  it("テスト・いたずら入力は受け付けない（企業を作らず、登録用URLは残す）", async () => {
    const cases = [
      { companyName: "株式会社テスト" },
      { companyName: "あああ" },
      { corporateNumber: "1234567890123" },
      { address: "東京都あああ" },
      { ownerName: "テスト" },
    ];
    for (const c of cases) {
      const r = await applyCompany({ ...base, ...c, emailVerificationToken: await token() });
      expect("error" in r && r.error?.code, JSON.stringify(c)).toBe("VALIDATION_ERROR");
    }
    expect(await prisma.company.count()).toBe(0);
    expect(await prisma.emailVerification.count()).toBe(cases.length);
    // 監査に入力値を残さない
    const ev = await prisma.auditEvent.findMany({ where: { action: "CompanyApplicationRejectedByCheck" } });
    expect(ev.length).toBe(cases.length);
    expect(JSON.stringify(ev.map((e) => e.metadata))).not.toContain("テスト");
  });

  it("疑わしい入力は運営の確認待ち（APPLIED）で作成し、承認で開通する", async () => {
    const r = await applyCompany({
      ...base,
      companyName: "株式会社日本テスト技研",
      emailVerificationToken: await token(),
    });
    expect("companyId" in r && r.pendingReview).toBe(true);
    const co = await prisma.company.findFirstOrThrow();
    expect(co.status).toBe("APPLIED");
    expect(co.approvedAt).toBeNull();
    const ev = await prisma.auditEvent.findFirstOrThrow({ where: { action: "CompanyApplied" } });
    expect(ev.metadata).toMatchObject({ autoApproved: false });
    const ok = await approveCompany(co.id);
    expect("error" in ok).toBe(false);
    expect((await prisma.company.findUniqueOrThrow({ where: { id: co.id } })).status).toBe("ACTIVE");
  });
});

describe("applyCompany の法人番号照合（国税庁 Web-API）", () => {
  beforeEach(() => {
    process.env.HOUJIN_BANGOU_APP_ID = "test-app-id";
  });

  it("登録情報と一致すれば即時開通する", async () => {
    const fetchMock = stubRegistry({ name: "株式会社ライクロ", pref: "東京都" });
    const r = await applyCompany({ ...base, companyName: "（株）ライクロ", emailVerificationToken: await token() });
    expect("companyId" in r && r.pendingReview).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain(`number=${VALID_NUMBER}`);
  });

  it("登録のない番号・企業名の不一致は受け付けない", async () => {
    stubRegistry(null);
    const none = await applyCompany({ ...base, emailVerificationToken: await token() });
    expect("error" in none && none.error?.message).toContain("登録がありません");
    stubRegistry({ name: "株式会社別会社", pref: "東京都" });
    const diff = await applyCompany({ ...base, emailVerificationToken: await token() });
    expect("error" in diff && diff.error?.message).toContain("株式会社別会社");
    expect(await prisma.company.count()).toBe(0);
  });

  it("都道府県が登録情報と異なれば運営の確認待ちにする", async () => {
    stubRegistry({ name: "株式会社ライクロ", pref: "大阪府" });
    const r = await applyCompany({ ...base, emailVerificationToken: await token() });
    expect("companyId" in r && r.pendingReview).toBe(true);
    expect((await prisma.company.findFirstOrThrow()).status).toBe("APPLIED");
  });

  it("API 障害時は照会をスキップして申込を通す", async () => {
    stubRegistry(null, 503);
    const r = await applyCompany({ ...base, emailVerificationToken: await token() });
    expect("companyId" in r && r.pendingReview).toBe(false);
    expect((await prisma.company.findFirstOrThrow()).status).toBe("ACTIVE");
  });
});
