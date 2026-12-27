// SMS 送信（Amazon SNS）。個人事業者の新規登録時の携帯電話番号認証に使う（2026-12-27 郭指示）。
// 環境変数 SMS_PROVIDER: "sns"＝Amazon SNS で送信／"mock"＝送信せずログのみ／未設定＝本番（NODE_ENV=production）は
// 利用不可（個人事業者の登録を受け付けない）、それ以外（開発・テスト）は mock。
// 認証は AWS SDK の既定チェーン（メール送信の SES と同じ。IAM に sns:Publish が必要）。
// 送信元表示名は任意の SMS_SENDER_ID（英数字11文字まで）

import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";

let client: SNSClient | null = null;

export type SmsMode = "sns" | "mock" | "off";

export function smsMode(): SmsMode {
  const provider = (process.env.SMS_PROVIDER ?? "").trim().toLowerCase();
  if (provider === "sns") return "sns";
  if (provider === "mock") return "mock";
  return process.env.NODE_ENV === "production" ? "off" : "mock";
}

// to は E.164（+81…）。送信できたら true。失敗はシステムエラーログへ記録して false（電話番号は記録しない）
export async function sendSms(input: { to: string; body: string }): Promise<boolean> {
  const mode = smsMode();
  if (mode === "off") return false;
  if (mode === "mock") {
    console.info(`[sms:mock] to=${input.to.slice(0, 5)}****${input.to.slice(-4)} body=${input.body}`);
    return true;
  }
  try {
    client ??= new SNSClient({
      region: process.env.SMS_AWS_REGION || process.env.AWS_REGION || "ap-northeast-1",
    });
    const senderId = process.env.SMS_SENDER_ID;
    await client.send(
      new PublishCommand({
        PhoneNumber: input.to,
        Message: input.body,
        MessageAttributes: {
          // 認証コードは到達優先（Transactional）
          "AWS.SNS.SMS.SMSType": { DataType: "String", StringValue: "Transactional" },
          ...(senderId ? { "AWS.SNS.SMS.SenderID": { DataType: "String", StringValue: senderId } } : {}),
        },
      })
    );
    return true;
  } catch (e) {
    console.error("[sms] 送信失敗", e);
    const { reportSystemError } = await import("@/server/system-error");
    await reportSystemError({ source: "OTHER", message: "SMS 送信失敗（携帯電話番号の認証コード）", error: e });
    return false;
  }
}
