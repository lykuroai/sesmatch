// 個人事業者の新規登録時の携帯電話番号認証（SMS。2026-12-27 郭指示）
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

delete process.env.LLM_BASE_URL;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.HOUJIN_BANGOU_APP_ID;

// SMS は送らず、本文（認証コード入り）を捕まえる
const sms = vi.hoisted(() => ({ sent: [] as { to: string; body: string }[], mode: "mock" as "mock" | "off", ok: true }));
vi.mock("@/server/sms", () => ({
  smsMode: () => sms.mode,
  sendSms: async (input: { to: string; body: string }) => {
    if (!sms.ok) return false;
    sms.sent.push(input);
    return true;
  },
}));

import { prisma } from "@/server/db";
import { applyCompany } from "@/server/services/companies";
import {
  confirmPhoneVerification,
  requestPhoneVerification,
  PHONE_CODE_MAX_ATTEMPTS,
  PHONE_MAX_SENDS_PER_DAY,
} from "@/server/services/phone-verification";
import { truncateAll } from "./helpers";

let seq = 0;
async function newApplicant() {
  seq++;
  const email = `sole${seq}@test.example`;
  const token = `ptok-${seq}-${Date.now()}`;
  await prisma.emailVerification.create({ data: { email, token, expiresAt: new Date(Date.now() + 3_600_000) } });
  return { email, token };
}
const lastCode = () => /認証コード: (\d{6})/.exec(sms.sent.at(-1)!.body)![1];
const wrongCode = (code: string) => (code === "000000" ? "111111" : "000000");
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);

const sole = {
  companyName: "山田システム開発",
  companyType: "SOLE_PROPRIETOR" as const,
  address: "東京都江東区塩浜2-1-1",
  ownerName: "山田 太郎",
  password: "password123",
  agreedToTerms: true,
};

beforeEach(async () => {
  await truncateAll();
  sms.sent.length = 0;
  sms.mode = "mock";
  sms.ok = true;
});
afterEach(() => vi.unstubAllGlobals());

describe("個人事業者の携帯電話番号認証", () => {
  it("認証コードを送り、一致すれば認証済みになり、申込で携帯番号が保存される", async () => {
    const a = await newApplicant();
    const req = await requestPhoneVerification(a.email, "090-1234-5678");
    expect("ok" in req).toBe(true);
    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0].to).toBe("+819012345678");
    // コードは平文で保存しない
    const row = await prisma.phoneVerification.findUniqueOrThrow({ where: { email: a.email } });
    expect(row.codeHash).not.toContain(lastCode());

    const ok = await confirmPhoneVerification(a.email, "09012345678", lastCode());
    expect("ok" in ok).toBe(true);

    const r = await applyCompany({ ...sole, mobilePhone: "090 1234 5678", emailVerificationToken: a.token });
    expect("companyId" in r).toBe(true);
    const co = await prisma.company.findFirstOrThrow();
    expect(co.mobilePhone).toBe("09012345678");
    expect(co.mobileVerifiedAt).not.toBeNull();
    expect(co.status).toBe("ACTIVE");
    expect(await prisma.phoneVerification.count()).toBe(0); // 使用済みの認証は破棄
  });

  it("認証していない・番号なし・別の番号での申込は受け付けない（企業を作らない）", async () => {
    const a = await newApplicant();
    const none = await applyCompany({ ...sole, emailVerificationToken: a.token });
    expect("error" in none && none.error?.message).toContain("SMS 認証");

    await requestPhoneVerification(a.email, "09012345678");
    // コード送信のみ（未認証）
    const unverified = await applyCompany({ ...sole, mobilePhone: "09012345678", emailVerificationToken: a.token });
    expect("error" in unverified && unverified.error?.message).toContain("SMS 認証");

    await confirmPhoneVerification(a.email, "09012345678", lastCode());
    // 認証した番号と違う番号
    const other = await applyCompany({ ...sole, mobilePhone: "08099998888", emailVerificationToken: a.token });
    expect("error" in other && other.error?.message).toContain("SMS 認証");
    expect(await prisma.company.count()).toBe(0);
    expect(await prisma.emailVerification.count()).toBe(1); // 登録用URLは残す
  });

  it("別の申込者（別メール）が認証した番号は使えない", async () => {
    const a = await newApplicant();
    const b = await newApplicant();
    await requestPhoneVerification(a.email, "09012345678");
    await confirmPhoneVerification(a.email, "09012345678", lastCode());
    const r = await applyCompany({ ...sole, mobilePhone: "09012345678", emailVerificationToken: b.token });
    expect("error" in r && r.error?.message).toContain("SMS 認証");
  });

  it("誤ったコードは5回まで。上限後は正しいコードでも不可、再送信でやり直せる", async () => {
    const a = await newApplicant();
    await requestPhoneVerification(a.email, "09012345678");
    const code = lastCode();
    for (let i = 0; i < PHONE_CODE_MAX_ATTEMPTS; i++) {
      const r = await confirmPhoneVerification(a.email, "09012345678", wrongCode(code));
      expect("error" in r && r.error.message).toContain("一致しません");
    }
    const locked = await confirmPhoneVerification(a.email, "09012345678", code);
    expect("error" in locked && locked.error.message).toContain("上限");

    const again = await requestPhoneVerification(a.email, "09012345678", at(2));
    expect("ok" in again).toBe(true);
    const ok = await confirmPhoneVerification(a.email, "09012345678", lastCode(), at(2));
    expect("ok" in ok).toBe(true);
  });

  it("コードは10分で失効する", async () => {
    const a = await newApplicant();
    await requestPhoneVerification(a.email, "09012345678");
    const r = await confirmPhoneVerification(a.email, "09012345678", lastCode(), at(11));
    expect("error" in r && r.error.message).toContain("有効期限");
  });

  it("再送は60秒間隔、24時間で5回まで（メール単位・同じ番号宛の合計）", async () => {
    const a = await newApplicant();
    expect("ok" in (await requestPhoneVerification(a.email, "09012345678"))).toBe(true);
    const tooSoon = await requestPhoneVerification(a.email, "09012345678", at(0.5));
    expect("error" in tooSoon && tooSoon.error.code).toBe("SMS_RATE_LIMITED");
    for (let i = 1; i < PHONE_MAX_SENDS_PER_DAY; i++)
      expect("ok" in (await requestPhoneVerification(a.email, "09012345678", at(i * 2)))).toBe(true);
    const over = await requestPhoneVerification(a.email, "09012345678", at(60));
    expect("error" in over && over.error.message).toContain("上限");
    // 別のメールからでも同じ番号宛には送れない
    const b = await newApplicant();
    const overPhone = await requestPhoneVerification(b.email, "09012345678", at(60));
    expect("error" in overPhone && overPhone.error.code).toBe("SMS_RATE_LIMITED");
    expect(sms.sent).toHaveLength(PHONE_MAX_SENDS_PER_DAY);
    // 24時間たてば再び送れる
    expect("ok" in (await requestPhoneVerification(a.email, "09012345678", at(25 * 60)))).toBe(true);
  });

  it("登録済みの携帯番号は不受理（1つの番号で1事業者まで）", async () => {
    const a = await newApplicant();
    await requestPhoneVerification(a.email, "09012345678");
    await confirmPhoneVerification(a.email, "09012345678", lastCode());
    await applyCompany({ ...sole, mobilePhone: "09012345678", emailVerificationToken: a.token });

    const b = await newApplicant();
    const r = await requestPhoneVerification(b.email, "+81 90 1234 5678");
    expect("error" in r && r.error.code).toBe("DUPLICATE_ENTRY");
    expect(sms.sent).toHaveLength(1);
  });

  it("携帯番号以外（固定電話・IP 電話・海外）へは送らない", async () => {
    const a = await newApplicant();
    for (const p of ["03-1234-5678", "050-1234-5678", "+1 202 555 0100"]) {
      const r = await requestPhoneVerification(a.email, p);
      expect("error" in r && r.error.code).toBe("VALIDATION_ERROR");
    }
    expect(sms.sent).toHaveLength(0);
  });

  it("SMS が使えない環境では認証コードを送れず、個人事業者は登録できない", async () => {
    sms.mode = "off";
    const a = await newApplicant();
    const r = await requestPhoneVerification(a.email, "09012345678");
    expect("error" in r && r.error.code).toBe("SMS_NOT_AVAILABLE");
    const applied = await applyCompany({ ...sole, mobilePhone: "09012345678", emailVerificationToken: a.token });
    expect("error" in applied).toBe(true);
    expect(await prisma.company.count()).toBe(0);
  });

  it("SMS の送信に失敗したら認証できない", async () => {
    sms.ok = false;
    const a = await newApplicant();
    const r = await requestPhoneVerification(a.email, "09012345678");
    expect("error" in r && r.error.code).toBe("SMS_NOT_AVAILABLE");
  });

  it("法人は携帯認証なしで従来どおり登録できる", async () => {
    const a = await newApplicant();
    const r = await applyCompany({
      ...sole,
      companyType: "CORPORATION",
      companyName: "株式会社ライクロ",
      corporateNumber: "7000012050002",
      mobilePhone: "09012345678", // 送られてきても法人では使わない
      emailVerificationToken: a.token,
    });
    expect("companyId" in r).toBe(true);
    expect((await prisma.company.findFirstOrThrow()).mobilePhone).toBeNull();
  });
});
