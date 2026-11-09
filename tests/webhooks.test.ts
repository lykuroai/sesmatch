// Webhook の純粋ロジック（PRO版仕様書 §4.9）と暗号ユーティリティ
import { describe, expect, it } from "vitest";
import { formatWebhookBody, RETRY_DELAYS_MS, MAX_FAILURES_BEFORE_SUSPEND } from "@/server/services/webhooks";
import { decryptString, encryptString } from "@/server/crypto";

describe("formatWebhookBody", () => {
  const p = { event: "entry.received" as const, title: "商談申込み", text: "案件「A」 × 人材 E000001", url: "https://ses.example/entries/1" };
  it("Slack は text、Teams は Adaptive Card（Workflows の「カードを投稿」が要求する形式）、汎用は構造化 JSON", () => {
    expect(JSON.parse(formatWebhookBody("SLACK", p))).toEqual({ text: "【SES DirectMatch】商談申込み\n案件「A」 × 人材 E000001\nhttps://ses.example/entries/1" });
    // 2026-11-09 郭報告: Teams の Workflows に {text} を送ると "Property 'type' must be 'AdaptiveCard'" で失敗する
    const t = JSON.parse(formatWebhookBody("TEAMS", p));
    expect(t.type).toBe("message");
    expect(t.attachments).toHaveLength(1);
    expect(t.attachments[0].contentType).toBe("application/vnd.microsoft.card.adaptive");
    const card = t.attachments[0].content;
    expect(card.type).toBe("AdaptiveCard");
    expect(card.version).toBe("1.4");
    expect(JSON.stringify(card.body)).toContain("商談申込み");
    expect(JSON.stringify(card.body)).toContain("案件「A」 × 人材 E000001");
    expect(card.actions[0]).toMatchObject({ type: "Action.OpenUrl", url: "https://ses.example/entries/1" });
    const g = JSON.parse(formatWebhookBody("GENERIC", p, new Date("2026-11-04T00:00:00Z")));
    expect(g).toMatchObject({ event: "entry.received", title: "商談申込み", occurredAt: "2026-11-04T00:00:00.000Z" });
  });
  it("再試行は 1分・5分・30分の3回、停止は連続10回", () => {
    expect(RETRY_DELAYS_MS).toEqual([60_000, 300_000, 1_800_000]);
    expect(MAX_FAILURES_BEFORE_SUSPEND).toBe(10);
  });
});

describe("encryptString / decryptString", () => {
  it("往復でき、同じ平文でも毎回異なる暗号文になる", () => {
    const a = encryptString("https://hooks.slack.com/services/T/B/x");
    const b = encryptString("https://hooks.slack.com/services/T/B/x");
    expect(a).not.toBe(b);
    expect(decryptString(a)).toBe("https://hooks.slack.com/services/T/B/x");
    expect(() => decryptString("broken")).toThrow();
  });
});
