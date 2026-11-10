// 営業担当（人材・案件の受信通知の第一宛先。2026-11-10 郭指示）
// - 指定された担当者が自社のアクティブな担当者であることを確認する（他社の担当者 ID や退職者は拒否）
// - 未指定（undefined）は「登録者＝操作者」を既定にする。null は明示的に空にする（更新時）
import { prisma } from "@/server/db";
import type { AuthContext } from "@/server/auth/session";

export const SALES_MEMBER_INVALID = "営業担当には自社の有効な担当者を指定してください";

export async function resolveSalesMemberId(
  auth: AuthContext,
  salesMemberId: string | null | undefined,
  fallback: string | null
): Promise<{ id: string | null } | { error: string }> {
  if (salesMemberId === undefined) return { id: fallback };
  if (salesMemberId === null || salesMemberId === "") return { id: null };
  const member = await prisma.companyMember.findFirst({
    where: { id: salesMemberId, companyId: auth.companyId, status: "ACTIVE" },
    select: { id: true },
  });
  return member ? { id: member.id } : { error: SALES_MEMBER_INVALID };
}

// 登録・編集フォームの「営業担当」選択肢（自社のアクティブな担当者）
export async function listSalesMemberOptions(auth: AuthContext): Promise<{ id: string; name: string }[]> {
  const members = await prisma.companyMember.findMany({
    where: { companyId: auth.companyId, status: "ACTIVE" },
    include: { userAccount: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });
  return members.map((m) => ({ id: m.id, name: m.userAccount.name }));
}

// 表示用: 担当者名（自社の担当者のみ。退職者も名前は返す）
export async function salesMemberName(memberId: string | null | undefined): Promise<string | null> {
  if (!memberId) return null;
  const m = await prisma.companyMember.findUnique({ where: { id: memberId }, include: { userAccount: { select: { name: true } } } });
  return m?.userAccount.name ?? null;
}
