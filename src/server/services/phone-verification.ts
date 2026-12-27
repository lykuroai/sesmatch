// 個人事業者の新規登録時の携帯電話番号認証（SMS。2026-12-27 郭指示）。
// 登録用URLで確認済みの代表メールに紐づけて、携帯番号へ6桁の認証コードを送り、一致を確認する。
// 認証コードは平文で保存しない。電話番号は監査・ログに残さない

import { createHash, randomInt, timingSafeEqual } from "crypto";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { sendSms, smsMode } from "@/server/sms";
import { normalizeJpMobile, toE164Jp } from "@/lib/mobile-phone";

export const PHONE_CODE_TTL_MS = 10 * 60 * 1000; // 認証コードの有効期間
export const PHONE_CODE_MAX_ATTEMPTS = 5; // 1コードあたりの入力回数
export const PHONE_RESEND_INTERVAL_MS = 60 * 1000; // 再送の最短間隔
export const PHONE_MAX_SENDS_PER_DAY = 5; // 24時間あたりの送信回数（メール単位・電話番号単位）
export const PHONE_VERIFIED_TTL_MS = 24 * 60 * 60 * 1000; // 認証済みの有効期間（登録用URLと同じ）
const DAY_MS = 24 * 60 * 60 * 1000;

const INVALID_PHONE_MESSAGE = "携帯電話番号（090・080・070 などで始まる11桁）を入力してください";

const codeHash = (email: string, phone: string, code: string) =>
  createHash("sha256").update(`${email}:${phone}:${code}`).digest();

type SvcError = { error: { code: "VALIDATION_ERROR" | "DUPLICATE_ENTRY" | "SMS_NOT_AVAILABLE" | "SMS_RATE_LIMITED"; message: string } };

// 既に登録済みの携帯番号か（1つの番号で登録できるのは1事業者まで）
export async function isMobilePhoneRegistered(phone: string): Promise<boolean> {
  return (await prisma.company.count({ where: { mobilePhone: phone } })) > 0;
}

// 認証コードを SMS で送る（再送も同じ。新しいコードに置き換わり、入力回数は戻る）
export async function requestPhoneVerification(
  email: string,
  phoneInput: string,
  now = new Date()
): Promise<{ ok: true; resendAfterSeconds: number; expiresInSeconds: number } | SvcError> {
  const phone = normalizeJpMobile(phoneInput);
  if (!phone) return { error: { code: "VALIDATION_ERROR", message: INVALID_PHONE_MESSAGE } };
  if (smsMode() === "off")
    return {
      error: {
        code: "SMS_NOT_AVAILABLE",
        message:
          "現在、携帯電話番号の認証（SMS）を利用できないため、個人事業者の登録を受け付けられません。時間をおいて再度お試しいただくか、運営へお問い合わせください",
      },
    };
  if (await isMobilePhoneRegistered(phone))
    return { error: { code: "DUPLICATE_ENTRY", message: "この携帯電話番号は既に登録されています" } };

  const current = await prisma.phoneVerification.findUnique({ where: { email } });
  if (current && now.getTime() - current.lastSentAt.getTime() < PHONE_RESEND_INTERVAL_MS) {
    const wait = Math.ceil((PHONE_RESEND_INTERVAL_MS - (now.getTime() - current.lastSentAt.getTime())) / 1000);
    return { error: { code: "SMS_RATE_LIMITED", message: `認証コードの再送信は ${wait} 秒後にお試しください` } };
  }
  // 送信回数の上限（SMS の不正な大量送信の防止）: メール単位と、同じ電話番号宛の合計の両方で数える
  const windowActive = current != null && now.getTime() - current.windowStartedAt.getTime() < DAY_MS;
  const sentByEmail = windowActive ? current.sendCount : 0;
  const sentToPhone = await prisma.phoneVerification.aggregate({
    where: { phone, windowStartedAt: { gt: new Date(now.getTime() - DAY_MS) } },
    _sum: { sendCount: true },
  });
  if (sentByEmail >= PHONE_MAX_SENDS_PER_DAY || (sentToPhone._sum.sendCount ?? 0) >= PHONE_MAX_SENDS_PER_DAY)
    return {
      error: {
        code: "SMS_RATE_LIMITED",
        message: "認証コードの送信回数が上限に達しました。24時間後に再度お試しいただくか、運営へお問い合わせください",
      },
    };

  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  const data = {
    phone,
    codeHash: codeHash(email, phone, code).toString("hex"),
    attempts: 0,
    sendCount: sentByEmail + 1,
    windowStartedAt: windowActive ? current.windowStartedAt : now,
    lastSentAt: now,
    expiresAt: new Date(now.getTime() + PHONE_CODE_TTL_MS),
    verifiedAt: null,
  };
  await prisma.phoneVerification.upsert({ where: { email }, create: { email, ...data }, update: data });

  const sent = await sendSms({
    to: toE164Jp(phone),
    body: `【SES DirectMatch】認証コード: ${code}\n10分以内に登録画面で入力してください。`,
  });
  await audit({ action: "PhoneVerificationRequested", targetType: "Company", metadata: { sent } }); // 番号・コードは記録しない
  if (!sent)
    return {
      error: {
        code: "SMS_NOT_AVAILABLE",
        message: "SMS を送信できませんでした。携帯電話番号をご確認のうえ、時間をおいて再度お試しください",
      },
    };
  return {
    ok: true,
    resendAfterSeconds: PHONE_RESEND_INTERVAL_MS / 1000,
    expiresInSeconds: PHONE_CODE_TTL_MS / 1000,
  };
}

// 認証コードの照合。一致すれば認証済みにする
export async function confirmPhoneVerification(
  email: string,
  phoneInput: string,
  code: string,
  now = new Date()
): Promise<{ ok: true; verified: true } | SvcError> {
  const phone = normalizeJpMobile(phoneInput);
  if (!phone) return { error: { code: "VALIDATION_ERROR", message: INVALID_PHONE_MESSAGE } };
  const v = await prisma.phoneVerification.findUnique({ where: { email } });
  if (!v || v.phone !== phone)
    return { error: { code: "VALIDATION_ERROR", message: "先に「認証コードを送信」を押してください" } };
  if (v.verifiedAt) return { ok: true, verified: true };
  if (v.expiresAt < now)
    return { error: { code: "VALIDATION_ERROR", message: "認証コードの有効期限が切れました。認証コードを再送信してください" } };
  // 入力回数を先に消費する（条件付き更新で並行リクエストによる総当たりを防ぐ）
  const consumed = await prisma.phoneVerification.updateMany({
    where: { id: v.id, attempts: { lt: PHONE_CODE_MAX_ATTEMPTS }, verifiedAt: null },
    data: { attempts: { increment: 1 } },
  });
  if (consumed.count === 0)
    return { error: { code: "VALIDATION_ERROR", message: "入力回数の上限に達しました。認証コードを再送信してください" } };
  const normalizedCode = code.replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/\D/g, "");
  const matched = timingSafeEqual(codeHash(email, phone, normalizedCode), Buffer.from(v.codeHash, "hex"));
  if (!matched) {
    const left = PHONE_CODE_MAX_ATTEMPTS - (v.attempts + 1);
    return {
      error: {
        code: "VALIDATION_ERROR",
        message:
          left > 0
            ? `認証コードが一致しません（あと ${left} 回入力できます）`
            : "認証コードが一致しません。入力回数の上限に達したため、認証コードを再送信してください",
      },
    };
  }
  await prisma.phoneVerification.update({ where: { id: v.id }, data: { verifiedAt: now } });
  return { ok: true, verified: true };
}

// 申込確定時の確認: この代表メールで、この携帯番号の認証が済んでいるか
export async function isPhoneVerified(email: string, phone: string, now = new Date()): Promise<boolean> {
  const v = await prisma.phoneVerification.findUnique({ where: { email } });
  return (
    v != null &&
    v.phone === phone &&
    v.verifiedAt != null &&
    now.getTime() - v.verifiedAt.getTime() < PHONE_VERIFIED_TTL_MS
  );
}
