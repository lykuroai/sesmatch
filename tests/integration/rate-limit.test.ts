// ログイン・運営トークン・登録用URL送信の試行回数制限、使い捨てメールの拒否（2026-12-27 郭指示）
import { beforeEach, describe, expect, it } from "vitest";

process.env.PLATFORM_ADMIN_TOKEN = "test-admin-token";
delete process.env.MAIL_FROM; // メールは送らない（ログのみ）

import { prisma } from "@/server/db";
import { app } from "@/server/api/app";
import { hashPassword } from "@/server/auth/password";
import { resetRateLimits } from "@/server/auth/rate-limit";
import { makeCompany, truncateAll } from "./helpers";

const json = (ip: string) => ({ "Content-Type": "application/json", "X-Forwarded-For": ip });
const login = (email: string, password: string, ip = "203.0.113.10") =>
  app.request("/api/v1/auth/login", { method: "POST", headers: json(ip), body: JSON.stringify({ email, password }) });

async function ownerWithPassword() {
  const owner = await makeCompany("A社");
  await prisma.userAccount.update({ where: { id: owner.userAccountId }, data: { passwordHash: await hashPassword("password123") } });
  return owner;
}

beforeEach(async () => {
  await truncateAll();
  resetRateLimits();
});

describe("ログインの試行回数制限", () => {
  it("同じメールアドレスへの失敗が10回続くと、正しいパスワードでも 429。別のアカウントは影響なし", async () => {
    const a = await ownerWithPassword();
    const b = await ownerWithPassword();
    for (let i = 0; i < 10; i++) expect((await login(a.email, "wrong", `198.51.100.${i}`)).status).toBe(401);
    const blocked = await login(a.email, "password123", "198.51.100.99");
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error.code).toBe("RATE_LIMITED");
    expect(blocked.headers.get("set-cookie")).toBeNull();
    expect((await login(b.email, "password123", "198.51.100.99")).status).toBe(200);
    // 上限に達した失敗は監査に残る（接続元 IP つき）
    const fails = await prisma.auditEvent.findMany({ where: { action: "LoginFailed" }, orderBy: { createdAt: "asc" } });
    expect(fails).toHaveLength(10);
    expect((fails[0].metadata as { ip: string }).ip).toBe("198.51.100.0");
    expect((fails[9].metadata as { rateLimited?: string }).rateLimited).toBe("email");
  });

  it("同じ接続元からの失敗が20回続くと、その接続元は誰のアカウントでも 429。別の接続元は通る", async () => {
    const a = await ownerWithPassword();
    for (let i = 0; i < 20; i++) expect((await login(`nobody${i}@test.example`, "x")).status).toBe(401);
    expect((await login(a.email, "password123")).status).toBe(429);
    expect((await login(a.email, "password123", "203.0.113.77")).status).toBe(200);
  });

  it("成功すると、そのメールアドレスの失敗回数は数え直しになる", async () => {
    const a = await ownerWithPassword();
    for (let i = 0; i < 9; i++) await login(a.email, "wrong", `198.51.100.${i}`);
    expect((await login(a.email, "password123")).status).toBe(200);
    for (let i = 0; i < 9; i++) expect((await login(a.email, "wrong", `198.51.100.${i}`)).status).toBe(401);
    expect((await login(a.email, "password123")).status).toBe(200);
  });
});

describe("運営トークンの試行回数制限", () => {
  const ops = (token: string | null, ip = "203.0.113.20") =>
    app.request("/api/v1/operations/companies", { headers: { "X-Forwarded-For": ip, ...(token ? { "X-Admin-Token": token } : {}) } });

  it("不一致が60回続いた接続元は正しいトークンでも 429。不一致は監査に残る（トークンの値は残さない）", async () => {
    expect((await ops("test-admin-token")).status).toBe(200);
    for (let i = 0; i < 60; i++) expect((await ops(`guess-${i}`)).status).toBe(401);
    expect((await ops("test-admin-token")).status).toBe(429);
    expect((await ops("test-admin-token", "203.0.113.21")).status).toBe(200);
    const events = await prisma.auditEvent.findMany({ where: { action: "OperationsAuthFailed" } });
    expect(events).toHaveLength(60);
    expect(JSON.stringify(events)).not.toContain("guess-");
    expect((events[0].metadata as { ip: string }).ip).toBe("203.0.113.20");
  });

  it("トークンなしのアクセスは 401 だが回数には数えない", async () => {
    for (let i = 0; i < 70; i++) expect((await ops(null)).status).toBe(401);
    expect((await ops("test-admin-token")).status).toBe(200);
    expect(await prisma.auditEvent.count({ where: { action: "OperationsAuthFailed" } })).toBe(0);
  });
});

describe("登録用URLの送信依頼", () => {
  const request = (email: string, ip = "203.0.113.30") =>
    app.request("/api/v1/companies/applications/email-verification", { method: "POST", headers: json(ip), body: JSON.stringify({ email }) });

  it("使い捨てメールアドレスは受け付けない（登録用URLを作らない）", async () => {
    for (const e of ["x@mailnesia.com", "x@MAILNESIA.COM", "x@sub.mailinator.com"]) {
      const res = await request(e);
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toContain("使い捨て");
    }
    expect(await prisma.emailVerification.count()).toBe(0);
    expect((await request("owner@lykuro-test.example")).status).toBe(200);
    expect(await prisma.emailVerification.count()).toBe(1);
  });

  it("同じ接続元からは1時間に10回まで", async () => {
    for (let i = 0; i < 10; i++) expect((await request(`a${i}@lykuro-test.example`)).status).toBe(200);
    const res = await request("a10@lykuro-test.example");
    expect(res.status).toBe(429);
    expect((await request("b@lykuro-test.example", "203.0.113.31")).status).toBe(200);
    expect(await prisma.emailVerification.count()).toBe(11);
  });
});
