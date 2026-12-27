// 統合テスト用フィクスチャ
import { prisma } from "@/server/db";
import type { AuthContext } from "@/server/auth/session";

export async function truncateAll() {
  // 安全ガード: 実際の接続先DB名を確認し、テストDB以外なら即座に中断する
  const [{ current_database }] = await prisma.$queryRawUnsafe<{ current_database: string }[]>(
    "SELECT current_database()"
  );
  if (!current_database.endsWith("_test")) {
    throw new Error(
      `FATAL: テストがテストDB以外（${current_database}）に接続しています。TRUNCATE を中止しました`
    );
  }
  // 追記型監査を含め全テーブルを初期化（テストDB専用）
  const tables = [
    "inquiry_messages",
    "inquiries",
    "plan_requests",
    "email_verifications",
    "phone_verifications",
    "plan_invoices",
    "scout_batches",
    "skill_sheet_templates",
    "webhooks",
    "mfa_challenges",
    "user_mfa",
    "company_security_settings",
    "new_arrival_mail_settings",
    "new_arrival_items",
    "saved_search_hits",
    "saved_searches",
    "api_tokens",
    "audit_events",
    "reports",
    "prospect_contacts",
    "company_relationships",
    "privacy_requests",
    "invoices",
    "platform_fees",
    "work_months",
    "contracts",
    "interviews",
    "meeting_rooms",
    "entry_messages",
    "disclosures",
    "entries",
    "matching_results",
    "engineer_analyses",
    "company_analyses",
    "pii_token_maps",
    "extraction_results",
    "ingestion_jobs",
    "source_documents",
    "person_consents",
    "engineer_skills",
    "engineers",
    "project_skills",
    "projects",
    "sessions",
    "company_member_roles",
    "company_members",
    "user_accounts",
    "companies",
  ];
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t}"`).join(", ")} CASCADE`);
}

let seq = 0;

// 企業 + オーナーアカウントを作成し、指定ロールの AuthContext を返す。
// 承認日は90日前に設定する（新規企業30日間無料の対象外にし、手数料テストの前提を保つ。
// 無料期間のテストでは approvedAt を明示的に更新すること）
export async function makeCompany(name: string, roles: string[] = ["OWNER"]): Promise<AuthContext> {
  seq++;
  const company = await prisma.company.create({
    data: {
      name,
      companyType: "CORPORATION",
      status: "ACTIVE",
      approvedAt: new Date(Date.now() - 90 * 86_400_000),
    },
  });
  const account = await prisma.userAccount.create({
    data: { email: `user${seq}-${Date.now()}@test.example`, passwordHash: "x", name: `担当者${seq}` },
  });
  const member = await prisma.companyMember.create({
    data: { companyId: company.id, userAccountId: account.id },
  });
  await prisma.companyMemberRole.createMany({
    data: roles.map((role) => ({ memberId: member.id, role: role as never })),
  });
  return {
    userAccountId: account.id,
    userName: account.name,
    email: account.email,
    memberId: member.id,
    companyId: company.id,
    companyName: company.name,
    roles,
    plan: "FREE",
    mfaEnabled: false,
    mfaRequired: false,
    ipAllowList: [],
  };
}

// 企業のプランを変更し、更新後の AuthContext を返す（PRO版仕様書 §5 のテスト用）
export async function setPlan(
  base: AuthContext,
  plan: "FREE" | "TRIAL" | "PRO",
  planExpiresAt: Date | null = null
): Promise<AuthContext> {
  await prisma.company.update({
    where: { id: base.companyId },
    data: { plan, planExpiresAt, planStartedAt: plan === "FREE" ? null : new Date() },
  });
  const effective = plan !== "FREE" && planExpiresAt && planExpiresAt < new Date() ? "FREE" : plan;
  return { ...base, plan: effective };
}

// 同一企業に別ロールの担当者を追加した AuthContext
export async function addMemberWithRoles(base: AuthContext, roles: string[]): Promise<AuthContext> {
  seq++;
  const account = await prisma.userAccount.create({
    data: { email: `user${seq}-${Date.now()}@test.example`, passwordHash: "x", name: `担当者${seq}` },
  });
  const member = await prisma.companyMember.create({
    data: { companyId: base.companyId, userAccountId: account.id },
  });
  await prisma.companyMemberRole.createMany({
    data: roles.map((role) => ({ memberId: member.id, role: role as never })),
  });
  return { ...base, userAccountId: account.id, userName: account.name, email: account.email, memberId: member.id, roles, mfaEnabled: false };
}

export const futureDate = (days: number) => new Date(Date.now() + days * 86_400_000);
export const iso = (d: Date) => d.toISOString().slice(0, 10);
