// 試行回数の制限・使い捨てメールアドレスの判定（2026-12-27 郭指示）
import { describe, expect, it } from "vitest";
import { RateLimiter, waitMinutes } from "@/server/auth/rate-limit";
import { isDisposableEmail } from "@/lib/disposable-email";

describe("RateLimiter", () => {
  const MIN = 60_000;
  it("窓内の回数が上限に達したら制限し、窓を出たら解除する", () => {
    const l = new RateLimiter({ limit: 3, windowMs: 15 * MIN });
    const t0 = 1_000_000;
    expect(l.blockedFor("a", t0)).toBe(0);
    expect(l.hit("a", t0)).toBe(false);
    expect(l.hit("a", t0 + MIN)).toBe(false);
    expect(l.blockedFor("a", t0 + MIN)).toBe(0);
    expect(l.hit("a", t0 + 2 * MIN)).toBe(true); // この回で上限に達した
    expect(l.blockedFor("a", t0 + 3 * MIN)).toBe(12 * MIN); // 最初の回が窓を出るまで
    expect(l.blockedFor("b", t0 + 3 * MIN)).toBe(0); // 別のキーは影響なし
    expect(l.blockedFor("a", t0 + 15 * MIN)).toBe(0);
  });

  it("制限中に重ねて記録しても、上限到達の通知は1回だけ", () => {
    const l = new RateLimiter({ limit: 2, windowMs: MIN });
    expect(l.hit("a", 0)).toBe(false);
    expect(l.hit("a", 1)).toBe(true);
    expect(l.hit("a", 2)).toBe(false);
    expect(l.blockedFor("a", 3)).toBeGreaterThan(0);
  });

  it("reset でそのキーだけ数え直す", () => {
    const l = new RateLimiter({ limit: 1, windowMs: MIN });
    l.hit("a", 0);
    l.hit("b", 0);
    l.reset("a");
    expect(l.blockedFor("a", 1)).toBe(0);
    expect(l.blockedFor("b", 1)).toBeGreaterThan(0);
  });

  it("待ち時間は分単位に切り上げる", () => {
    expect(waitMinutes(1)).toBe(1);
    expect(waitMinutes(60_000)).toBe(1);
    expect(waitMinutes(60_001)).toBe(2);
  });
});

describe("isDisposableEmail", () => {
  it("使い捨てサービスのドメイン（大文字・サブドメインを含む）を判定する", () => {
    for (const e of ["a@mailnesia.com", "a@MAILNESIA.COM", "a@x.mailnesia.com", "b@mailinator.com", "c@yopmail.com", "d@sute.jp"])
      expect(isDisposableEmail(e), e).toBe(true);
  });
  it("通常のアドレスは対象外", () => {
    for (const e of ["owner@lykuro.ai", "a@gmail.com", "a@example.co.jp", "a@notmailnesia.com", "a@mailnesia.com.example.jp", "invalid"])
      expect(isDisposableEmail(e), e).toBe(false);
  });
});
