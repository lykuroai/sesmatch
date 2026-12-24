// 新着メール（基本版にも提供。2026-12-24 郭指示）
//
// - 全担当者が既定で受信（ON・条件なし＝すべての新着）。会社マイページ「新着メール」（/company/alerts）で
//   OFF・案件/人材の条件（検索画面と同じ項目）を担当者ごとに設定する。設定行が無い担当者は既定として扱う
// - 配信は平日 8時台（JST）に1日1回、案件と人材を1通にまとめる。0件なら送らない。休日分は翌営業日にまとめる
// - 「新着」は公開を初めて検知した時刻（new_arrival_items.firstSeenAt）が前回配信より後の他社の案件・人材。
//   検知は15分ごとの内部ジョブで行い、内容の更新では新着扱いにしない
// - 内容は Level 1 の範囲（氏名・実額単価・年代なし）。掲載企業名は基本版＝取引先登録済みのみ、PRO＝全他社
// - 開始日は環境変数 NEW_ARRIVAL_MAIL_START（YYYY-MM-DD、JST）。未設定の間は配信しない（検知だけ行う）
// - PRO の保存検索アラート（saved-searches.ts）とは別の仕組み。PRO 企業の担当者にもこのメールは届く

import { createHmac, timingSafeEqual } from "crypto";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import type { AuthContext } from "@/server/auth/session";
import { hasPermission } from "@/server/auth/rbac";
import { effectivePlan } from "@/server/plan/features";
import { listProjects } from "./projects";
import { listEngineers } from "./engineers";
import {
  criteriaToQuery,
  describeCriteria,
  expandCriteriaTerms,
  matchEngineerCriteria,
  matchProjectCriteria,
  searchCriteriaSchema,
  type SearchCriteria,
} from "./saved-searches";
import { sendMail, appBaseUrl } from "@/server/mail";
import { errorMessageOf, reportSystemError } from "@/server/system-error";
import { buildNewArrivalMail } from "@/server/alerts/mail-text";
import { isDigestDue, isNewArrivalMailStarted, previousDeliveryStart } from "@/lib/new-arrival-mail";

const LOOKBACK_MS = 14 * 86_400_000; // これより古い検知分は配信対象にしない（長期休止後の大量配信を防ぐ）

export const newArrivalMailStart = () => process.env.NEW_ARRIVAL_MAIL_START || null;

// ---- ワンクリック停止リンク（署名付き・期限なし・ログイン不要）----

const secret = () => process.env.SESSION_SECRET || "sesmatch-dev-secret";
const sign = (payload: string) => createHmac("sha256", `new-arrival-stop:${secret()}`).update(payload).digest("base64url");

export function stopToken(memberId: string): string {
  return `${memberId}.${sign(memberId)}`;
}

export function verifyStopToken(token: string | undefined | null): string | null {
  if (!token) return null;
  const i = token.lastIndexOf(".");
  if (i <= 0) return null;
  const memberId = token.slice(0, i);
  const a = Buffer.from(token.slice(i + 1));
  const b = Buffer.from(sign(memberId));
  return a.length === b.length && timingSafeEqual(a, b) ? memberId : null;
}

export const stopUrl = (memberId: string) => `${appBaseUrl()}/alerts/stop?token=${encodeURIComponent(stopToken(memberId))}`;

// ---- 設定（担当者本人のみ）----

export type NewArrivalMailSettingView = {
  enabled: boolean;
  projectEnabled: boolean;
  engineerEnabled: boolean;
  projectCriteria: SearchCriteria;
  engineerCriteria: SearchCriteria;
  email: string;
  startDate: string | null; // 配信開始日（未設定なら null）
  lastSentAt: Date | null;
};

const parseCriteria = (v: unknown): SearchCriteria => {
  const r = searchCriteriaSchema.safeParse(v ?? {});
  return r.success ? r.data : {};
};

export async function getNewArrivalMailSetting(auth: AuthContext): Promise<NewArrivalMailSettingView> {
  const s = await prisma.newArrivalMailSetting.findUnique({ where: { memberId: auth.memberId } });
  return {
    enabled: s?.enabled ?? true,
    projectEnabled: s?.projectEnabled ?? true,
    engineerEnabled: s?.engineerEnabled ?? true,
    projectCriteria: parseCriteria(s?.projectCriteria),
    engineerCriteria: parseCriteria(s?.engineerCriteria),
    email: auth.email,
    startDate: newArrivalMailStart(),
    lastSentAt: s?.lastSentAt ?? null,
  };
}

// 空の条件（すべて）へ正規化: "all"・空文字・空配列を落とす
function normalizeCriteria(c: SearchCriteria | undefined): SearchCriteria {
  const out: SearchCriteria = {};
  if (!c) return out;
  if (c.q?.trim()) out.q = c.q.trim();
  const skills = (c.skills ?? []).map((s) => s.trim()).filter(Boolean);
  if (skills.length > 0) out.skills = skills;
  if (c.rateMin != null && c.rateMin > 0) out.rateMin = c.rateMin;
  if (c.rateMax != null && c.rateMax > 0) out.rateMax = c.rateMax;
  if (c.remote && c.remote !== "all") out.remote = c.remote;
  if (c.location && c.location !== "all") out.location = c.location;
  if (c.start && c.start !== "all") out.start = c.start;
  return out;
}

export async function updateNewArrivalMailSetting(
  auth: AuthContext,
  input: {
    enabled: boolean;
    projectEnabled?: boolean;
    engineerEnabled?: boolean;
    projectCriteria?: SearchCriteria;
    engineerCriteria?: SearchCriteria;
  }
) {
  const prev = await prisma.newArrivalMailSetting.findUnique({ where: { memberId: auth.memberId } });
  const data = {
    enabled: input.enabled,
    projectEnabled: input.projectEnabled ?? prev?.projectEnabled ?? true,
    engineerEnabled: input.engineerEnabled ?? prev?.engineerEnabled ?? true,
    projectCriteria: input.projectCriteria ? normalizeCriteria(input.projectCriteria) : (prev?.projectCriteria ?? undefined),
    engineerCriteria: input.engineerCriteria ? normalizeCriteria(input.engineerCriteria) : (prev?.engineerCriteria ?? undefined),
    // OFF → ON に戻したときは、その時点からの新着だけを送る（停止中の分をまとめて送らない）
    ...(prev && !prev.enabled && input.enabled ? { lastEvaluatedAt: new Date() } : {}),
  };
  await prisma.newArrivalMailSetting.upsert({
    where: { memberId: auth.memberId },
    create: { memberId: auth.memberId, tenantCompanyId: auth.companyId, ...data },
    update: data,
  });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "NewArrivalMailSettingUpdated",
    targetType: "CompanyMember",
    targetId: auth.memberId,
    metadata: { enabled: data.enabled, projectEnabled: data.projectEnabled, engineerEnabled: data.engineerEnabled },
  });
  return { ok: true };
}

// ワンクリック停止: 確認画面用（宛先の一部だけ返す）
export async function peekStopToken(token: string | undefined | null) {
  const memberId = verifyStopToken(token);
  if (!memberId) return null;
  const [member, setting] = await Promise.all([
    prisma.companyMember.findUnique({ where: { id: memberId }, include: { userAccount: { select: { email: true } } } }),
    prisma.newArrivalMailSetting.findUnique({ where: { memberId } }),
  ]);
  if (!member) return null;
  const [local, domain] = member.userAccount.email.split("@");
  return { emailHint: `${local.slice(0, 2)}***@${domain ?? ""}`, enabled: setting?.enabled ?? true };
}

// ワンクリック停止の実行（ログイン不要。トークンの署名で本人のリンクと確認する）
export async function stopNewArrivalMailByToken(token: string | undefined | null) {
  const memberId = verifyStopToken(token);
  if (!memberId) return { error: { code: "NOT_FOUND" as const, message: "リンクが無効です" } };
  const member = await prisma.companyMember.findUnique({ where: { id: memberId } });
  if (!member) return { error: { code: "NOT_FOUND" as const, message: "リンクが無効です" } };
  await prisma.newArrivalMailSetting.upsert({
    where: { memberId },
    create: { memberId, tenantCompanyId: member.companyId, enabled: false },
    update: { enabled: false },
  });
  await audit({
    tenantCompanyId: member.companyId,
    actorUserId: member.userAccountId,
    action: "NewArrivalMailStopped",
    targetType: "CompanyMember",
    targetId: memberId,
    metadata: { via: "mail_link" },
  });
  return { ok: true };
}

// ---- 新着の検知（全社共通。配信開始前も動かし、開始時に過去の掲載を新着扱いしないようにする）----

export async function registerNewArrivals(now = new Date()): Promise<number> {
  const projects = await prisma.$executeRaw`
    INSERT INTO "new_arrival_items" ("kind", "targetId", "tenantCompanyId", "firstSeenAt")
    SELECT 'PROJECT'::"SavedSearchKind", "id", "tenantCompanyId", ${now} FROM "projects" WHERE "status" = 'PUBLISHED'
    ON CONFLICT DO NOTHING`;
  const engineers = await prisma.$executeRaw`
    INSERT INTO "new_arrival_items" ("kind", "targetId", "tenantCompanyId", "firstSeenAt")
    SELECT 'ENGINEER'::"SavedSearchKind", "id", "tenantCompanyId", ${now} FROM "engineers"
    WHERE "status" = 'PUBLISHED' AND "deletedAt" IS NULL
    ON CONFLICT DO NOTHING`;
  return projects + engineers;
}

// ---- 配信 ----

export type NewArrivalRunSummary = { registered: number; evaluated: number; sent: number; items: number; skipped: number };

type ProjectCard = Awaited<ReturnType<typeof listProjects>>["items"][number];
type EngineerCard = Awaited<ReturnType<typeof listEngineers>>["items"][number];

// 15分ごとの内部ジョブから呼ばれる。force=true は開始日・配信時刻に関係なく評価する（テスト・手動実行用）
export async function runNewArrivalDigest(opts?: { now?: Date; force?: boolean }): Promise<NewArrivalRunSummary> {
  const now = opts?.now ?? new Date();
  const summary: NewArrivalRunSummary = { registered: 0, evaluated: 0, sent: 0, items: 0, skipped: 0 };
  summary.registered = await registerNewArrivals(now);
  if (!opts?.force) {
    if (!isNewArrivalMailStarted(now, newArrivalMailStart())) return summary;
    if (!isDigestDue(now, null)) return summary; // 配信日・配信時間帯でなければ何もしない
  }

  const [members, settings, items] = await Promise.all([
    prisma.companyMember.findMany({
      where: { status: "ACTIVE", company: { status: "ACTIVE" } },
      include: { userAccount: true, roles: true, company: true },
    }),
    prisma.newArrivalMailSetting.findMany(),
    prisma.newArrivalItem.findMany({ where: { firstSeenAt: { gt: new Date(now.getTime() - LOOKBACK_MS), lte: now } } }),
  ]);
  const settingOf = new Map(settings.map((s) => [s.memberId, s]));
  const defaultSince = previousDeliveryStart(now);
  // 公開一覧は企業単位で同じ（Level 1 表示と掲載企業名の可否は企業のプランと取引先関係で決まる）ため使い回す
  const projectCache = new Map<string, Promise<ProjectCard[]>>();
  const engineerCache = new Map<string, Promise<EngineerCard[]>>();

  for (const m of members) {
    const setting = settingOf.get(m.id);
    if (setting && !setting.enabled) {
      summary.skipped++;
      continue;
    }
    if (!opts?.force && !isDigestDue(now, setting?.lastEvaluatedAt ?? null)) {
      summary.skipped++;
      continue;
    }
    try {
      const auth: AuthContext = {
        userAccountId: m.userAccountId,
        userName: m.userAccount.name,
        email: m.userAccount.email,
        memberId: m.id,
        companyId: m.companyId,
        companyName: m.company.name,
        roles: m.roles.map((r) => r.role),
        plan: effectivePlan(m.company, now),
        mfaEnabled: false,
        mfaRequired: false,
        ipAllowList: [],
      };
      const lower = new Date(now.getTime() - LOOKBACK_MS);
      const cursor = setting?.lastEvaluatedAt ?? defaultSince;
      const since = cursor < lower ? lower : cursor;
      const fresh = items.filter((i) => i.firstSeenAt > since && i.tenantCompanyId !== m.companyId);
      const idsOf = (kind: "PROJECT" | "ENGINEER") => new Set(fresh.filter((i) => i.kind === kind).map((i) => i.targetId));

      let projects: ProjectCard[] = [];
      let projectCriteria: SearchCriteria = {};
      const projectIds = idsOf("PROJECT");
      if ((setting?.projectEnabled ?? true) && projectIds.size > 0 && hasPermission(auth.roles, "project.read")) {
        projectCriteria = parseCriteria(setting?.projectCriteria);
        const terms = await expandCriteriaTerms(projectCriteria);
        if (!projectCache.has(m.companyId)) projectCache.set(m.companyId, listProjects(auth, "public").then((r) => r.items));
        projects = (await projectCache.get(m.companyId)!).filter(
          (p) => projectIds.has(p.id) && matchProjectCriteria(p, projectCriteria, terms, now)
        );
      }

      let engineers: EngineerCard[] = [];
      let engineerCriteria: SearchCriteria = {};
      const engineerIds = idsOf("ENGINEER");
      if ((setting?.engineerEnabled ?? true) && engineerIds.size > 0 && hasPermission(auth.roles, "engineer.read.masked")) {
        engineerCriteria = parseCriteria(setting?.engineerCriteria);
        const terms = await expandCriteriaTerms(engineerCriteria);
        if (!engineerCache.has(m.companyId)) engineerCache.set(m.companyId, listEngineers(auth, "public").then((r) => r.items));
        engineers = (await engineerCache.get(m.companyId)!).filter(
          (e) => engineerIds.has(e.id) && matchEngineerCriteria(e, engineerCriteria, terms, now)
        );
      }

      const total = projects.length + engineers.length;
      if (total > 0) {
        const base = appBaseUrl();
        const searchUrl = (path: string, c: SearchCriteria) => {
          const q = criteriaToQuery(c);
          return `${base}${path}${q ? `?${q}` : ""}`;
        };
        const mail = buildNewArrivalMail({
          userName: m.userAccount.name,
          baseUrl: base,
          stopUrl: stopUrl(m.id),
          projects: { items: projects, condition: describeCriteria(projectCriteria), searchUrl: searchUrl("/projects", projectCriteria) },
          engineers: { items: engineers, condition: describeCriteria(engineerCriteria), searchUrl: searchUrl("/engineers", engineerCriteria) },
        });
        await sendMail({ to: m.userAccount.email, subject: mail.subject, body: mail.body });
        summary.sent++;
        summary.items += total;
      }
      await prisma.newArrivalMailSetting.upsert({
        where: { memberId: m.id },
        create: { memberId: m.id, tenantCompanyId: m.companyId, lastEvaluatedAt: now, ...(total > 0 ? { lastSentAt: now } : {}) },
        update: { lastEvaluatedAt: now, ...(total > 0 ? { lastSentAt: now } : {}) },
      });
      summary.evaluated++;
    } catch (e) {
      // 記録に個人情報（宛先・氏名）を含めない
      await reportSystemError({
        source: "API",
        message: `新着メールの配信に失敗: ${errorMessageOf(e)}`,
        error: e,
        tenantCompanyId: m.companyId,
        targetType: "CompanyMember",
        targetId: m.id,
      });
    }
  }
  return summary;
}
