// REST API（§28）: ベースパス /api/v1、JSON、UTF-8、日時 ISO 8601 UTC、金額は円整数
// 共通エラー（§29）

import { timingSafeEqual, createHash, randomUUID } from "crypto";
import { Hono, type Context } from "hono";
import { effectivePlan, hasFeature, PLAN_REQUIRED_MESSAGE, type ProFeature } from "@/server/plan/features";
import {
  createSavedSearch,
  deleteSavedSearch,
  evaluateSavedSearches,
  listSavedSearches,
  searchCriteriaSchema,
  updateSavedSearch,
} from "@/server/services/saved-searches";
import {
  getNewArrivalMailSetting,
  peekStopToken,
  runNewArrivalDigest,
  stopNewArrivalMailByToken,
  updateNewArrivalMailSetting,
} from "@/server/services/new-arrival-mail";
import { internalJobToken } from "@/server/plan/scheduler";
import { runPeriodicJobs } from "@/server/services/periodic-jobs";
import { clientIpFromHeaders, isIpAllowed } from "@/server/auth/ip";
import { adminFailByIp, emailVerificationByIp, loginFailByEmail, loginFailByIp, waitMinutes } from "@/server/auth/rate-limit";
import {
  getSecurityOverview,
  samlSpMetadataXml,
  setIpAllowList,
  setSsoSettings,
  unlockIpRestrictionByOperations,
} from "@/server/auth/security";
import { completeSso, startSso } from "@/server/auth/sso";
import { SSO_STATE_COOKIE, SSO_STATE_TTL_MS } from "@/server/auth/sso/state";
import { exportAuditEvents, monthRangeJst, verifyMonthlyExportToken } from "@/server/services/audit-export";
import { constructStripeEvent } from "@/server/billing/stripe";
import { createCheckoutSession, createPortalSession, getCardBillingStatus, handleStripeEvent } from "@/server/services/card-billing";
import { createMeeting, joinMeeting, joinMeetingAsGuest, peekGuestMeeting, revokeMeeting } from "@/server/services/meetings";
import { cancelMeetingRoom, createMeetingRoom, deleteMeetingRoom, getMeetingRoomGuestUrl, joinMeetingRoom, listMeetingRooms, updateMeetingRoom } from "@/server/services/meeting-rooms";
import {
  beginMfaSetup,
  consumeMfaChallenge,
  createMfaChallenge,
  disableMfa,
  enableMfa,
  getMfaStatus,
  getSecuritySettings,
  resetMfaByOperations,
  setMfaRequired,
} from "@/server/auth/mfa";
import { createWebhook, deleteWebhook, listWebhooks, testWebhook, updateWebhook, WEBHOOK_EVENTS } from "@/server/services/webhooks";
import {
  buildSkillSheet,
  createSheetTemplate,
  deleteSheetTemplate,
  listSheetTemplates,
  renderXlsx,
  updateSheetTemplate,
  type SheetModel,
} from "@/server/services/skill-sheet";
import { createBulkScout, draftScoutMessage, getScoutBatch, listScoutBatches, MAX_SCOUTS_PER_REQUEST } from "@/server/services/scouts";
import { exportCsv, getFunnel, getMarketRates, getResponseStats, rangeOfMonths } from "@/server/services/analytics";
import {
  generatePlanInvoices,
  getOwnPlanInvoice,
  listOwnPlanInvoices,
  listPlanInvoicesByOperations,
  markPlanInvoicePaid,
  voidPlanInvoice,
} from "@/server/services/plan-billing";
import {
  approvePlanRequest,
  createPlanRequest,
  createPlanRequestInternal,
  listOwnPlanRequests,
  listPlanRequestsByOperations,
  rejectPlanRequest,
  withdrawPlanRequest,
} from "@/server/services/plan-requests";
import { isProSignupOpen, PRO_SIGNUP_CLOSED_MESSAGE } from "@/lib/plan-signup";
import { HTTPException } from "hono/http-exception";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { z } from "zod";
import { prisma } from "@/server/db";
import { verifyPassword } from "@/server/auth/password";
import {
  createSession,
  destroySession,
  effectiveIpAllowList,
  resolveSession,
  SESSION_COOKIE,
  type AuthContext,
} from "@/server/auth/session";
import { hasPermission, type Permission } from "@/server/auth/rbac";
import { resolveSalesMemberId } from "@/server/services/sales-member";
import {
  issueApiToken,
  listApiTokens,
  resolveApiToken,
  revokeApiToken,
  TOKEN_SCOPES,
} from "@/server/auth/api-token";
import { audit } from "@/server/audit";
import {
  addConsent,
  createEngineer,
  attachSkillSheet,
  getEngineer,
  getSkillSheetFile,
  reExtractSkillSheet,
  listEngineers,
  deleteEngineer,
  publishEngineer,
  unpublishEngineer,
  setEngineerWorkStatus,
  updateEngineer,
} from "@/server/services/engineers";
import {
  getMarketGap,
  getMatchExplain,
  getProfileAnalysis,
  getRateAdvice,
  getSkillGap,
  runMarketGap,
  runMatchExplain,
  runProfileAnalysis,
  runRateAdvice,
  runSkillGap,
  getSheetAdvice,
  runSheetAdvice,
  getPortfolio,
  runPortfolio,
} from "@/server/services/talent-analysis";
import {
  createProject,
  getProject,
  listProjects,
  deleteProject,
  publishProject,
  unpublishProject,
  setProjectWorkflowStatus,
  updateProject,
} from "@/server/services/projects";
import {
  matchEngineerToProjects,
  matchProjectToEngineers,
} from "@/server/services/matching";
import { getDashboard } from "@/server/services/dashboard";
import {
  approveEntry,
  createEntry,
  declineEntry,
  getEntry,
  getEntrySkillSheetFile,
  listEntries,
  moveToConditions,
  scheduleInterview,
  rescheduleInterview,
  sendMessage,
} from "@/server/services/entries";
import {
  cancelContract,
  confirmWorkMonth,
  createContract,
  getContract,
  listContracts,
  signContract,
  startWork,
  terminateContract,
  updateContract,
} from "@/server/services/contracts";
import {
  generateInvoice,
  listFees,
  listInvoices,
} from "@/server/services/billing";
import {
  createPrivacyRequest,
  decidePrivacyRequest,
  executePurge,
  listPrivacyRequests,
} from "@/server/services/privacy";
import {
  applyCompany,
  startRegistrationTrial,
  approveCompany,
  rejectCompany,
  requestEmailVerificationLink,
  getEmailVerificationByToken,
  deleteCompanyByOperations,
  setCompanyEnabledByOperations,
  deleteMember,
  deleteMemberByOperations,
  deleteProspect,
  importCompanies,
  importProspects,
  listProspects,
  inviteMember,
  listAllCompanies,
  listAllMembersByOperations,
  listCompanyMembersByOperations,
  listPendingCompanies,
  promoteMemberToOwnerByOperations,
  sendBroadcastMailByOperations,
  reinviteMember,
  reinviteMemberByOperations,
  suspendMember,
  updateCompanyByOperations,
  updateOwnCompany,
  updateMemberByOperations,
  updateMemberProfile,
  updateMemberRoles,
  getOwnPlan,
  updateCompanyPlanByOperations,
} from "@/server/services/companies";
import { confirmPhoneVerification, requestPhoneVerification } from "@/server/services/phone-verification";
import {
  listContractsForOperations,
  listEngineersWorkStatusForOperations,
} from "@/server/services/operations-monitor";
import { retryIngestion, startIngestion } from "@/server/pipeline/ingest";
import { appBaseUrl, sendMail } from "@/server/mail";
import { errorMessageOf, reportSystemError } from "@/server/system-error";
import { isImageFilename, MAX_MERGE_IMAGES, mergeImagesToPdf } from "@/server/pipeline/images-to-pdf";
import { csvToCompanyRows, parseCsv } from "@/lib/csv";
import { remoteLevelFromOnsiteDays, remoteLevelToOnsiteDays } from "@/lib/constants";
import { registerNewTermAliases } from "@/server/services/skill-aliases";
import { engineerDraftSchema, projectDraftSchema } from "@/server/pipeline/llm";

type Env = { Variables: { auth: AuthContext; tokenPermissions?: Permission[] } };

export const app = new Hono<Env>().basePath("/api/v1");

const err = (code: string, message?: string) => ({ error: { code, message } });

// 取込アップロードのサイズ上限（DoS対策 §32）。原本は同期でメモリ展開・解析するため上限を設ける
const MAX_INGEST_BYTES = 20 * 1024 * 1024;

// サービス層のエラー結果 → HTTP ステータス（§29）
type SvcErr = { code: string; message?: string };
const svcError = (result: object): SvcErr | null =>
  (result as { error?: SvcErr }).error ?? null;
const statusFor = (code: string): 400 | 403 | 404 | 409 | 422 | 429 | 502 =>
  code === "SCOUT_DAILY_LIMIT" || code === "SMS_RATE_LIMITED"
    ? 429
    : code === "LLM_ERROR"
    ? 502
    : code === "NOT_FOUND"
    ? 404
    : code === "FORBIDDEN" ||
        code === "PLAN_REQUIRED" ||
        code === "PLAN_LIMIT_EXCEEDED" ||
        code === "MFA_REQUIRED" ||
        code === "MEETING_NOT_AVAILABLE" ||
        code === "IP_NOT_ALLOWED" ||
        code === "SSO_REQUIRED" ||
        code === "CARD_NOT_AVAILABLE" ||
        code === "SMS_NOT_AVAILABLE"
      ? 403
      : code === "DUPLICATE_ENTRY" || code === "VERSION_CONFLICT"
        ? 409
        : code === "CONSENT_REQUIRED" || code === "PII_VALIDATION_FAILED"
          ? 422
          : 400;

// ---- 未処理例外（§29 INTERNAL_ERROR）: システムエラーログに記録し運営へ通知する ----
// 認証情報・リクエスト本文は記録しない（パス・メソッドのみ）

app.onError(async (e, c) => {
  if (e instanceof HTTPException) return e.getResponse();
  const path = new URL(c.req.url).pathname;
  await reportSystemError({
    source: "API",
    message: `${c.req.method} ${path}: ${errorMessageOf(e)}`,
    error: e,
    tenantCompanyId: c.get("auth")?.companyId ?? null,
    targetType: "ApiRequest",
    targetId: c.req.header("Idempotency-Key") ?? null,
  });
  return c.json(err("INTERNAL_ERROR", "サーバ内部でエラーが発生しました"), 500);
});

// ---- ヘルスチェック（ALB・監視用）: 未認証。DB 疎通まで確認する ----

app.get("/health", async (c) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return c.json({ ok: true });
  } catch {
    return c.json({ ok: false }, 503);
  }
});

// ---- 内部ジョブ（PRO版仕様書 §4.3, §9）: プロセス内タイマー（src/server/plan/scheduler.ts）から呼ばれる ----
// 認証はプロセス内で生成した内部トークン、または運営トークン（外部 cron・手動実行用）。
// 保存検索の評価と新着アラートの通知を行う。force=1 で DAILY も時刻に関係なく評価する

app.post("/internal/jobs/alerts", async (c) => {
  const internal = c.req.header("X-Internal-Job-Token");
  const admin = c.req.header("X-Admin-Token");
  const adminToken = process.env.PLATFORM_ADMIN_TOKEN;
  const ok =
    (internal && constantTimeEqual(internal, internalJobToken())) ||
    (admin && adminToken && constantTimeEqual(admin, adminToken));
  if (!ok) return c.json(err("UNAUTHENTICATED"), 401);
  const force = c.req.query("force") === "1";
  const summary = await evaluateSavedSearches({ force });
  // 新着メール（基本版にも提供）: 新着の検知は毎回、配信は平日8時台（JST）に1日1回。
  // force=1 では配信しない（実企業への誤送信防止）。手動配信は newArrivals=force を別に指定する
  const newArrivals = await runNewArrivalDigest({ force: c.req.query("newArrivals") === "force" });
  return c.json({ ...summary, newArrivals });
});

// 月次処理（監査ログの月次送付・カード決済の使用量報告）。1時間ごとに呼ばれ、実行日時の条件は内部で判定する
app.post("/internal/jobs/periodic", async (c) => {
  if (!internalJobAuthorized(c.req.header("X-Internal-Job-Token"), c.req.header("X-Admin-Token"))) return c.json(err("UNAUTHENTICATED"), 401);
  return c.json(await runPeriodicJobs(new Date(), { force: c.req.query("force") === "1" }));
});

function internalJobAuthorized(internal: string | undefined, admin: string | undefined): boolean {
  const adminToken = process.env.PLATFORM_ADMIN_TOKEN;
  return !!((internal && constantTimeEqual(internal, internalJobToken())) || (admin && adminToken && constantTimeEqual(admin, adminToken)));
}

// ---- Stripe からの受信 Webhook（PRO版仕様書 §4.15）: 未認証・署名検証必須。生のボディで検証する ----

app.post("/webhooks/stripe", async (c) => {
  const raw = await c.req.text();
  const event = constructStripeEvent(raw, c.req.header("stripe-signature"));
  if (!event) return c.json(err("WEBHOOK_SIGNATURE_INVALID", "署名検証に失敗しました"), 400);
  const result = await handleStripeEvent(event);
  return c.json({ received: true, ...result });
});

// ---- SSO（PRO版仕様書 §4.13）: 未認証。開始 → IdP → コールバックでセッション発行 ----

const ssoFailRedirect = (c: { redirect: (u: string) => Response }, message: string) =>
  c.redirect(`/login?error=sso&message=${encodeURIComponent(message)}`);

app.get("/auth/sso/metadata", async (c) => c.body(samlSpMetadataXml(), 200, { "Content-Type": "application/xml; charset=utf-8" }));

app.get("/auth/sso/:slug/start", async (c) => {
  const result = await startSso(c.req.param("slug"), { loginHint: c.req.query("login_hint") || undefined });
  if ("error" in result) return ssoFailRedirect(c, result.error);
  setCookie(c, SSO_STATE_COOKIE, result.stateCookie, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: Math.floor(SSO_STATE_TTL_MS / 1000),
    secure: process.env.NODE_ENV === "production",
  });
  return c.redirect(result.redirectUrl);
});

async function finishSso(c: Context<Env>, form?: Record<string, string | undefined>) {
  const query: Record<string, string | undefined> = { code: c.req.query("code"), state: c.req.query("state"), error: c.req.query("error") };
  const result = await completeSso({ stateCookie: getCookie(c, SSO_STATE_COOKIE), query, form });
  deleteCookie(c, SSO_STATE_COOKIE, { path: "/" });
  if ("error" in result) return ssoFailRedirect(c, result.error);
  // IP 制限（PRO）は SSO ログインにも適用する
  const ipBlock = await loginIpCheck(result.userAccountId, clientIpFromHeaders((n) => c.req.header(n)));
  if (ipBlock) return c.redirect("/login?error=ip");
  const { token, expiresAt } = await createSession(result.userAccountId);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    expires: expiresAt,
    secure: process.env.NODE_ENV === "production",
  });
  return c.redirect("/");
}
app.get("/auth/sso/callback", async (c) => finishSso(c));
app.post("/auth/sso/callback", async (c) => {
  const body = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
  const form: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(body)) if (typeof v === "string") form[k] = v;
  return finishSso(c, form);
});

// ---- Web 会議の人材本人ゲスト参加（PRO版仕様書 §4.8）: 未認証。トークンは hash 照合、面談前後1時間のみ ----

app.get("/meetings/guest/:token", async (c) => {
  const info = await peekGuestMeeting(c.req.param("token"));
  if (!info) return c.json(err("NOT_FOUND"), 404);
  return c.json(info);
});
app.post("/meetings/guest/:token/join", async (c) => {
  const parsed = z.object({ displayName: z.string().max(30).default("") }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await joinMeetingAsGuest(c.req.param("token"), parsed.data.displayName);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// ---- 企業申込（§6.4, §28）: 未認証で受け付ける ----

// 第1段階: 代表メールのみ受け付け、登録用URL（24時間有効）をメールで送る
app.post("/companies/applications/email-verification", async (c) => {
  const parsed = z
    .object({ email: z.string().trim().email() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "メールアドレスを確認してください"), 400);
  // 同じ接続元からの送信依頼は1時間に10回まで（2026-12-27。任意の宛先へメールを送らせる悪用の抑止）
  const ip = clientIpFromHeaders((n) => c.req.header(n));
  const wait = emailVerificationByIp.blockedFor(ip);
  if (wait > 0)
    return c.json(err("RATE_LIMITED", `登録用URLの送信回数が上限に達しました。約${waitMinutes(wait)}分後に再度お試しください`), 429);
  emailVerificationByIp.hit(ip);
  const result = await requestEmailVerificationLink(parsed.data.email);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 登録用URLのトークン検証（第2段階の画面表示時に使用）。無効・期限切れは 404
app.get("/companies/applications/email-verification/:token", async (c) => {
  const v = await getEmailVerificationByToken(c.req.param("token"));
  if (!v) return c.json(err("NOT_FOUND", "登録用URLが無効か期限切れです"), 404);
  return c.json({ ok: true, email: v.email });
});

// 個人事業者の携帯電話番号認証（SMS。2026-12-27 郭指示）: 登録用URLのトークンを持つ申込者だけが使える。
// 認証コードの送信（再送も同じ）
const INVALID_REGISTER_TOKEN = "登録用URLが無効か期限切れです。申込画面からメールアドレスを再送信してください";
app.post("/companies/applications/phone-verification", async (c) => {
  const parsed = z
    .object({ emailVerificationToken: z.string().min(1), phone: z.string().trim().min(1).max(30) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "携帯電話番号を入力してください"), 400);
  const v = await getEmailVerificationByToken(parsed.data.emailVerificationToken.trim());
  if (!v) return c.json(err("VALIDATION_ERROR", INVALID_REGISTER_TOKEN), 400);
  const result = await requestPhoneVerification(v.email, parsed.data.phone);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 認証コードの照合
app.post("/companies/applications/phone-verification/confirm", async (c) => {
  const parsed = z
    .object({
      emailVerificationToken: z.string().min(1),
      phone: z.string().trim().min(1).max(30),
      code: z.string().trim().min(1).max(20),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "認証コード（6桁）を入力してください"), 400);
  const v = await getEmailVerificationByToken(parsed.data.emailVerificationToken.trim());
  if (!v) return c.json(err("VALIDATION_ERROR", INVALID_REGISTER_TOKEN), 400);
  const result = await confirmPhoneVerification(v.email, parsed.data.phone, parsed.data.code);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 第2段階: 残りの項目を受け付けて申込を確定する（メールアドレスはトークンから確定）
app.post("/companies/applications", async (c) => {
  const parsed = z
    .object({
      companyName: z.string().min(1),
      companyType: z.enum(["CORPORATION", "SOLE_PROPRIETOR"]),
      corporateNumber: z.string().optional(),
      mobilePhone: z.string().max(30).optional(), // 個人事業者は必須（SMS 認証済みの番号）
      address: z.string().trim().min(1),
      ownerName: z.string().min(1),
      password: z.string().min(8),
      agreedToTerms: z.boolean(),
      emailVerificationToken: z.string().min(1),
      duplicateWarningConfirmed: z.boolean().optional(),
      // 新規登録時のプラン選択（2026-11-05）。PRO を選ぶと登録と同時に PRO 版の申込を作る（基本版で即時開通、運営の承認で PRO 開始）。
      // TRIAL（お試し PRO 版、2026-12-26）は運営の承認なしで登録と同時に30日間の PRO お試しを開始する
      plan: z.enum(["FREE", "TRIAL", "PRO"]).optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "入力内容を確認してください（パスワードは8文字以上）"), 400);
  const { plan, ...applyInput } = parsed.data;
  if ((plan === "PRO" || plan === "TRIAL") && !isProSignupOpen()) return c.json(err("VALIDATION_ERROR", PRO_SIGNUP_CLOSED_MESSAGE), 400);
  const result = await applyCompany(applyInput);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  // 類似企業あり（社名 or 所在地の片方一致）→ 警告。クライアントは確認の上 duplicateWarningConfirmed で再送する
  if ("duplicateWarning" in result)
    return c.json({ ok: false, duplicateWarning: result.duplicateWarning }, 200);
  const created = result as { companyId: string; ownerMemberId: string; pendingReview: boolean };
  let planRequested = false;
  if (plan === "PRO") {
    const req = await createPlanRequestInternal({ companyId: created.companyId, memberId: created.ownerMemberId, kind: "UPGRADE", source: "REGISTER" });
    planRequested = !("error" in req);
  }
  let trialExpiresAt: Date | null = null;
  if (plan === "TRIAL") {
    const trial = await startRegistrationTrial(created.companyId);
    if (!("error" in trial)) trialExpiresAt = trial.planExpiresAt;
  }
  // pendingReview: 入力内容チェックで運営の確認待ちになった（即時開通していない）
  return c.json(
    { ok: true, companyId: created.companyId, planRequested, trialStarted: trialExpiresAt !== null, trialExpiresAt, pendingReview: created.pendingReview },
    201
  );
});

// ---- 運営承認（運営トークン保護。対象はCSV取込由来のAPPLIED企業のみ。申込フローは自動審査で即時開通）----

const requireAdminToken = async (
  c: { req: { header: (n: string) => string | undefined }; json: (o: object, s: 401 | 429) => Response },
  next: () => Promise<void>
) => {
  const token = process.env.PLATFORM_ADMIN_TOKEN;
  const provided = c.req.header("X-Admin-Token");
  // 運営トークンの総当たり対策（2026-12-27）: 同じ接続元の不一致が続いたら、正しいトークンでも一定時間受け付けない
  const ip = clientIpFromHeaders((n) => c.req.header(n));
  const wait = adminFailByIp.blockedFor(ip);
  if (wait > 0)
    return c.json(err("RATE_LIMITED", `認証の失敗が続いたため一時的に受け付けを停止しています。約${waitMinutes(wait)}分後に再度お試しください`), 429);
  if (!token || !provided || !constantTimeEqual(provided, token)) {
    // トークンを付けてきた不一致だけを数え、監査に残す（トークンの値は記録しない）
    if (provided) {
      const blocked = adminFailByIp.hit(ip);
      await audit({ action: "OperationsAuthFailed", metadata: { ip, ...(blocked ? { rateLimited: true } : {}) } });
    }
    return c.json(err("UNAUTHENTICATED"), 401);
  }
  await next();
};

// 定数時間比較（タイミング攻撃対策 §31）。長さの差異も漏らさないよう SHA-256 の固定長で比較する
function constantTimeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

app.get("/operations/companies", requireAdminToken, async (c) =>
  c.json({ items: await listPendingCompanies() })
);

// 承認して開通（CSV取込由来のAPPLIED企業のみ）。オーナーが登録済みなら承認通知メールを送る。
// パスワード未発行担当者へは、開通後に運営が「初期パスワード再発行（再招待）」で個別発行する。
app.post("/operations/companies/:id/approve", requireAdminToken, async (c) => {
  const result = await approveCompany(c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 承認の却下（CSV取込由来のAPPLIED企業のみ。担当者へ通知して登録データを削除）
app.post("/operations/companies/:id/reject", requireAdminToken, async (c) => {
  const parsed = z
    .object({ reason: z.string().optional() })
    .safeParse(await c.req.json().catch(() => ({})));
  const result = await rejectCompany(
    c.req.param("id"),
    parsed.success ? parsed.data.reason : undefined
  );
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 企業リスト（CSV）一括取込。ヘッダ行の列名で判定（3列: 企業名, 担当者名, メールアドレス も可）。
// 取込企業は承認待ち（APPLIED）で登録され、運営承認まで無効・メール配信なし
app.post("/operations/companies/import", requireAdminToken, async (c) => {
  const parsed = z
    .object({ csv: z.string().min(1).max(20_000_000) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const rows = csvToCompanyRows(parseCsv(parsed.data.csv));
  if (rows.length === 0) return c.json(err("VALIDATION_ERROR", "データ行がありません"), 400);
  const result = await importCompanies(rows);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 全企業一覧と企業情報の修正（取込した不完全データの補完）
app.get("/operations/companies/all", requireAdminToken, async (c) =>
  c.json({ items: await listAllCompanies() })
);

app.put("/operations/companies/:id", requireAdminToken, async (c) => {
  const parsed = z
    .object({
      name: z.string().min(1),
      companyType: z.enum(["CORPORATION", "SOLE_PROPRIETOR"]),
      corporateNumber: z.string().optional(),
      address: z.string().optional(),
      dispatchLicenseNumber: z.string().optional(),
      dispatchLicenseExpiry: z.string().optional(),
      dispatchManagerName: z.string().optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await updateCompanyByOperations(c.req.param("id"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 運営: 利用プランの変更（PRO版仕様書 §2, §9）。TRIAL 付与・PRO 開始・期限・席数・決済方法
app.put("/operations/companies/:id/plan", requireAdminToken, async (c) => {
  const parsed = z
    .object({
      plan: z.enum(["FREE", "TRIAL", "PRO"]),
      planExpiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      planSeats: z.number().int().min(1).optional(),
      paymentMethod: z.enum(["INVOICE", "CARD"]).optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "プランの入力内容を確認してください"), 400);
  const result = await updateCompanyPlanByOperations(c.req.param("id"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 運営: PRO 版の月額請求（PRO版仕様書 §6.1）。月次の一括生成・一覧・入金消込・取消
app.post("/operations/plan-invoices/generate", requireAdminToken, async (c) => {
  const month = c.req.query("month") ?? "";
  const result = await generatePlanInvoices(month);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result, 201);
});
app.get("/operations/plan-invoices", requireAdminToken, async (c) =>
  c.json({ items: await listPlanInvoicesByOperations(c.req.query("month") || undefined) })
);
app.put("/operations/plan-invoices/:id/paid", requireAdminToken, async (c) => {
  const result = await markPlanInvoicePaid(c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.put("/operations/plan-invoices/:id/void", requireAdminToken, async (c) => {
  const result = await voidPlanInvoice(c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 運営: PRO 版の申込・解約申請（2026-11-05）。承認で PRO 開始／当月末を期限に設定、却下は理由必須
app.get("/operations/plan-requests", requireAdminToken, async (c) => {
  const st = c.req.query("status");
  const status = st === "PENDING" || st === "APPROVED" || st === "REJECTED" || st === "WITHDRAWN" ? st : undefined;
  return c.json({ items: await listPlanRequestsByOperations(status) });
});
app.put("/operations/plan-requests/:id/approve", requireAdminToken, async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { note?: unknown };
  const result = await approvePlanRequest(c.req.param("id"), typeof body.note === "string" ? body.note : null);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.put("/operations/plan-requests/:id/reject", requireAdminToken, async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { note?: unknown };
  const result = await rejectPlanRequest(c.req.param("id"), typeof body.note === "string" ? body.note : "");
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 運営: 担当者の2要素認証をリセット（サポート用。PRO版仕様書 §4.11）
app.post("/operations/members/:id/mfa-reset", requireAdminToken, async (c) => {
  const result = await resetMfaByOperations(c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 運営: IP 制限の緊急解除（ロックアウト時。PRO版仕様書 §4.12）
app.put("/operations/companies/:id/security/unlock", requireAdminToken, async (c) => {
  const result = await unlockIpRestrictionByOperations(c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 運営: 企業の無効化／有効化（削除できない企業の利用停止。2026-12-26 郭指示）
app.put("/operations/companies/:id/enabled", requireAdminToken, async (c) => {
  const parsed = z.object({ enabled: z.boolean() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await setCompanyEnabledByOperations(c.req.param("id"), parsed.data.enabled);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 企業の削除（取込ミス等の是正用）。業務データを持つ企業は 409 で拒否
app.delete("/operations/companies/:id", requireAdminToken, async (c) => {
  const result = await deleteCompanyByOperations(c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 運営: 担当者管理（一覧・修正・削除・再招待）。運営権限のためオーナーも操作可
app.get("/operations/companies/:id/members", requireAdminToken, async (c) => {
  const result = await listCompanyMembersByOperations(c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.put("/operations/members/:id", requireAdminToken, async (c) => {
  const parsed = z
    .object({ name: z.string().min(1), email: z.string().email() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await updateMemberByOperations(c.req.param("id"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.delete("/operations/members/:id", requireAdminToken, async (c) => {
  const result = await deleteMemberByOperations(c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.post("/operations/members/:id/promote-owner", requireAdminToken, async (c) => {
  const result = await promoteMemberToOwnerByOperations(c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.post("/operations/members/:id/reinvite", requireAdminToken, async (c) => {
  const result = await reinviteMemberByOperations(c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 運営: メール配信（営業PR・お知らせ）。宛先一覧と一斉送信。
// 1リクエストの宛先は担当者・販促先合計200名まで（UI側で分割送信する）
app.get("/operations/members/all", requireAdminToken, async (c) =>
  c.json(await listAllMembersByOperations())
);

app.post("/operations/mail/broadcast", requireAdminToken, async (c) => {
  const parsed = z
    .object({
      memberIds: z.array(z.string()).max(200).optional(),
      prospectIds: z.array(z.string()).max(200).optional(),
      subject: z.string().min(1).max(200),
      body: z.string().min(1).max(20000),
    })
    .refine(
      (v) => (v.memberIds?.length ?? 0) + (v.prospectIds?.length ?? 0) > 0,
      { message: "宛先を選択してください" }
    )
    .refine((v) => (v.memberIds?.length ?? 0) + (v.prospectIds?.length ?? 0) <= 200, {
      message: "宛先は1リクエスト200名までです",
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await sendBroadcastMailByOperations(parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 運営: 販促先リストの取込（企業CSVと同じ3列/5列フォーマット）・一覧・削除
app.post("/operations/prospects/import", requireAdminToken, async (c) => {
  const parsed = z
    .object({ csv: z.string().min(1).max(20_000_000) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const rows = csvToCompanyRows(parseCsv(parsed.data.csv));
  if (rows.length === 0) return c.json(err("VALIDATION_ERROR", "データ行がありません"), 400);
  return c.json(await importProspects(rows));
});

app.get("/operations/prospects", requireAdminToken, async (c) =>
  c.json(await listProspects())
);

app.delete("/operations/prospects/:id", requireAdminToken, async (c) => {
  const result = await deleteProspect(c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 通報の運営対応（§24）: 全テナントの通報を横断で参照・ステータス更新
// 契約ごとの稼働状況・金額・手数料の監視（テナント横断）
app.get("/operations/contracts", requireAdminToken, async (c) =>
  c.json({ items: await listContractsForOperations() })
);

// 人材の稼働状況の監視（テナント横断）
app.get("/operations/engineers", requireAdminToken, async (c) =>
  c.json({ items: await listEngineersWorkStatusForOperations() })
);

// ---- 用語辞書（スキル・工程・業種の同義語 §19 名寄せ）----
// ---- システムエラーログ（§33 監視。運営コンソール #errors）----

app.get("/operations/errors", requireAdminToken, async (c) => {
  const logs = await prisma.systemErrorLog.findMany({ orderBy: { createdAt: "desc" }, take: 300 });
  const companyIds = [...new Set(logs.flatMap((l) => (l.tenantCompanyId ? [l.tenantCompanyId] : [])))];
  const companies = companyIds.length
    ? await prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true } })
    : [];
  const nameOf = new Map(companies.map((x) => [x.id, x.name]));
  const unacknowledged = await prisma.systemErrorLog.count({ where: { acknowledgedAt: null } });
  return c.json({
    unacknowledged,
    items: logs.map((l) => ({
      id: l.id,
      source: l.source,
      message: l.message,
      detail: l.detail,
      tenantCompanyId: l.tenantCompanyId,
      tenantCompanyName: l.tenantCompanyId ? (nameOf.get(l.tenantCompanyId) ?? null) : null,
      targetType: l.targetType,
      targetId: l.targetId,
      notifiedAt: l.notifiedAt,
      acknowledgedAt: l.acknowledgedAt,
      createdAt: l.createdAt,
    })),
  });
});

// 確認済みにする（ids 省略時は未確認の全件）
app.post("/operations/errors/acknowledge", requireAdminToken, async (c) => {
  const body = z
    .object({ ids: z.array(z.string()).max(1000).optional() })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!body.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await prisma.systemErrorLog.updateMany({
    where: { acknowledgedAt: null, ...(body.data.ids ? { id: { in: body.data.ids } } : {}) },
    data: { acknowledgedAt: new Date() },
  });
  return c.json({ count: result.count });
});

app.get("/operations/skill-aliases", requireAdminToken, async (c) =>
  c.json({ items: await prisma.skillAlias.findMany({ orderBy: { createdAt: "desc" } }) })
);

app.post("/operations/skill-aliases", requireAdminToken, async (c) => {
  const parsed = z
    .object({ alias: z.string().min(1), canonical: z.string().min(1) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "表記と正規形を入力してください"), 400);
  try {
    const created = await prisma.skillAlias.create({
      data: { alias: parsed.data.alias.trim(), canonical: parsed.data.canonical.trim() },
    });
    return c.json(created, 201);
  } catch {
    return c.json(err("DUPLICATE_ENTRY", "同じ表記が登録済みです"), 409);
  }
});

// 正規形の手動修正（LLM自動登録分の是正に使う）
app.put("/operations/skill-aliases/:id", requireAdminToken, async (c) => {
  const parsed = z
    .object({ canonical: z.string().min(1) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "正規形を入力してください"), 400);
  const updated = await prisma.skillAlias
    .update({ where: { id: c.req.param("id") }, data: { canonical: parsed.data.canonical.trim() } })
    .catch(() => null);
  if (!updated) return c.json(err("NOT_FOUND"), 404);
  return c.json(updated);
});

app.delete("/operations/skill-aliases/:id", requireAdminToken, async (c) => {
  await prisma.skillAlias.delete({ where: { id: c.req.param("id") } }).catch(() => null);
  return c.json({ ok: true });
});

// お問合せ（運営側）: 一覧・対応状況の更新・スレッド回答
app.get("/operations/inquiries", requireAdminToken, async (c) => {
  // PRO 版からの問合せ（priority）を先頭に表示する（PRO版仕様書 §4.5）
  const inquiries = await prisma.inquiry.findMany({
    include: { messages: { orderBy: { createdAt: "asc" } } },
    orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
    take: 200,
  });
  const companies = await prisma.company.findMany({
    where: { id: { in: inquiries.map((q) => q.tenantCompanyId) } },
    select: { id: true, name: true },
  });
  const nameById = new Map(companies.map((co) => [co.id, co.name]));
  return c.json({
    items: inquiries.map((q) => ({ ...q, companyName: nameById.get(q.tenantCompanyId) ?? "?" })),
  });
});

// 運営からのスレッド回答。回答すると状態は「対応中（REVIEWING）」になり、問い合わせ者へメール通知する
app.post("/operations/inquiries/:id/messages", requireAdminToken, async (c) => {
  const parsed = z
    .object({ body: z.string().min(1).max(5000) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const inquiry = await prisma.inquiry.findUnique({ where: { id: c.req.param("id") } });
  if (!inquiry) return c.json(err("NOT_FOUND"), 404);
  const message = await prisma.inquiryMessage.create({
    data: { inquiryId: inquiry.id, fromOperator: true, body: parsed.data.body },
  });
  if (inquiry.status === "OPEN")
    await prisma.inquiry.update({ where: { id: inquiry.id }, data: { status: "REVIEWING" } });
  else await prisma.inquiry.update({ where: { id: inquiry.id }, data: {} }); // updatedAt 更新
  await audit({
    tenantCompanyId: inquiry.tenantCompanyId,
    action: "InquiryReplied",
    targetType: "Inquiry",
    targetId: inquiry.id,
    metadata: { fromOperator: true },
  });
  // 問い合わせ担当者へメール通知（担当者が特定できない場合は送らない）
  if (inquiry.memberId) {
    const member = await prisma.companyMember.findUnique({
      where: { id: inquiry.memberId },
      include: { userAccount: { select: { email: true } } },
    });
    const to = member?.userAccount?.email;
    if (to) {
      await sendMail({
        to,
        subject: `【SES DirectMatch】お問合せ ${inquiry.code} への回答が届きました`,
        body: `お問合せ ${inquiry.code}（${inquiry.category}）に運営からの回答が届きました。\n\n${parsed.data.body}\n\n続きはお問合せページからご確認ください: ${appBaseUrl()}/support`,
      });
    }
  }
  return c.json(message, 201);
});

app.post("/operations/inquiries/:id/status", requireAdminToken, async (c) => {
  const parsed = z
    .object({ status: z.enum(["REVIEWING", "RESOLVED"]) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const inquiry = await prisma.inquiry.findUnique({ where: { id: c.req.param("id") } });
  if (!inquiry) return c.json(err("NOT_FOUND"), 404);
  await prisma.inquiry.update({ where: { id: inquiry.id }, data: { status: parsed.data.status } });
  await audit({
    tenantCompanyId: inquiry.tenantCompanyId,
    action: "InquiryStatusUpdated",
    targetType: "Inquiry",
    targetId: inquiry.id,
    metadata: { status: parsed.data.status },
  });
  return c.json({ ok: true });
});

app.get("/operations/reports", requireAdminToken, async (c) => {
  const reports = await prisma.report.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
  const companies = await prisma.company.findMany({
    where: { id: { in: reports.map((r) => r.tenantCompanyId) } },
    select: { id: true, name: true },
  });
  const nameById = new Map(companies.map((co) => [co.id, co.name]));
  return c.json({
    items: reports.map((r) => ({ ...r, reporterCompanyName: nameById.get(r.tenantCompanyId) ?? "?" })),
  });
});

app.post("/operations/reports/:id/status", requireAdminToken, async (c) => {
  const parsed = z
    .object({ status: z.enum(["REVIEWING", "RESOLVED"]) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const report = await prisma.report.findUnique({ where: { id: c.req.param("id") } });
  if (!report) return c.json(err("NOT_FOUND"), 404);
  await prisma.report.update({ where: { id: report.id }, data: { status: parsed.data.status } });
  await audit({
    tenantCompanyId: report.tenantCompanyId,
    action: "ReportStatusUpdated",
    targetType: "Report",
    targetId: report.id,
    metadata: { status: parsed.data.status },
  });
  return c.json({ ok: true });
});

// ---- 認証 ----

app.post("/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ email: z.string().email(), password: z.string() }).safeParse(body);
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);

  // 試行回数の制限（2026-12-27）: 失敗が続いた接続元・メールアドレスは、正しいパスワードでも一定時間受け付けない
  const loginIp = clientIpFromHeaders((n) => c.req.header(n));
  const emailKey = parsed.data.email.toLowerCase();
  const loginWait = Math.max(loginFailByIp.blockedFor(loginIp), loginFailByEmail.blockedFor(emailKey));
  if (loginWait > 0)
    return c.json(err("RATE_LIMITED", `ログインの失敗が続いたため一時的に受け付けを停止しています。約${waitMinutes(loginWait)}分後に再度お試しください`), 429);

  const account = await prisma.userAccount.findUnique({ where: { email: parsed.data.email } });
  if (!account || !(await verifyPassword(parsed.data.password, account.passwordHash))) {
    const blockedIp = loginFailByIp.hit(loginIp);
    const blockedEmail = loginFailByEmail.hit(emailKey);
    await audit({
      action: "LoginFailed",
      metadata: { email: parsed.data.email, ip: loginIp, ...(blockedIp || blockedEmail ? { rateLimited: blockedIp ? "ip" : "email" } : {}) },
    });
    return c.json(err("UNAUTHENTICATED", "メールアドレスまたはパスワードが違います"), 401);
  }
  loginFailByEmail.reset(emailKey);
  // 承認待ち（CSV取込由来）・停止中の企業はログイン不可（§6.4）
  const membership = await prisma.companyMember.findFirst({
    where: { userAccountId: account.id, status: "ACTIVE" },
    include: { company: true },
  });
  if (membership?.company.status === "APPLIED")
    return c.json(err("FORBIDDEN", "運営の承認待ちです。開通までお待ちください"), 403);
  if (!membership || membership.company.status !== "ACTIVE")
    return c.json(err("FORBIDDEN", "有効な企業所属がありません"), 403);
  // IP 制限（PRO版仕様書 §4.12）: 許可外からはログインできない
  const ipBlock = await loginIpCheck(account.id, clientIpFromHeaders((n) => c.req.header(n)));
  if (ipBlock) return c.json(err("IP_NOT_ALLOWED", ipBlock), 403);
  // SSO 必須化（§4.13）: 代表（OWNER）以外はパスワードログイン不可
  const sso = await ssoRequirementFor(membership.companyId, membership.id);
  if (sso) return c.json({ error: { code: "SSO_REQUIRED", message: "貴社は SSO ログインが必須です", ssoSlug: sso.slug } }, 403);
  // 2要素認証が有効なアカウントはコード入力（第2段階）を要求する（PRO版仕様書 §4.11）
  const mfa = await prisma.userMfa.findUnique({ where: { userAccountId: account.id }, select: { enabledAt: true } });
  if (mfa?.enabledAt) {
    const challengeId = await createMfaChallenge(account.id);
    return c.json({ ok: false, mfaRequired: true, challengeId });
  }
  const { token, expiresAt } = await createSession(account.id);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    expires: expiresAt,
    secure: process.env.NODE_ENV === "production", // 本番はHTTPS必須
  });
  await audit({ actorUserId: account.id, action: "LoginSucceeded", metadata: { ip: loginIp } });
  return c.json({ ok: true });
});

// ログインの第2段階: 認証アプリのコードまたはバックアップコード
app.post("/auth/login/mfa", async (c) => {
  const parsed = z
    .object({ challengeId: z.string().min(1), code: z.string().min(6).max(12) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const mfaIp = clientIpFromHeaders((n) => c.req.header(n));
  const mfaWait = loginFailByIp.blockedFor(mfaIp);
  if (mfaWait > 0)
    return c.json(err("RATE_LIMITED", `ログインの失敗が続いたため一時的に受け付けを停止しています。約${waitMinutes(mfaWait)}分後に再度お試しください`), 429);
  const userAccountId = await consumeMfaChallenge(parsed.data.challengeId, parsed.data.code);
  if (!userAccountId) {
    loginFailByIp.hit(mfaIp);
    await audit({ action: "LoginFailed", metadata: { reason: "mfa", ip: mfaIp } });
    return c.json(err("UNAUTHENTICATED", "コードが一致しないか、有効期限が切れています。最初からやり直してください"), 401);
  }
  const ipBlock = await loginIpCheck(userAccountId, clientIpFromHeaders((n) => c.req.header(n)));
  if (ipBlock) return c.json(err("IP_NOT_ALLOWED", ipBlock), 403);
  const { token, expiresAt } = await createSession(userAccountId);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    expires: expiresAt,
    secure: process.env.NODE_ENV === "production",
  });
  await audit({ actorUserId: userAccountId, action: "LoginSucceeded", metadata: { mfa: true, ip: mfaIp } });
  return c.json({ ok: true });
});

// ログイン時の IP 制限判定（企業が PRO かつ許可リストあり）。拒否ならメッセージを返す
async function loginIpCheck(userAccountId: string, ip: string): Promise<string | null> {
  const member = await prisma.companyMember.findFirst({
    where: { userAccountId, status: "ACTIVE" },
    include: { company: { include: { securitySettings: { select: { ipAllowList: true } } } } },
  });
  if (!member) return null;
  const list = effectiveIpAllowList(effectivePlan(member.company), member.company.securitySettings);
  if (isIpAllowed(ip, list)) return null;
  await audit({ tenantCompanyId: member.companyId, action: "LoginBlockedByIp", metadata: { ip } });
  return `この接続元（${ip}）からのログインは許可されていません（貴社の IP アドレス制限）`;
}

// SSO 必須化の判定（PRO・設定 ON・代表以外）。該当なら SSO 識別子を返す
async function ssoRequirementFor(companyId: string, memberId: string): Promise<{ slug: string } | null> {
  const s = await prisma.companySecuritySettings.findUnique({ where: { companyId }, include: { company: true } });
  if (!s?.ssoRequired || s.ssoProvider === "NONE" || !s.ssoSlug) return null;
  if (!hasFeature(s.company, "sso")) return null;
  const owner = await prisma.companyMemberRole.findFirst({ where: { memberId, role: "OWNER" } });
  return owner ? null : { slug: s.ssoSlug };
}

app.post("/auth/logout", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await destroySession(token);
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

// ---- 新着メールのワンクリック停止（未認証。メール内の署名付きリンクで本人のものと確認する）----
// GET は確認画面用の情報のみ（メールソフトのリンク先読みで停止されないよう、停止は POST で行う）

app.get("/alerts/stop", async (c) => {
  const info = await peekStopToken(c.req.query("token"));
  if (!info) return c.json(err("NOT_FOUND", "リンクが無効です"), 404);
  return c.json(info);
});

app.post("/alerts/stop", async (c) => {
  const parsed = z.object({ token: z.string().min(1).max(500) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await stopNewArrivalMailByToken(parsed.data.token);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// ---- 認証ミドルウェア: 企業IDは認証情報から確定する（§31）----

app.use("*", async (c, next) => {
  // APIトークン（PAT）認証: Authorization: Bearer ses_pat_...（ローカルサーバ等の機械連携）。
  // 実効権限はスコープとメンバー本人の権限の積集合（requirePermission で判定）
  const authorization = c.req.header("Authorization");
  if (authorization?.startsWith("Bearer ")) {
    const resolved = await resolveApiToken(authorization.slice("Bearer ".length));
    if (!resolved) return c.json(err("UNAUTHENTICATED", "APIトークンが無効です"), 401);
    const ip = clientIpFromHeaders((n) => c.req.header(n));
    if (!isIpAllowed(ip, resolved.auth.ipAllowList))
      return c.json(err("IP_NOT_ALLOWED", `この接続元（${ip}）からの API 呼び出しは許可されていません（貴社の IP アドレス制限）`), 403);
    c.set("auth", resolved.auth);
    c.set("tokenPermissions", resolved.tokenPermissions);
    return next();
  }
  const auth = await resolveSession(getCookie(c, SESSION_COOKIE));
  if (!auth) return c.json(err("UNAUTHENTICATED"), 401);
  // IP 制限（PRO版仕様書 §4.12）: 既存セッションも次回要求から拒否する（ログアウトは許可）
  {
    const ip = clientIpFromHeaders((n) => c.req.header(n));
    const path = new URL(c.req.url).pathname;
    if (path !== "/api/v1/auth/logout" && !isIpAllowed(ip, auth.ipAllowList))
      return c.json(err("IP_NOT_ALLOWED", `この接続元（${ip}）からの操作は許可されていません（貴社の IP アドレス制限）`), 403);
  }
  c.set("auth", auth);
  // 企業が2要素認証を必須化しているのに未設定なら、設定とログアウト以外は拒否（PRO版仕様書 §4.11）
  if (auth.mfaRequired && !auth.mfaEnabled) {
    const path = new URL(c.req.url).pathname;
    if (!path.startsWith("/api/v1/auth/mfa") && path !== "/api/v1/auth/logout")
      return c.json(err("MFA_REQUIRED", "貴社は2要素認証を必須にしています。設定を完了してください"), 403);
  }
  await next();
});

// セッション認証のみ（API トークンでは2要素の設定をさせない）
const sessionOnly = async (
  c: { get(k: "tokenPermissions"): Permission[] | undefined; json: (o: object, s: 403) => Response },
  next: () => Promise<void>
) => {
  if (c.get("tokenPermissions")) return c.json(err("FORBIDDEN", "APIトークンでは2要素認証を設定できません"), 403);
  await next();
};

// ---- 2要素認証（本人設定。基本版にも提供）----

app.get("/auth/mfa", async (c) => c.json(await getMfaStatus(c.get("auth").userAccountId)));
app.post("/auth/mfa/setup", sessionOnly, async (c) => {
  const result = await beginMfaSetup(c.get("auth"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.post("/auth/mfa/verify", sessionOnly, async (c) => {
  const parsed = z.object({ code: z.string().min(6).max(12) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await enableMfa(c.get("auth"), parsed.data.code);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.delete("/auth/mfa", sessionOnly, async (c) => {
  const parsed = z.object({ code: z.string().min(6).max(12) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await disableMfa(c.get("auth"), parsed.data.code);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

const requirePermission =
  (permission: Permission) =>
  async (
    c: {
      get(k: "auth"): AuthContext;
      get(k: "tokenPermissions"): Permission[] | undefined;
      json: (o: object, s: 403) => Response;
    },
    next: () => Promise<void>
  ) => {
    if (!hasPermission(c.get("auth").roles, permission)) {
      return c.json(err("FORBIDDEN", `権限がありません: ${permission}`), 403);
    }
    // PAT認証はスコープ外の操作を拒否する（漏えい時の被害を取込・登録に限定 §4.1）
    const tokenPermissions = c.get("tokenPermissions");
    if (tokenPermissions && !tokenPermissions.includes(permission)) {
      return c.json(err("FORBIDDEN", `APIトークンのスコープ外の操作です: ${permission}`), 403);
    }
    await next();
  };

// PRO 限定機能のゲート（PRO版仕様書 §5）。プラン外は 403 PLAN_REQUIRED。
// 判定はサーバ側（hasFeature）に集約し、画面側の出し分けだけに頼らない
const requireFeature =
  (feature: ProFeature) =>
  async (c: { get(k: "auth"): AuthContext; json: (o: object, s: 403) => Response }, next: () => Promise<void>) => {
    if (!hasFeature(c.get("auth"), feature)) return c.json(err("PLAN_REQUIRED", PLAN_REQUIRED_MESSAGE), 403);
    await next();
  };

// 自社の利用プラン（企業コンソール表示用。変更は運営のみ）
app.get("/company/plan", async (c) => c.json(await getOwnPlan(c.get("auth"))));

// ---- PRO 版の請求書（企業側の閲覧。PRO版仕様書 §6.1）----

app.get("/plan-invoices", requirePermission("billing.read"), async (c) =>
  c.json({ items: await listOwnPlanInvoices(c.get("auth")) })
);
app.get("/plan-invoices/:id", requirePermission("billing.read"), async (c) => {
  const inv = await getOwnPlanInvoice(c.get("auth"), c.req.param("id"));
  if (!inv) return c.json(err("NOT_FOUND"), 404);
  return c.json(inv);
});

// ---- 一斉スカウト・AI 下書き・反応率（PRO版仕様書 §4.6）----

app.post("/scouts/bulk", requireFeature("bulk_scout"), requirePermission("entry.submit"), async (c) => {
  const parsed = z
    .object({
      projectId: z.string().min(1),
      engineerIds: z.array(z.string().min(1)).min(1).max(MAX_SCOUTS_PER_REQUEST),
      body: z.string().min(1).max(4000),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success)
    return c.json(err("VALIDATION_ERROR", `案件・人材（1〜${MAX_SCOUTS_PER_REQUEST}名）・スカウト文を確認してください`), 400);
  const result = await createBulkScout(c.get("auth"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result, 201);
});

app.post("/scouts/draft", requireFeature("bulk_scout"), requirePermission("entry.submit"), async (c) => {
  const parsed = z
    .object({ projectId: z.string().min(1), engineerIds: z.array(z.string()).max(MAX_SCOUTS_PER_REQUEST).default([]) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await draftScoutMessage(c.get("auth"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.get("/scouts/batches", requireFeature("bulk_scout"), requirePermission("entry.read"), async (c) =>
  c.json({ items: await listScoutBatches(c.get("auth")) })
);
app.get("/scouts/batches/:id", requireFeature("bulk_scout"), requirePermission("entry.read"), async (c) => {
  const b = await getScoutBatch(c.get("auth"), c.req.param("id"));
  if (!b) return c.json(err("NOT_FOUND"), 404);
  return c.json(b);
});

// ---- スキルシート再生成（PRO版仕様書 §4.7）----

const templateSchema = z.object({
  name: z.string().min(1).max(50),
  title: z.string().min(1).max(50),
  showCompanyName: z.boolean(),
  footerNote: z.string().max(500),
  sections: z
    .object({
      summary: z.boolean().optional(),
      skills: z.boolean().optional(),
      processes: z.boolean().optional(),
      roles: z.boolean().optional(),
      industries: z.boolean().optional(),
      conditions: z.boolean().optional(),
    })
    .default({}),
});

app.get("/skill-sheet-templates", requireFeature("skill_sheet_render"), async (c) =>
  c.json({ items: await listSheetTemplates(c.get("auth")) })
);
app.post("/skill-sheet-templates", requireFeature("skill_sheet_render"), requirePermission("engineer.create"), async (c) => {
  const parsed = templateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "テンプレートの内容を確認してください"), 400);
  const result = await createSheetTemplate(c.get("auth"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result, 201);
});
app.put("/skill-sheet-templates/:id", requireFeature("skill_sheet_render"), requirePermission("engineer.create"), async (c) => {
  const parsed = templateSchema.partial().safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await updateSheetTemplate(c.get("auth"), c.req.param("id"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.delete("/skill-sheet-templates/:id", requireFeature("skill_sheet_render"), requirePermission("engineer.create"), async (c) => {
  const result = await deleteSheetTemplate(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// Excel 出力（印刷用 HTML は /engineers/:id/sheet 画面）。実名版の可否はサービス側で判定する
app.get("/engineers/:id/skill-sheet/export", requireFeature("skill_sheet_render"), requirePermission("engineer.read.masked"), async (c) => {
  const q = z
    .object({ mode: z.enum(["anonymous", "named"]).default("anonymous"), template: z.string().min(1).default("standard") })
    .safeParse({ mode: c.req.query("mode") || undefined, template: c.req.query("template") || undefined });
  if (!q.success) return c.json(err("VALIDATION_ERROR"), 400);
  const model = await buildSkillSheet(c.get("auth"), c.req.param("id"), { mode: q.data.mode, templateId: q.data.template, format: "xlsx" });
  const er = svcError(model);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  const buf = renderXlsx(model as SheetModel);
  const code = (model as SheetModel).engineer.code;
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="skillsheet_${code}_${q.data.mode}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
});

// ---- Slack/Teams Webhook（PRO版仕様書 §4.9）----

const webhookSchema = z.object({
  name: z.string().min(1).max(50),
  url: z.string().url().max(500),
  provider: z.enum(["SLACK", "TEAMS", "GENERIC"]),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1),
});

app.get("/webhooks", requireFeature("webhook_notify"), requirePermission("company.manage"), async (c) =>
  c.json({ items: await listWebhooks(c.get("auth")), events: WEBHOOK_EVENTS })
);
app.post("/webhooks", requireFeature("webhook_notify"), requirePermission("company.manage"), async (c) => {
  const parsed = webhookSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "名前・URL（https）・種別・イベントを確認してください"), 400);
  const result = await createWebhook(c.get("auth"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result, 201);
});
app.put("/webhooks/:id", requireFeature("webhook_notify"), requirePermission("company.manage"), async (c) => {
  const parsed = webhookSchema.partial().extend({ resume: z.boolean().optional() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await updateWebhook(c.get("auth"), c.req.param("id"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.delete("/webhooks/:id", requireFeature("webhook_notify"), requirePermission("company.manage"), async (c) => {
  const result = await deleteWebhook(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.post("/webhooks/:id/test", requireFeature("webhook_notify"), requirePermission("company.manage"), async (c) => {
  const result = await testWebhook(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// ---- Web 会議（PRO版仕様書 §4.8）: 作成・無効化・参加は両社の当事者。基本版同士は40分制限（2026-11-09 郭指示） ----

// 面談の変更（日時・方法・メモ。2026-11-06）。方法を Web 会議（組込み）へ変えた場合は会議室も作成する（PRO 側のみ）
app.put("/interviews/:id", requirePermission("interview.manage"), async (c) => {
  const parsed = z
    .object({ scheduledAt: z.string().optional(), method: z.string().optional(), note: z.string().nullable().optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await rescheduleInterview(c.get("auth"), c.req.param("id"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  const iv = result.interview!;
  if (parsed.data.method === "Web会議（組込み）" && iv.meetingProvider !== "JITSI") {
    const m = await createMeeting(c.get("auth"), iv.id);
    const me = svcError(m);
    if (me) return c.json({ ...iv, meetingError: me.message ?? me.code });
    return c.json({ ...iv, meeting: m });
  }
  return c.json(iv);
});

app.post("/interviews/:id/meeting", requirePermission("interview.manage"), async (c) => {
  const result = await createMeeting(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result, 201);
});
app.delete("/interviews/:id/meeting", requirePermission("interview.manage"), async (c) => {
  const result = await revokeMeeting(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
// ---- 一般の Web 会議（商談に紐づかない会議室。2026-11-07 郭指示）: 作成・変更・取消・URL 再表示は interview.manage、参加は自社の entry.read。基本版は40分制限（2026-11-09） ----
const meetingRoomBody = z.object({ title: z.string().max(100).optional(), scheduledAt: z.string().optional(), note: z.string().max(500).nullable().optional() });
app.get("/meetings/rooms", requirePermission("entry.read"), async (c) => c.json({ items: await listMeetingRooms(c.get("auth")) }));
app.post("/meetings/rooms", requirePermission("interview.manage"), async (c) => {
  const parsed = meetingRoomBody.required({ title: true, scheduledAt: true }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await createMeetingRoom(c.get("auth"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result, 201);
});
app.put("/meetings/rooms/:id", requirePermission("interview.manage"), async (c) => {
  const parsed = meetingRoomBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await updateMeetingRoom(c.get("auth"), c.req.param("id"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
// 取消（状態を CANCELLED にして共有 URL を無効化。レコードは残る）
app.post("/meetings/rooms/:id/cancel", requirePermission("interview.manage"), async (c) => {
  const result = await cancelMeetingRoom(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
// 削除（レコードごと消す。2026-11-09 郭指示）
app.delete("/meetings/rooms/:id", requirePermission("interview.manage"), async (c) => {
  const result = await deleteMeetingRoom(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.get("/meetings/rooms/:id/guest-url", requirePermission("interview.manage"), async (c) => {
  const result = await getMeetingRoomGuestUrl(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.get("/meetings/rooms/:id/token", requirePermission("entry.read"), async (c) => {
  const result = await joinMeetingRoom(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.get("/interviews/:id/meeting/token", requirePermission("entry.read"), async (c) => {
  const result = await joinMeeting(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// ---- 分析・エクスポート（PRO版仕様書 §4.4）----

const monthsParam = (v: string | undefined) => {
  const n = parseInt(v ?? "3");
  return [1, 3, 6, 12].includes(n) ? n : 3;
};

app.get("/analytics/funnel", requireFeature("analytics_export"), requirePermission("dashboard.read"), async (c) => {
  const range = rangeOfMonths(monthsParam(c.req.query("months")));
  const auth = c.get("auth");
  const [funnel, response] = await Promise.all([getFunnel(auth, range), getResponseStats(auth, range)]);
  return c.json({ range, funnel, response });
});

app.get("/analytics/market-rates", requireFeature("analytics_export"), requirePermission("dashboard.read"), async (c) =>
  c.json(await getMarketRates())
);

app.get("/analytics/export", requireFeature("analytics_export"), async (c) => {
  const kind = z.enum(["projects", "engineers", "entries"]).safeParse(c.req.query("kind"));
  if (!kind.success) return c.json(err("VALIDATION_ERROR", "kind が不正です"), 400);
  const auth = c.get("auth");
  // 種別ごとの閲覧権限（人材の氏名・実額は engineer.read.pii を持つ場合のみ serializer が返す）
  const needed: Permission = kind.data === "projects" ? "project.read" : kind.data === "engineers" ? "engineer.read.masked" : "entry.read";
  if (!hasPermission(auth.roles, needed)) return c.json(err("FORBIDDEN", `権限がありません: ${needed}`), 403);
  const { filename, csv } = await exportCsv(auth, kind.data);
  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
});

// ---- 企業のセキュリティ設定（2要素必須化は PRO）----

app.get("/company/security", requirePermission("company.manage"), async (c) => {
  const auth = c.get("auth");
  const [mfa, overview] = await Promise.all([getSecuritySettings(auth), getSecurityOverview(auth, clientIpFromHeaders((n) => c.req.header(n)))]);
  return c.json({ ...mfa, ...overview });
});
app.put("/company/security", requirePermission("company.manage"), async (c) => {
  const parsed = z.object({ mfaRequired: z.boolean() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await setMfaRequired(c.get("auth"), parsed.data.mfaRequired);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
// IP 制限（PRO版仕様書 §4.12）。空配列で解除
app.put("/company/security/ip", requirePermission("company.manage"), async (c) => {
  const parsed = z.object({ ipAllowList: z.array(z.string().max(64)).max(50) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await setIpAllowList(c.get("auth"), parsed.data.ipAllowList, clientIpFromHeaders((n) => c.req.header(n)));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
// SSO 設定（§4.13）
// 会社マイページ「プラン」: PRO 版の申込・解約申請（2026-11-05）。閲覧は billing.read、申請は billing.manage
app.get("/company/plan-requests", requirePermission("billing.read"), async (c) =>
  c.json({ items: await listOwnPlanRequests(c.get("auth")) })
);
app.post("/company/plan-requests", requirePermission("billing.manage"), async (c) => {
  const parsed = z
    .object({ kind: z.enum(["UPGRADE", "CANCEL"]), note: z.string().max(1000).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "申請内容を確認してください"), 400);
  const result = await createPlanRequest(c.get("auth"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result, 201);
});
app.post("/company/plan-requests/:id/withdraw", requirePermission("billing.manage"), async (c) => {
  const result = await withdrawPlanRequest(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.put("/company/security/sso", requirePermission("company.manage"), async (c) => {
  const parsed = z
    .object({
      provider: z.enum(["NONE", "OIDC", "SAML"]),
      slug: z.string().max(40).nullable().optional(),
      required: z.boolean().optional(),
      oidc: z.object({ issuer: z.string().max(300), clientId: z.string().max(300), clientSecret: z.string().max(500).optional() }).optional(),
      saml: z.object({ entryPoint: z.string().max(500), idpCert: z.string().max(10000), idpIssuer: z.string().max(300).optional() }).optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "SSO 設定の入力内容を確認してください"), 400);
  const result = await setSsoSettings(c.get("auth"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// ---- カード決済（PRO版仕様書 §4.15）: Checkout／Customer Portal。billing.manage ----

app.get("/billing/card", requirePermission("billing.read"), async (c) => c.json(await getCardBillingStatus(c.get("auth").companyId)));
app.post("/billing/checkout", requirePermission("billing.manage"), async (c) => {
  const parsed = z.object({ cycle: z.enum(["MONTHLY"]).default("MONTHLY") }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await createCheckoutSession(c.get("auth"), parsed.data.cycle);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.get("/billing/portal", requirePermission("billing.manage"), async (c) => {
  const result = await createPortalSession(c.get("auth"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// ---- 保存検索と新着アラート（PRO版仕様書 §4.3）----

// ---- 新着メールの受信設定（担当者本人。基本版にも提供）----

app.get("/company/new-arrival-mail", async (c) => c.json(await getNewArrivalMailSetting(c.get("auth"))));

app.put("/company/new-arrival-mail", async (c) => {
  const parsed = z
    .object({
      enabled: z.boolean(),
      projectEnabled: z.boolean().optional(),
      engineerEnabled: z.boolean().optional(),
      projectCriteria: searchCriteriaSchema.optional(),
      engineerCriteria: searchCriteriaSchema.optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "条件の入力内容を確認してください"), 400);
  return c.json(await updateNewArrivalMailSetting(c.get("auth"), parsed.data));
});

app.get("/saved-searches", requireFeature("saved_search_alert"), async (c) => {
  const kind = z.enum(["PROJECT", "ENGINEER"]).optional().safeParse(c.req.query("kind") || undefined);
  if (!kind.success) return c.json(err("VALIDATION_ERROR", "kind が不正です"), 400);
  return c.json({ items: await listSavedSearches(c.get("auth"), kind.data) });
});

app.post("/saved-searches", requireFeature("saved_search_alert"), async (c) => {
  const parsed = z
    .object({
      kind: z.enum(["PROJECT", "ENGINEER"]),
      name: z.string().min(1).max(100),
      criteria: searchCriteriaSchema,
      notify: z.enum(["IMMEDIATE", "DAILY", "OFF"]).optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "保存する条件の内容を確認してください"), 400);
  const result = await createSavedSearch(c.get("auth"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result, 201);
});

app.put("/saved-searches/:id", requireFeature("saved_search_alert"), async (c) => {
  const parsed = z
    .object({
      name: z.string().min(1).max(100).optional(),
      notify: z.enum(["IMMEDIATE", "DAILY", "OFF"]).optional(),
      criteria: searchCriteriaSchema.optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await updateSavedSearch(c.get("auth"), c.req.param("id"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.delete("/saved-searches/:id", requireFeature("saved_search_alert"), async (c) => {
  const result = await deleteSavedSearch(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// ---- APIトークン（PAT §4.1: ローカルサーバ等の機械連携）----
// トークンの発行・管理はセッション認証のみ（PATでPATを管理させない）

const requireSessionAuth = async (
  c: { get(k: "tokenPermissions"): Permission[] | undefined; json: (o: object, s: 403) => Response },
  next: () => Promise<void>
) => {
  if (c.get("tokenPermissions"))
    return c.json(err("FORBIDDEN", "APIトークンではトークン管理はできません"), 403);
  await next();
};

app.post("/api-tokens", requireSessionAuth, async (c) => {
  const parsed = z
    .object({
      name: z.string().min(1).max(100),
      scope: z.enum(Object.keys(TOKEN_SCOPES) as [string, ...string[]]),
      expiresInDays: z.union([z.literal(90), z.literal(365), z.null()]).default(365),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "name / scope が必要です"), 400);
  const result = await issueApiToken(c.get("auth"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result, 201);
});

app.get("/api-tokens", requireSessionAuth, async (c) => c.json(await listApiTokens(c.get("auth"))));

app.delete("/api-tokens/:id", requireSessionAuth, async (c) => {
  const result = await revokeApiToken(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// ---- ダッシュボード ----

app.get("/company/dashboard", requirePermission("dashboard.read"), async (c) =>
  c.json(await getDashboard(c.get("auth")))
);

// ---- 企業情報（オーナー・管理者による自社情報の修正）----

app.put("/company/profile", requirePermission("company.manage"), async (c) => {
  const parsed = z
    .object({
      name: z.string().min(1),
      companyType: z.enum(["CORPORATION", "SOLE_PROPRIETOR"]),
      corporateNumber: z.string().optional(),
      address: z.string().optional(),
      dispatchLicenseNumber: z.string().optional(),
      dispatchLicenseExpiry: z.string().optional(),
      dispatchManagerName: z.string().optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await updateOwnCompany(c.get("auth"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// ---- 担当者管理（§7, §28）----

app.post("/company/members/invitations", requirePermission("member.manage"), async (c) => {
  const parsed = z
    .object({
      email: z.string().email(),
      name: z.string().min(1),
      roles: z.array(z.string()).min(1),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await inviteMember(c.get("auth"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result, 201);
});

app.put("/company/members/:id/roles", requirePermission("member.manage"), async (c) => {
  const parsed = z
    .object({ roles: z.array(z.string()).min(1) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await updateMemberRoles(c.get("auth"), c.req.param("id"), parsed.data.roles);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.post("/company/members/:id/suspend", requirePermission("member.manage"), async (c) => {
  const result = await suspendMember(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.put("/company/members/:id", requirePermission("member.manage"), async (c) => {
  const parsed = z
    .object({ name: z.string().min(1), email: z.string().email() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await updateMemberProfile(c.get("auth"), c.req.param("id"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.post("/company/members/:id/reinvite", requirePermission("member.manage"), async (c) => {
  const result = await reinviteMember(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.delete("/company/members/:id", requirePermission("member.manage"), async (c) => {
  const result = await deleteMember(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.get("/me", async (c) => {
  const auth = c.get("auth");
  return c.json({
    userName: auth.userName,
    email: auth.email,
    companyName: auth.companyName,
    roles: auth.roles,
  });
});

// ---- 人材 ----

app.get("/engineers", requirePermission("engineer.read.masked"), async (c) => {
  const scope = c.req.query("scope") === "public" ? "public" : "own";
  const page = parseInt(c.req.query("page") ?? "") || undefined; // 未指定は全件（後方互換）
  return c.json(await listEngineers(c.get("auth"), scope, c.req.query("q"), page));
});

const engineerInputSchema = z.object({
  name: z.string().min(1),
  ageBand: z.number().int().min(20).max(70),
  affiliationType: z.enum(["EMPLOYEE", "AFFILIATED", "FREELANCER", "SUBTIER1"]),
  residenceCity: z.string().optional(),
  nearestStation: z.string().optional(),
  nationality: z.string().optional(),
  availableFrom: z.string().optional(),
  availabilityRate: z.number().int().min(0).max(100).optional(),
  desiredRateYen: z.number().int().positive(),
  commuteMaxMinutes: z.number().int().optional(),
  maxOnsiteDaysPerWeek: z.number().int().min(0).max(5).optional(),
  remotePreference: z.enum(["R0", "R1", "R2", "R3", "R4", "R5"]).optional(),
  travelOk: z.boolean().optional(),
  summary: z.string().optional(),
  processes: z.array(z.string()).optional(),
  roles: z.array(z.string()).optional(),
  industries: z.array(z.string()).optional(),
  skills: z
    .array(
      z.object({
        category: z.enum([
          "LANGUAGE",
          "FRAMEWORK",
          "DATABASE",
          "CLOUD",
          "OS",
          "TOOL",
          "CERTIFICATION",
          "PROCESS",
          "INDUSTRY",
        ]),
        name: z.string(),
        months: z.number().int().min(0),
        lastUsedAt: z.string().optional(),
      })
    )
    .optional(),
  salesMemberId: z.string().nullable().optional(), // 営業担当（自社の有効な担当者 ID。未指定=登録者/現状維持、null=空）
});

app.post("/engineers", requirePermission("engineer.create"), async (c) => {
  const parsed = engineerInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", parsed.error.message), 400);
  // 営業担当の妥当性（自社の有効な担当者）はここで検査する（createEngineer は戻り値の型を保つため登録者に倒す）
  const sales = await resolveSalesMemberId(c.get("auth"), parsed.data.salesMemberId, null);
  if ("error" in sales) return c.json(err("VALIDATION_ERROR", sales.error), 400);
  return c.json(await createEngineer(c.get("auth"), parsed.data), 201);
});

// 職務経歴書（スキルシート）の添付・差し替え（自社人材のみ）
app.post("/engineers/:id/skill-sheet", requirePermission("engineer.create"), async (c) => {
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return c.json(err("VALIDATION_ERROR", "file が必要です"), 400);
  const result = await attachSkillSheet(c.get("auth"), c.req.param("id"), {
    filename: file.name,
    mimeType: file.type || "application/octet-stream",
    content: Buffer.from(await file.arrayBuffer()),
  });
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result, 201);
});

// 添付済み職務経歴書からの再抽出（匿名化テキスト・抽出値を再反映）
app.post("/engineers/:id/skill-sheet/re-extract", requirePermission("engineer.create"), async (c) => {
  const result = await reExtractSkillSheet(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 職務経歴書のダウンロード（原本＝PII を含むため自社 + engineer.read.pii のみ）
app.get("/engineers/:id/skill-sheet", requirePermission("engineer.read.pii"), async (c) => {
  const file = await getSkillSheetFile(c.get("auth"), c.req.param("id"));
  if (!file) return c.json(err("NOT_FOUND"), 404);
  return new Response(new Uint8Array(file.content), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    },
  });
});

app.get("/engineers/:id", requirePermission("engineer.read.masked"), async (c) => {
  const engineer = await getEngineer(c.get("auth"), c.req.param("id"));
  if (!engineer) return c.json(err("NOT_FOUND"), 404);
  return c.json(engineer);
});

// ---- LLM 人材分析（PRO版仕様書 §4.16、2026-11-09 郭指示）----
// GET は保存結果のみ返し LLM を呼ばない。POST は同じ入力・スキル版の保存結果があればそれを返し、無ければ生成する（要求時のみ生成）
app.get(
  "/engineers/:id/analyses/profile",
  requireFeature("talent_analysis"),
  requirePermission("engineer.read.masked"),
  async (c) => {
    const result = await getProfileAnalysis(c.get("auth"), c.req.param("id"));
    const er = svcError(result);
    if (er) return c.json(err(er.code, er.message), statusFor(er.code));
    return c.json(result);
  }
);
app.post(
  "/engineers/:id/analyses/profile",
  requireFeature("talent_analysis"),
  requirePermission("engineer.read.masked"),
  async (c) => {
    const result = await runProfileAnalysis(c.get("auth"), c.req.param("id"));
    const er = svcError(result);
    if (er) return c.json(err(er.code, er.message), statusFor(er.code));
    return c.json(result);
  }
);
// マッチ理由の言語化は基本版にも開放（機能ゲートなし）
app.get("/engineers/:id/analyses/match-explain", requirePermission("engineer.read.masked"), async (c) => {
  const projectId = c.req.query("projectId");
  if (!projectId) return c.json(err("VALIDATION_ERROR", "projectId が必要です"), 400);
  const result = await getMatchExplain(c.get("auth"), c.req.param("id"), projectId);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.post("/engineers/:id/analyses/match-explain", requirePermission("engineer.read.masked"), async (c) => {
  const parsed = z.object({ projectId: z.string().min(1) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "projectId が必要です"), 400);
  const result = await runMatchExplain(c.get("auth"), c.req.param("id"), parsed.data.projectId);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 第2段階（PRO）: スキルギャップ（人材×案件）／市場需要とのギャップ／適正単価（自社人材のみ）
app.get("/engineers/:id/analyses/skill-gap", requireFeature("talent_analysis"), requirePermission("engineer.read.masked"), async (c) => {
  const projectId = c.req.query("projectId");
  if (!projectId) return c.json(err("VALIDATION_ERROR", "projectId が必要です"), 400);
  const result = await getSkillGap(c.get("auth"), c.req.param("id"), projectId);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.post("/engineers/:id/analyses/skill-gap", requireFeature("talent_analysis"), requirePermission("engineer.read.masked"), async (c) => {
  const parsed = z.object({ projectId: z.string().min(1) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "projectId が必要です"), 400);
  const result = await runSkillGap(c.get("auth"), c.req.param("id"), parsed.data.projectId);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.get("/engineers/:id/analyses/market-gap", requireFeature("talent_analysis"), requirePermission("engineer.read.masked"), async (c) => {
  const result = await getMarketGap(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.post("/engineers/:id/analyses/market-gap", requireFeature("talent_analysis"), requirePermission("engineer.read.masked"), async (c) => {
  const result = await runMarketGap(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.get("/engineers/:id/analyses/rate-advice", requireFeature("talent_analysis"), requirePermission("engineer.read.masked"), async (c) => {
  const result = await getRateAdvice(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.post("/engineers/:id/analyses/rate-advice", requireFeature("talent_analysis"), requirePermission("engineer.read.masked"), async (c) => {
  const result = await runRateAdvice(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
// 第3段階: スキルシート改善提案（自社人材のみ。取込原文を入力に含める）
app.get("/engineers/:id/analyses/sheet-advice", requireFeature("talent_analysis"), requirePermission("engineer.read.masked"), async (c) => {
  const result = await getSheetAdvice(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.post("/engineers/:id/analyses/sheet-advice", requireFeature("talent_analysis"), requirePermission("engineer.read.masked"), async (c) => {
  const result = await runSheetAdvice(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
// 第3段階: 自社ポートフォリオ分析（企業単位。分析ページ）
app.get("/analytics/portfolio", requireFeature("talent_analysis"), requirePermission("dashboard.read"), async (c) => {
  const result = await getPortfolio(c.get("auth"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});
app.post("/analytics/portfolio", requireFeature("talent_analysis"), requirePermission("dashboard.read"), async (c) => {
  const result = await runPortfolio(c.get("auth"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.put("/engineers/:id", requirePermission("engineer.create"), async (c) => {
  const parsed = engineerInputSchema
    .omit({ name: true })
    .extend({ name: z.string().min(1).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", parsed.error.message), 400);
  const result = await updateEngineer(c.get("auth"), c.req.param("id"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json((result as { engineer: unknown }).engineer);
});

// 人材の削除（論理削除）。進行中エントリーがある場合は 409
app.delete("/engineers/:id", requirePermission("engineer.create"), async (c) => {
  const result = await deleteEngineer(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.post("/engineers/:id/consents", requirePermission("consent.manage"), async (c) => {
  const parsed = z
    .object({
      method: z.string(),
      documentVersion: z.string(),
      purposes: z.array(z.string()),
      validUntil: z.string().optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const consent = await addConsent(c.get("auth"), c.req.param("id"), parsed.data);
  if (!consent) return c.json(err("NOT_FOUND"), 404);
  return c.json(consent, 201);
});

// 人材の稼働状態（紹介中/商談中/成約/稼働中）の手動設定
app.post("/engineers/:id/work-status", requirePermission("engineer.create"), async (c) => {
  const parsed = z
    .object({ status: z.enum(["PROPOSING", "NEGOTIATING", "CONTRACTED", "WORKING"]) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await setEngineerWorkStatus(c.get("auth"), c.req.param("id"), parsed.data.status);
  if ("error" in result) return c.json(err("NOT_FOUND"), 404);
  return c.json(result);
});

app.post("/engineers/:id/publish", requirePermission("engineer.publish"), async (c) => {
  const result = await publishEngineer(c.get("auth"), c.req.param("id"));
  if ("error" in result) {
    if (result.error === "NOT_FOUND") return c.json(err("NOT_FOUND"), 404);
    return c.json(err("CONSENT_REQUIRED", "有効な本人同意（または就労資格確認）がありません"), 422);
  }
  return c.json(result);
});

// 公開の取り下げ（公開中 → 下書き）
app.post("/engineers/:id/unpublish", requirePermission("engineer.publish"), async (c) => {
  const result = await unpublishEngineer(c.get("auth"), c.req.param("id"));
  if ("error" in result) return c.json(err("NOT_FOUND"), 404);
  return c.json(result);
});

// ---- 案件 ----

app.get("/projects", requirePermission("project.read"), async (c) => {
  const scope = c.req.query("scope") === "public" ? "public" : "own";
  const page = parseInt(c.req.query("page") ?? "") || undefined; // 未指定は全件（後方互換）
  return c.json(await listProjects(c.get("auth"), scope, c.req.query("q"), page));
});

const projectInputSchema = z.object({
  name: z.string().min(1),
  anonymousSummary: z.string().min(1),
  industry: z.string().optional(),
  headcount: z.number().int().positive().optional(),
  startDate: z.string(),
  endDate: z.string().optional(),
  longTerm: z.boolean().optional(),
  locationCity: z.string().optional(),
  nearestStation: z.string().optional(),
  onsiteDaysPerWeek: z.number().int().min(0).max(5).optional(),
  remoteLevel: z.enum(["R0", "R1", "R2", "R3", "R4", "R5"]).optional(),
  rateMinYen: z.number().int().positive().optional(),
  rateMaxYen: z.number().int().positive(),
  contractType: z.enum(["準委任", "請負", "労働者派遣"]),
  dispatchConflictDate: z.string().optional(),
  dispatchDemandManager: z.string().optional(),
  dispatchProhibitedConfirmed: z.boolean().optional(),
  allowSubtier: z.boolean().optional(),
  noForeignNational: z.boolean().optional(),
  acceptedTypes: z.array(z.enum(["EMPLOYEE", "AFFILIATED", "FREELANCER", "SUBTIER1"])).optional(),
  interviewCount: z.number().int().min(0).optional(),
  processes: z.array(z.string()).optional(),
  requiredSkills: z.array(z.object({ name: z.string(), minMonths: z.number().int().optional() })).optional(),
  preferredSkills: z.array(z.object({ name: z.string() })).optional(),
  salesMemberId: z.string().nullable().optional(), // 営業担当（自社の有効な担当者 ID。未指定=登録者/現状維持、null=空）
});

app.post("/projects", requirePermission("project.create"), async (c) => {
  const parsed = projectInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", parsed.error.message), 400);
  const result = await createProject(c.get("auth"), parsed.data);
  if ("error" in result) return c.json(err("VALIDATION_ERROR", result.error), 400);
  return c.json(result.project, 201);
});

app.get("/projects/:id", requirePermission("project.read"), async (c) => {
  const project = await getProject(c.get("auth"), c.req.param("id"));
  if (!project) return c.json(err("NOT_FOUND"), 404);
  return c.json(project);
});

app.put("/projects/:id", requirePermission("project.create"), async (c) => {
  const parsed = projectInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", parsed.error.message), 400);
  const result = await updateProject(c.get("auth"), c.req.param("id"), parsed.data);
  if ("error" in result) {
    if (result.error === "NOT_FOUND") return c.json(err("NOT_FOUND"), 404);
    return c.json(err("VALIDATION_ERROR", result.error), 400);
  }
  return c.json(result.project);
});

// 案件の削除（物理削除）。エントリーがある場合は 409
app.delete("/projects/:id", requirePermission("project.create"), async (c) => {
  const result = await deleteProject(c.get("auth"), c.req.param("id"));
  if ("error" in result) {
    if (result.error === "NOT_FOUND") return c.json(err("NOT_FOUND"), 404);
    return c.json(err("VERSION_CONFLICT", result.error), 409);
  }
  return c.json(result);
});

// 案件の進行状態（募集中/商談中/成約/終了）の手動設定
app.post("/projects/:id/workflow-status", requirePermission("project.create"), async (c) => {
  const parsed = z
    .object({ status: z.enum(["RECRUITING", "NEGOTIATING", "CONTRACTED", "ENDED"]) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await setProjectWorkflowStatus(c.get("auth"), c.req.param("id"), parsed.data.status);
  if ("error" in result) return c.json(err("NOT_FOUND"), 404);
  return c.json(result);
});

app.post("/projects/:id/publish", requirePermission("project.publish"), async (c) => {
  const result = await publishProject(c.get("auth"), c.req.param("id"));
  if ("error" in result) return c.json(err("NOT_FOUND"), 404);
  return c.json(result);
});

// 公開の取り下げ（公開中 → 下書き）
app.post("/projects/:id/unpublish", requirePermission("project.publish"), async (c) => {
  const result = await unpublishProject(c.get("auth"), c.req.param("id"));
  if ("error" in result) return c.json(err("NOT_FOUND"), 404);
  return c.json(result);
});

// ---- マッチング（§19, §28）----

// minRequiredSkillRatio: 必須スキル充足率のしきい値（0.5〜1、省略時1=全て充足）
app.post("/matches/project-to-engineers", requirePermission("match.run"), async (c) => {
  const parsed = z
    .object({ projectId: z.string(), minRequiredSkillRatio: z.number().min(0.5).max(1).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await matchProjectToEngineers(c.get("auth"), parsed.data.projectId, {
    minRequiredSkillRatio: parsed.data.minRequiredSkillRatio,
  });
  if (!result) return c.json(err("NOT_FOUND"), 404);
  return c.json(result);
});

app.post("/matches/engineer-to-projects", requirePermission("match.run"), async (c) => {
  const parsed = z
    .object({ engineerId: z.string(), minRequiredSkillRatio: z.number().min(0.5).max(1).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await matchEngineerToProjects(c.get("auth"), parsed.data.engineerId, {
    minRequiredSkillRatio: parsed.data.minRequiredSkillRatio,
  });
  if (!result) return c.json(err("NOT_FOUND"), 404);
  return c.json(result);
});

// ---- 取込（§9, §28）----

// ファイルアップロード（multipart）またはテキスト貼り付け（JSON: メール本文等 §9.1）に対応
app.post("/ingestions", requirePermission("ingestion.create"), async (c) => {
  const auth = c.get("auth");
  const contentType = c.req.header("Content-Type") ?? "";

  let filename: string;
  let mimeType: string;
  let content: Buffer;
  // 取込元パネルの期待種別（案件取込=PROJECT_DESCRIPTION / 人材取込=ENGINEER_SHEET）。
  // 未指定（API直叩き等）は従来どおり自動判定のみ
  const expectedKindSchema = z.enum(["ENGINEER_SHEET", "PROJECT_DESCRIPTION"]).optional();
  let expectedKind: "ENGINEER_SHEET" | "PROJECT_DESCRIPTION" | undefined;

  if (contentType.includes("application/json")) {
    // 貼り付け取込: メール本文・案件票テキスト等
    const parsed = z
      .object({
        text: z.string().min(1).max(100_000),
        title: z.string().max(200).optional(),
        expectedKind: expectedKindSchema,
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json(err("VALIDATION_ERROR", "text が必要です"), 400);
    filename = `${(parsed.data.title?.trim() || "貼り付け取込").replace(/[/\\]/g, "_")}.txt`;
    mimeType = "text/plain";
    content = Buffer.from(parsed.data.text, "utf-8");
    expectedKind = parsed.data.expectedKind;
  } else {
    const form = await c.req.formData().catch(() => null);
    const parsedKind = expectedKindSchema.safeParse(form?.get("expectedKind") ?? undefined);
    if (!parsedKind.success) return c.json(err("VALIDATION_ERROR", "expectedKind が不正です"), 400);
    expectedKind = parsedKind.data;
    const files = (form?.getAll("file") ?? []).filter((f): f is File => f instanceof File);
    if (files.length === 0) return c.json(err("VALIDATION_ERROR", "file が必要です"), 400);
    // サイズ上限（DoS対策）: メモリ全量展開・同期解析の前に拒否する
    for (const f of files) {
      if (f.size > MAX_INGEST_BYTES)
        return c.json(err("VALIDATION_ERROR", "ファイルは1件20MB以下にしてください"), 400);
    }
    if (files.length === 1) {
      const file = files[0];
      filename = file.name;
      mimeType = file.type || "text/plain";
      content = Buffer.from(await file.arrayBuffer());
    } else {
      // 複数ファイル = 複数ページ撮影画像を1件として取込（画像のみ、1画像=1ページのPDFへ結合）
      if (files.length > MAX_MERGE_IMAGES)
        return c.json(err("VALIDATION_ERROR", `まとめて取り込める画像は${MAX_MERGE_IMAGES}枚までです`), 400);
      if (!files.every((f) => isImageFilename(f.name) || f.type.startsWith("image/")))
        return c.json(
          err("VALIDATION_ERROR", "まとめて取込できるのは画像（撮影ページ）のみです。書類ファイルは1件ずつ取り込んでください"),
          400
        );
      const buffers = await Promise.all(files.map(async (f) => Buffer.from(await f.arrayBuffer())));
      content = await mergeImagesToPdf(buffers);
      const base = files[0].name.replace(/\.[^.]+$/, "").replace(/[/\\]/g, "_") || "撮影取込";
      filename = `${base}_${files.length}ページ.pdf`;
      mimeType = "application/pdf";
    }
    if (content.length > MAX_INGEST_BYTES)
      return c.json(err("VALIDATION_ERROR", "ファイルは20MB以下にしてください"), 400);
  }

  const job = await startIngestion({
    tenantCompanyId: auth.companyId,
    memberId: auth.memberId,
    actorUserId: auth.userAccountId,
    filename,
    mimeType,
    content,
    expectedKind,
    // PRO: 人材書類に複数名が含まれる場合は人材ごとに分割する（PRO版仕様書 §4.2）
    splitEngineers: hasFeature(auth, "bulk_ingest"),
  });
  return c.json(job, 201);
});

// 一括取込（PRO版仕様書 §4.2）: 複数の書類ファイルを同時にアップロードし、ファイルごとに取込ジョブを作る。
// 1回に最大20ファイル・合計100MB。各ファイルは既存のパイプラインを個別に通り、1件の失敗は他に影響しない。
// 基本版は 403 PLAN_REQUIRED（1ファイル/回の POST /ingestions を使う）
const MAX_BULK_FILES = 20;
const MAX_BULK_TOTAL_BYTES = 100 * 1024 * 1024;
app.post("/ingestions/bulk", requirePermission("ingestion.create"), requireFeature("bulk_ingest"), async (c) => {
  const auth = c.get("auth");
  const form = await c.req.formData().catch(() => null);
  const parsedKind = z
    .enum(["ENGINEER_SHEET", "PROJECT_DESCRIPTION"])
    .optional()
    .safeParse(form?.get("expectedKind") ?? undefined);
  if (!parsedKind.success) return c.json(err("VALIDATION_ERROR", "expectedKind が不正です"), 400);
  const files = (form?.getAll("file") ?? []).filter((f): f is File => f instanceof File);
  if (files.length === 0) return c.json(err("VALIDATION_ERROR", "file が必要です"), 400);
  if (files.length > MAX_BULK_FILES)
    return c.json(err("VALIDATION_ERROR", `一括取込は1回に${MAX_BULK_FILES}ファイルまでです`), 400);
  let total = 0;
  for (const f of files) {
    if (f.size > MAX_INGEST_BYTES)
      return c.json(err("VALIDATION_ERROR", `ファイルは1件20MB以下にしてください（${f.name}）`), 400);
    total += f.size;
  }
  if (total > MAX_BULK_TOTAL_BYTES)
    return c.json(err("VALIDATION_ERROR", "一括取込は合計100MB以下にしてください"), 400);

  const batchId = randomUUID();
  const jobs: { id: string; filename: string; status: string }[] = [];
  for (const file of files) {
    const job = await startIngestion({
      tenantCompanyId: auth.companyId,
      memberId: auth.memberId,
      actorUserId: auth.userAccountId,
      filename: file.name,
      mimeType: file.type || "text/plain",
      content: Buffer.from(await file.arrayBuffer()),
      expectedKind: parsedKind.data,
      batchId,
      splitEngineers: true,
    });
    jobs.push({ id: job.id, filename: job.sourceDocument.filename, status: job.status });
  }
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "BulkIngestionReceived",
    targetType: "IngestionBatch",
    targetId: batchId,
    metadata: { files: jobs.length, expectedKind: parsedKind.data ?? null },
  });
  return c.json({ batchId, jobs }, 201);
});

app.get("/ingestions", requirePermission("ingestion.create"), async (c) => {
  const auth = c.get("auth");
  const jobs = await prisma.ingestionJob.findMany({
    where: { tenantCompanyId: auth.companyId },
    include: { sourceDocument: true, extraction: true },
    orderBy: { createdAt: "desc" },
  });
  return c.json({ items: jobs });
});

app.get("/ingestions/:id", requirePermission("ingestion.create"), async (c) => {
  const auth = c.get("auth");
  const job = await prisma.ingestionJob.findFirst({
    where: { id: c.req.param("id"), tenantCompanyId: auth.companyId }, // テナント分離
    include: { sourceDocument: true, extraction: true },
  });
  if (!job) return c.json(err("NOT_FOUND"), 404);
  return c.json(job);
});

// 人手確認 → 確定DB反映（§9.2）
// 失敗した取込ジョブの再実行（LLM一時障害等からの復旧）
app.post("/ingestions/:id/retry", requirePermission("ingestion.create"), async (c) => {
  const auth = c.get("auth");
  const result = await retryIngestion({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    jobId: c.req.param("id"),
    splitEngineers: hasFeature(auth, "bulk_ingest"),
  });
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 取込の削除（人手確認待ち・失敗のみ）。確定前のデータを原本・PII置換表ごと破棄する
app.delete("/ingestions/:id", requirePermission("ingestion.confirm"), async (c) => {
  const auth = c.get("auth");
  const job = await prisma.ingestionJob.findFirst({
    where: { id: c.req.param("id"), tenantCompanyId: auth.companyId }, // テナント分離
    include: { sourceDocument: { include: { skillSheetOfEngineers: { select: { id: true } } } } },
  });
  if (!job) return c.json(err("NOT_FOUND"), 404);
  if (!["REVIEW_REQUIRED", "FAILED"].includes(job.status))
    return c.json(err("VERSION_CONFLICT", "人手確認待ちまたは失敗した取込のみ削除できます"), 409);
  await prisma.extractionResult.deleteMany({ where: { ingestionJobId: job.id } });
  await prisma.ingestionJob.delete({ where: { id: job.id } });
  // 同じ原本を参照する他のジョブ・職務経歴書参照がなければ、原本ファイルとPII置換表も削除する
  const otherJobs = await prisma.ingestionJob.count({
    where: { sourceDocumentId: job.sourceDocumentId },
  });
  if (otherJobs === 0 && job.sourceDocument.skillSheetOfEngineers.length === 0) {
    await prisma.piiTokenMap.deleteMany({ where: { sourceDocumentId: job.sourceDocumentId } });
    await prisma.sourceDocument.delete({ where: { id: job.sourceDocumentId } });
    const { unlink } = await import("fs/promises");
    await unlink(job.sourceDocument.storagePath).catch(() => {});
  }
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "IngestionDeleted",
    targetType: "IngestionJob",
    targetId: job.id,
  });
  return c.json({ ok: true });
});

app.post("/ingestions/:id/confirm", requirePermission("ingestion.confirm"), async (c) => {
  const auth = c.get("auth");
  const job = await prisma.ingestionJob.findFirst({
    where: { id: c.req.param("id"), tenantCompanyId: auth.companyId },
    include: { sourceDocument: true, extraction: true },
  });
  if (!job || !job.extraction) return c.json(err("NOT_FOUND"), 404);
  if (job.status !== "REVIEW_REQUIRED")
    return c.json(err("VERSION_CONFLICT", "人手確認待ちではありません"), 409);

  // 担当者が修正した確定値（未指定なら抽出値をそのまま確定）
  const body = await c.req.json().catch(() => ({}));
  const confirmed = body?.confirmed ?? job.extraction.extractedJson;

  const REMOTE_LEVELS = ["R0", "R1", "R2", "R3", "R4", "R5"] as const;
  let createdId: string | null = null;
  if (job.sourceDocument.kind === "ENGINEER_SHEET") {
    const parsed = engineerDraftSchema.safeParse(confirmed);
    if (!parsed.success) return c.json(err("VALIDATION_ERROR", parsed.error.message), 400);
    const d = parsed.data;
    // 所属区分: 確認時の指定 > LLM抽出値 > 自社所属（既定）
    const AFFILIATION_TYPES = ["EMPLOYEE", "AFFILIATED", "FREELANCER", "SUBTIER1"] as const;
    const bodyAffiliation = AFFILIATION_TYPES.find((t) => t === body?.affiliationType);
    // 許容出社条件: 確認時の指定 > 抽出値の最大出社日数からの導出。週最大出社日数は連動
    const bodyRemotePref = REMOTE_LEVELS.find((r) => r === body?.remotePreference);
    const result = await createEngineer(auth, {
      // 氏名: 確認時の指定 > LLM抽出値（2026-08-19 §25.2撤廃で抽出対象）
      name:
        typeof body?.name === "string" && body.name
          ? body.name
          : ((d as { name?: string | null }).name ?? "（未入力）"),
      ageBand: d.ageBand ?? 30,
      affiliationType: bodyAffiliation ?? d.affiliationType ?? "AFFILIATED",
      nationality: d.nationality ?? undefined, // 国籍（国名。未指定は日本国籍とみなす）
      residenceCity: d.residenceCity ?? undefined,
      availableFrom: d.availableFrom ?? undefined,
      desiredRateYen: d.desiredRateYen ?? 600_000,
      maxOnsiteDaysPerWeek: bodyRemotePref
        ? remoteLevelToOnsiteDays(bodyRemotePref)
        : (d.maxOnsiteDaysPerWeek ?? undefined),
      remotePreference:
        bodyRemotePref ??
        (d.maxOnsiteDaysPerWeek != null
          ? remoteLevelFromOnsiteDays(d.maxOnsiteDaysPerWeek)
          : undefined),
      summary: d.summary,
      processes: d.processes,
      roles: d.roles,
      industries: d.industries,
      // 経験期間不明（null）は 0ヶ月として登録し、担当者が人材編集で補正する。
      // 工程・業種経験は必須スキル判定・検索で使えるようスキルとしても登録する（重複名は除外）
      skills: (() => {
        const base = d.skills.map((s) => ({ ...s, months: s.months ?? 0 }));
        const names = new Set(base.map((s) => s.name.trim().toLowerCase()));
        const extras = [
          ...d.processes.map((name) => ({ name, category: "PROCESS", months: 0 })),
          ...d.industries.map((name) => ({ name, category: "INDUSTRY", months: 0 })),
        ].filter((s) => {
          const k = s.name.trim().toLowerCase();
          if (!k || names.has(k)) return false;
          names.add(k);
          return true;
        });
        return [...base, ...extras];
      })(),
    });
    createdId = result.id;
  } else if (job.sourceDocument.kind === "PROJECT_DESCRIPTION") {
    const parsed = projectDraftSchema.safeParse(confirmed);
    if (!parsed.success) return c.json(err("VALIDATION_ERROR", parsed.error.message), 400);
    const d = parsed.data;
    // 在宅区分: 確認時の指定 > 週出社日数からの導出（両者は重複情報のため出社日数を正とする）
    const bodyRemote = REMOTE_LEVELS.find((r) => r === body?.remoteLevel);
    const result = await createProject(auth, {
      // 案件名が抽出できなかった場合はファイル名を使うが、拡張子（.txt 等）は付けない
      name: d.name ?? job.sourceDocument.filename.replace(/\.[^.]+$/, ""),
      anonymousSummary: d.summary,
      startDate: d.startDate ?? new Date().toISOString().slice(0, 10),
      // 取込確定時は準委任として登録し、労働者派遣等は案件編集で設定する（派遣の必須項目は取込値に含まれないため）
      contractType: "準委任",
      rateMaxYen: d.rateMaxYen ?? 800_000,
      locationCity: d.locationCity ?? undefined,
      // 週出社日数は在宅区分と連動: 確認画面で在宅区分が指定されればそこから導出、
      // なければ抽出値の日数（在宅区分もそこから導出）を使う
      onsiteDaysPerWeek: bodyRemote
        ? remoteLevelToOnsiteDays(bodyRemote)
        : (d.onsiteDaysPerWeek ?? undefined),
      remoteLevel:
        bodyRemote ??
        (d.onsiteDaysPerWeek != null ? remoteLevelFromOnsiteDays(d.onsiteDaysPerWeek) : undefined),
      noForeignNational: d.noForeignNational ?? false, // 記載なし（null）は可として登録し、確認画面・案件編集で修正する
      requiredSkills: d.requiredSkills.map((name) => ({ name })),
      preferredSkills: d.preferredSkills.map((name) => ({ name })),
    });
    if ("error" in result) return c.json(err("VALIDATION_ERROR", result.error), 400);
    createdId = result.project.id;
    // 用語辞書の自動増補（Phase 2 名寄せ）
    await registerNewTermAliases([...d.requiredSkills, ...d.preferredSkills], auth.companyId);
  }

  // 取込原文を作成された案件・人材に保存する（詳細表示用。マスキングは2026-08-19撤廃、カラム名は互換のため維持）。
  // 人材は取込原本を職務経歴書（スキルシート）としてそのまま紐づける
  if (createdId && job.sourceDocument.kind === "ENGINEER_SHEET") {
    await prisma.engineer.update({
      where: { id: createdId },
      data: { maskedSourceText: job.extraction.maskedText, skillSheetDocumentId: job.sourceDocumentId },
    });
  } else if (createdId && job.sourceDocument.kind === "PROJECT_DESCRIPTION") {
    await prisma.project.update({
      where: { id: createdId },
      data: { maskedSourceText: job.extraction.maskedText },
    });
  }

  await prisma.extractionResult.update({
    where: { id: job.extraction.id },
    data: {
      confirmedJson: confirmed as object,
      confirmedByMemberId: auth.memberId,
      confirmedAt: new Date(),
    },
  });
  await prisma.ingestionJob.update({ where: { id: job.id }, data: { status: "CONFIRMED" } });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "IngestionConfirmed",
    targetType: "IngestionJob",
    targetId: job.id,
    metadata: { createdId },
  });
  return c.json({ ok: true, createdId, kind: job.sourceDocument.kind });
});

// ---- エントリー・双方承認・開示（§20, §28）----

app.get("/entries", requirePermission("entry.read"), async (c) => {
  return c.json({ items: await listEntries(c.get("auth")) });
});

app.post("/entries", requirePermission("entry.submit"), async (c) => {
  const parsed = z
    .object({
      type: z.enum(["PROPOSAL", "SCOUT"]),
      projectId: z.string(),
      engineerId: z.string(),
      note: z.string().optional(),
      subtierApproved: z.boolean().optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await createEntry(c.get("auth"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json((result as { entry: unknown }).entry, 201);
});

app.get("/entries/:id", requirePermission("entry.read"), async (c) => {
  const entry = await getEntry(c.get("auth"), c.req.param("id"));
  if (!entry) return c.json(err("NOT_FOUND"), 404);
  return c.json(entry);
});

// Level 2 開示後の職務経歴書ダウンロード（エントリー当事者のみ・双方承認後のみ）
app.get("/entries/:id/skill-sheet", requirePermission("entry.read"), async (c) => {
  const file = await getEntrySkillSheetFile(c.get("auth"), c.req.param("id"));
  if (!file) return c.json(err("NOT_FOUND"), 404);
  return new Response(new Uint8Array(file.content), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    },
  });
});

app.post("/entries/:id/approvals", requirePermission("entry.approve"), async (c) => {
  const result = await approveEntry(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.post("/entries/:id/decline", requirePermission("entry.approve"), async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const result = await declineEntry(c.get("auth"), c.req.param("id"), body?.reason, "DECLINED");
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.post("/entries/:id/withdraw", requirePermission("entry.submit"), async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const result = await declineEntry(c.get("auth"), c.req.param("id"), body?.reason, "WITHDRAWN");
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.post("/entries/:id/messages", requirePermission("message.send"), async (c) => {
  const parsed = z.object({ body: z.string().min(1).max(4000) }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await sendMessage(c.get("auth"), c.req.param("id"), parsed.data.body);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result.message, 201);
});

app.post("/entries/:id/interviews", requirePermission("interview.manage"), async (c) => {
  const parsed = z
    .object({ scheduledAt: z.string(), method: z.string(), note: z.string().optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await scheduleInterview(c.get("auth"), c.req.param("id"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  // Web 会議（組込み）を選んだ場合は会議室も作成する（PRO 側のみ。PRO版仕様書 §4.8）
  if (parsed.data.method === "Web会議（組込み）" && result.interview) {
    const m = await createMeeting(c.get("auth"), result.interview.id);
    const me = svcError(m);
    if (me) return c.json({ ...result.interview, meetingError: me.message ?? me.code }, 201);
    return c.json({ ...result.interview, meeting: m }, 201);
  }
  return c.json(result.interview, 201);
});

app.post("/entries/:id/conditions", requirePermission("entry.approve"), async (c) => {
  const result = await moveToConditions(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// ---- 契約・稼働（§22, §28）----

app.get("/contracts", requirePermission("contract.read"), async (c) => {
  return c.json({ items: await listContracts(c.get("auth")) });
});

app.get("/contracts/:id", requirePermission("contract.read"), async (c) => {
  const contract = await getContract(c.get("auth"), c.req.param("id"));
  if (!contract) return c.json(err("NOT_FOUND"), 404);
  return c.json(contract);
});

app.post("/contracts", requirePermission("contract.create"), async (c) => {
  const parsed = z
    .object({
      entryId: z.string(),
      contractType: z.enum(["準委任", "請負", "労働者派遣"]),
      monthlyRateYen: z.number().int().positive(),
      startDate: z.string(),
      endDate: z.string().optional(),
      commandChecklist: z.record(z.string(), z.string()),
      notes: z.string().max(2000).optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await createContract(c.get("auth"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json((result as { contract: unknown }).contract, 201);
});

// 署名完了前の契約修正（§22）。修正すると既存署名は取り消され双方の再署名が必要。
// version は編集開始時に取得した版数（他の担当者の修正を知らないままの上書き防止に必須）
app.put("/contracts/:id", requirePermission("contract.create"), async (c) => {
  const parsed = z
    .object({
      contractType: z.enum(["準委任", "請負", "労働者派遣"]),
      monthlyRateYen: z.number().int().positive(),
      startDate: z.string(),
      endDate: z.string().optional(),
      commandChecklist: z.record(z.string(), z.string()),
      notes: z.string().max(2000).optional(),
      version: z.number().int().positive(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await updateContract(c.get("auth"), c.req.param("id"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json((result as { contract: unknown }).contract);
});

app.post("/contracts/:id/sign", requirePermission("contract.sign"), async (c) => {
  // version は署名者が画面で閲覧していた契約の版数（修正競合の防止に必須）
  const parsed = z
    .object({ version: z.number().int().positive() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success)
    return c.json(err("VALIDATION_ERROR", "署名には閲覧中の契約の版数（version）が必要です"), 400);
  const result = await signContract(c.get("auth"), c.req.param("id"), parsed.data.version);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.post("/contracts/:id/work-start", requirePermission("contract.sign"), async (c) => {
  const parsed = z.object({ date: z.string() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await startWork(c.get("auth"), c.req.param("id"), parsed.data.date);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.post("/contracts/:id/cancel", requirePermission("contract.sign"), async (c) => {
  const result = await cancelContract(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.post("/contracts/:id/terminate", requirePermission("contract.sign"), async (c) => {
  const parsed = z
    .object({ date: z.string(), reason: z.string().optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await terminateContract(c.get("auth"), c.req.param("id"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// 月次稼働確認 + 手数料計算（§23, §28）
app.post("/contracts/:id/work-months", requirePermission("workmonth.confirm"), async (c) => {
  const parsed = z
    .object({ month: z.string(), amountYen: z.number().int().positive() })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await confirmWorkMonth(c.get("auth"), c.req.param("id"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result, 201);
});

// ---- 手数料・請求（§23, §28）----

app.get("/fees", requirePermission("billing.read"), async (c) => {
  return c.json({ items: await listFees(c.get("auth")) });
});

app.get("/invoices", requirePermission("billing.read"), async (c) => {
  return c.json({ items: await listInvoices(c.get("auth")) });
});

app.post("/invoices", requirePermission("billing.manage"), async (c) => {
  const parsed = z.object({ month: z.string() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await generateInvoice(c.get("auth"), parsed.data.month);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json((result as { invoice: unknown }).invoice, 201);
});

// ---- 本人訂正・削除請求（§26, §28）----

app.get("/privacy/requests", requirePermission("privacy.process"), async (c) => {
  return c.json({ items: await listPrivacyRequests(c.get("auth")) });
});

app.post("/privacy/requests", requirePermission("privacy.process"), async (c) => {
  const parsed = z
    .object({
      engineerId: z.string(),
      kind: z.enum(["CORRECTION", "DELETION"]),
      reason: z.string().optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await createPrivacyRequest(c.get("auth"), parsed.data);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json((result as { request: unknown }).request, 201);
});

app.post("/privacy/requests/:id/decision", requirePermission("privacy.process"), async (c) => {
  const parsed = z.object({ approve: z.boolean() }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const result = await decidePrivacyRequest(c.get("auth"), c.req.param("id"), parsed.data.approve);
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

app.post("/privacy/requests/:id/purge", requirePermission("privacy.process"), async (c) => {
  const result = await executePurge(c.get("auth"), c.req.param("id"));
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  return c.json(result);
});

// ---- 企業間関係（§8.2, §12.4）----

app.get("/relationships", requirePermission("relationship.manage"), async (c) => {
  const items = await prisma.companyRelationship.findMany({
    where: { companyId: c.get("auth").companyId },
    orderBy: { createdAt: "desc" },
  });
  return c.json({ items });
});

app.post("/relationships", requirePermission("relationship.manage"), async (c) => {
  const parsed = z
    .object({
      partnerName: z.string().min(1),
      type: z.enum(["PARTNER", "SUBTIER", "SALES_DELEGATION"]),
      contractConfirmed: z.boolean().optional(),
      note: z.string().optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const auth = c.get("auth");
  const rel = await prisma.companyRelationship.create({
    data: { companyId: auth.companyId, ...parsed.data },
  });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "RelationshipRegistered",
    targetType: "CompanyRelationship",
    targetId: rel.id,
    metadata: { type: rel.type },
  });
  return c.json(rel, 201);
});

// 修正。他テナントの関係は 404（存在推測防止 §29: companyId 条件付き updateMany）
app.put("/relationships/:id", requirePermission("relationship.manage"), async (c) => {
  const parsed = z
    .object({
      partnerName: z.string().min(1),
      type: z.enum(["PARTNER", "SUBTIER", "SALES_DELEGATION"]),
      contractConfirmed: z.boolean().optional(),
      note: z.string().optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const auth = c.get("auth");
  const id = c.req.param("id");
  const updated = await prisma.companyRelationship.updateMany({
    where: { id, companyId: auth.companyId },
    data: {
      partnerName: parsed.data.partnerName,
      type: parsed.data.type,
      contractConfirmed: parsed.data.contractConfirmed ?? false,
      note: parsed.data.note ?? null,
    },
  });
  if (updated.count === 0) return c.json(err("NOT_FOUND"), 404);
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "RelationshipUpdated",
    targetType: "CompanyRelationship",
    targetId: id,
    metadata: { type: parsed.data.type },
  });
  return c.json({ ok: true });
});

// 削除。一社下の提案条件・相互取引先の実名表示（§10.1）にも即時反映される
app.delete("/relationships/:id", requirePermission("relationship.manage"), async (c) => {
  const auth = c.get("auth");
  const id = c.req.param("id");
  const deleted = await prisma.companyRelationship.deleteMany({
    where: { id, companyId: auth.companyId },
  });
  if (deleted.count === 0) return c.json(err("NOT_FOUND"), 404);
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "RelationshipDeleted",
    targetType: "CompanyRelationship",
    targetId: id,
  });
  return c.json({ ok: true });
});

// ---- 通報・異議申立て（§24, Phase 2）----

app.get("/reports", requirePermission("report.create"), async (c) => {
  const items = await prisma.report.findMany({
    where: { tenantCompanyId: c.get("auth").companyId },
    orderBy: { createdAt: "desc" },
  });
  return c.json({ items });
});

app.post("/reports", requirePermission("report.create"), async (c) => {
  const parsed = z
    .object({
      category: z.string().min(1),
      targetRef: z.string().optional(),
      body: z.string().min(1).max(4000),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR"), 400);
  const auth = c.get("auth");
  const report = await prisma.report.create({
    data: { tenantCompanyId: auth.companyId, ...parsed.data },
  });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "ReportSubmitted",
    targetType: "Report",
    targetId: report.id,
    metadata: { category: report.category },
  });
  return c.json(report, 201);
});

// ---- お問合せ（企業→運営）----

// お問合せ番号の採番: システム全体の最大番号+1（Q+6桁。案件・人材コードと同方式）
async function nextInquiryCode(): Promise<string> {
  const rows = await prisma.$queryRaw<{ max: number | null }[]>`
    SELECT MAX(CAST(SUBSTRING(code FROM '[0-9]+$') AS INTEGER)) AS max
    FROM inquiries WHERE code ~ '^Q[0-9]+$'`;
  return `Q${String(Number(rows[0]?.max ?? 0) + 1).padStart(6, "0")}`;
}

// 認証済みの担当者なら誰でも送信できる（権限不要）
app.post("/inquiries", async (c) => {
  const parsed = z
    .object({ category: z.string().min(1).max(50), body: z.string().min(1).max(5000) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "分類と内容を入力してください"), 400);
  const auth = c.get("auth");
  const inquiry = await prisma.inquiry.create({
    data: {
      code: await nextInquiryCode(),
      tenantCompanyId: auth.companyId,
      memberId: auth.memberId,
      ...parsed.data,
      priority: hasFeature(auth, "priority_support"), // PRO 版は優先対応（PRO版仕様書 §4.5）
    },
  });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "InquirySubmitted",
    targetType: "Inquiry",
    targetId: inquiry.id,
    metadata: { category: inquiry.category },
  });
  // 運営宛の通知メール（OPERATIONS_MAIL 未設定時は送らない。送信失敗しても受付は成立）
  const opsMail = process.env.OPERATIONS_MAIL;
  if (opsMail) {
    await sendMail({
      to: opsMail,
      subject: `【お問合せ ${inquiry.code}】${inquiry.category} — ${auth.companyName}`,
      body: `企業: ${auth.companyName}\n担当者: ${auth.userName}\n分類: ${inquiry.category}\n\n${inquiry.body}\n\n運営コンソール: ${appBaseUrl()}/admin#inquiries`,
    });
  }
  return c.json(inquiry, 201);
});

// 自社のお問合せ履歴（スレッド付き）
app.get("/inquiries", async (c) => {
  const auth = c.get("auth");
  const items = await prisma.inquiry.findMany({
    where: { tenantCompanyId: auth.companyId },
    include: { messages: { orderBy: { createdAt: "asc" } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return c.json({ items });
});

// お問合せへの追記（企業側）。返信すると状態は「受付済み（OPEN）」に戻る
app.post("/inquiries/:id/messages", async (c) => {
  const parsed = z
    .object({ body: z.string().min(1).max(5000) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(err("VALIDATION_ERROR", "内容を入力してください"), 400);
  const auth = c.get("auth");
  const inquiry = await prisma.inquiry.findFirst({
    where: { id: c.req.param("id"), tenantCompanyId: auth.companyId }, // テナント分離
  });
  if (!inquiry) return c.json(err("NOT_FOUND"), 404);
  const message = await prisma.inquiryMessage.create({
    data: { inquiryId: inquiry.id, fromOperator: false, body: parsed.data.body },
  });
  await prisma.inquiry.update({ where: { id: inquiry.id }, data: { status: "OPEN" } });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "InquiryReplied",
    targetType: "Inquiry",
    targetId: inquiry.id,
  });
  const opsMail = process.env.OPERATIONS_MAIL;
  if (opsMail) {
    await sendMail({
      to: opsMail,
      subject: `【お問合せ追記 ${inquiry.code}】${inquiry.category} — ${auth.companyName}`,
      body: `企業: ${auth.companyName}\n担当者: ${auth.userName}\n\n${parsed.data.body}\n\n運営コンソール: ${appBaseUrl()}/admin#inquiries`,
    });
  }
  return c.json(message, 201);
});

// ---- 監査（§28, §31）----

// 監査ログのエクスポート（PRO版仕様書 §4.14）。期間指定（from/to は YYYY-MM-DD、JST）または月次リンク（month + token）
app.get("/audit/export", requireFeature("audit_export"), requirePermission("audit.read"), async (c) => {
  const auth = c.get("auth");
  const format = c.req.query("format") === "json" ? "json" : "csv";
  let range: { from: Date; to: Date } | null = null;
  const month = c.req.query("month");
  if (month) {
    // 月次送付リンク: 署名付きトークン（7日間有効）を検証する
    if (!verifyMonthlyExportToken(c.req.query("token"), auth.companyId)) return c.json(err("FORBIDDEN", "ダウンロードリンクが無効か期限切れです"), 403);
    range = monthRangeJst(month);
  } else {
    const q = z
      .object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
      .safeParse({ from: c.req.query("from"), to: c.req.query("to") });
    if (!q.success) return c.json(err("VALIDATION_ERROR", "期間（from, to）を YYYY-MM-DD で指定してください"), 400);
    range = { from: new Date(`${q.data.from}T00:00:00+09:00`), to: new Date(new Date(`${q.data.to}T00:00:00+09:00`).getTime() + 86_400_000) };
  }
  if (!range || isNaN(range.from.getTime()) || isNaN(range.to.getTime())) return c.json(err("VALIDATION_ERROR", "期間の指定が不正です"), 400);
  const result = await exportAuditEvents(auth, { ...range, format });
  const er = svcError(result);
  if (er) return c.json(err(er.code, er.message), statusFor(er.code));
  const out = result as { filename: string; contentType: string; body: string };
  return c.body(out.body, 200, { "Content-Type": out.contentType, "Content-Disposition": `attachment; filename="${out.filename}"` });
});

app.get("/audit-events", requirePermission("audit.read"), async (c) => {
  const auth = c.get("auth");
  const items = await prisma.auditEvent.findMany({
    where: { tenantCompanyId: auth.companyId },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return c.json({ items });
});
