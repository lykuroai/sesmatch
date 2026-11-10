// エントリー・双方承認・段階開示・メッセージ・面談（§20, §21）

import { readFile } from "fs/promises";
import { Prisma, RoleCode } from "@prisma/client";
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { hasPermission } from "@/server/auth/rbac";
import { sendMail, appBaseUrl } from "@/server/mail";
import type { AuthContext } from "@/server/auth/session";
import {
  applyApproval,
  canDecline,
  canMoveToConditions,
  canScheduleInterview,
  sideOf,
  type Side,
} from "@/server/entries/logic";
import { detectContactInfo } from "@/server/pipeline/pii";
import { DISPATCH_CONTRACT_TYPE } from "@/lib/constants";
import { hasValidConsent, serializeEngineer } from "./engineers";
import { companyNameMap } from "./companies";
import { hasFeature } from "@/server/plan/features";
import { dispatchWebhooks } from "./webhooks";
import { serializeProject } from "./projects";
import { engineerNotifyText, projectNotifyText, type EngineerForNotify, type ProjectForNotify } from "@/server/entries/notify-text";
import { guestWindow } from "@/server/meeting/jitsi";

const ENTRY_INCLUDE = {
  project: { include: { skills: true } },
  engineer: { include: { skills: true, consents: true, skillSheetDocument: { select: { filename: true } } } },
  messages: { orderBy: { createdAt: "asc" as const } },
  interviews: { orderBy: { scheduledAt: "asc" as const } },
  disclosure: true,
  contract: { select: { id: true, status: true } },
};

type EntryWithRels = Prisma.EntryGetPayload<{ include: typeof ENTRY_INCLUDE }>;

// 開示制御付きシリアライズ:
// - 双方承認前: 相手企業名は非開示、人材は Level 1（§10, §20.3）
// - 開示後: Disclosure のスナップショットを双方に同時開示。
//   ただし企業名は社名変更を反映するため常に最新（companyNames）を優先し、スナップショットはフォールバック
export function serializeEntry(
  e: EntryWithRels,
  auth: AuthContext,
  companyNames?: Map<string, string>
) {
  const side = sideOf(e, auth.companyId);
  if (!side) return null; // 当事者以外は 404 相当（§29）
  const disclosed = e.disclosure != null;
  const payload = (e.disclosure?.payload ?? null) as {
    engineerName?: string;
    engineerRateYen?: number;
    demandCompanyName?: string;
    supplyCompanyName?: string;
  } | null;

  return {
    id: e.id,
    type: e.type,
    status: e.status,
    side, // 自社の立場
    createdByOwn: e.createdByCompanyId === auth.companyId,
    note: e.note,
    subtierApproved: e.subtierApproved,
    supplyApproved: e.supplyApprovedAt != null,
    demandApproved: e.demandApprovedAt != null,
    declinedReason: e.declinedReason,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
    // 自社側の担当者: 自社起点のエントリーは申請者、他社起点は自社リソース（案件/人材）の営業担当（未設定なら登録者）
    responsibleMemberId:
      e.createdByCompanyId === auth.companyId
        ? e.createdByMemberId
        : ((side === "DEMAND" ? e.project : e.engineer).salesMemberId ??
          (side === "DEMAND" ? e.project : e.engineer).createdByMemberId ??
          (side === "DEMAND" ? e.project : e.engineer).updatedByMemberId),
    contract: e.contract ? { id: e.contract.id, status: e.contract.status } : null,
    project: serializeProject(e.project, auth),
    engineer: serializeEngineer(e.engineer, auth),
    // ---- Level 2 開示（双方承認後のみ §20.3）----
    disclosure: disclosed
      ? {
          engineerName: payload?.engineerName,
          engineerRateYen: payload?.engineerRateYen,
          demandCompanyName:
            companyNames?.get(e.demandCompanyId) ?? payload?.demandCompanyName,
          supplyCompanyName:
            companyNames?.get(e.supplyCompanyId) ?? payload?.supplyCompanyName,
          disclosedAt: e.disclosure!.createdAt,
          // 双方承認後は取込時の匿名化済み原文と添付ファイル名を相互開示する
          projectSourceText: e.project.maskedSourceText,
          engineerSourceText: e.engineer.maskedSourceText,
          skillSheetFilename: e.engineer.skillSheetDocument?.filename ?? null,
        }
      : null,
    counterpartCompanyName: disclosed
      ? side === "DEMAND"
        ? (companyNames?.get(e.supplyCompanyId) ?? payload?.supplyCompanyName)
        : (companyNames?.get(e.demandCompanyId) ?? payload?.demandCompanyName)
      : hasFeature(auth, "company_name_display")
        ? // PRO 版は承認前でも相手の掲載企業名を明示（片方向。PRO版仕様書 §4.1）。
          // 人材氏名・実額等の Level 2 情報は従来どおり双方承認後のみ
          (companyNames?.get(side === "DEMAND" ? e.supplyCompanyId : e.demandCompanyId) ?? null)
        : null, // 基本版は承認前は非開示
    messages: e.messages.map((m) => ({
      id: m.id,
      own: m.senderCompanyId === auth.companyId,
      senderName: m.senderName,
      body: m.body,
      createdAt: m.createdAt,
      readAt: m.readAt, // 相手が開いた時刻（既読表示は PRO 版のみ。PRO版仕様書 §4.6）
    })),
    interviews: e.interviews.map((iv) => ({
      id: iv.id,
      scheduledAt: iv.scheduledAt,
      method: iv.method,
      note: iv.note,
      status: iv.status,
      // Web 会議（PRO版仕様書 §4.8）: 会議室の有無と本人用 URL の有効期限のみ（トークンは返さない）
      meeting: iv.meetingProvider === "JITSI" && iv.meetingRoomId ? { guestExpiresAt: iv.guestExpiresAt } : null,
    })),
  };
}

export async function listEntries(auth: AuthContext) {
  const entries = await prisma.entry.findMany({
    where: {
      OR: [{ demandCompanyId: auth.companyId }, { supplyCompanyId: auth.companyId }],
    },
    include: ENTRY_INCLUDE,
    orderBy: { updatedAt: "desc" },
  });
  const names = await companyNameMap(
    entries.flatMap((e) => [e.demandCompanyId, e.supplyCompanyId])
  );
  return entries.map((e) => serializeEntry(e, auth, names)).filter(Boolean);
}

export async function getEntry(auth: AuthContext, id: string) {
  const e = await prisma.entry.findUnique({ where: { id }, include: ENTRY_INCLUDE });
  if (!e) return null;
  const names = await companyNameMap([e.demandCompanyId, e.supplyCompanyId]);
  return serializeEntry(e, auth, names);
}

// エントリー受信通知: 受信対象（提案=案件、スカウト=人材）の営業担当へメール（2026-11-10 郭指示。未設定なら登録者）。
// 登録者が空白（既存データ）なら最終更新者、どちらも無効（未記録・退職等）なら
// 受信側企業の entry.approve 権限を持つアクティブ担当者全員へフォールバック。
// 双方承認前のため相手企業名・人材氏名等の Level 2 情報は含めない（§10, §20.3）。
// 通知の失敗はエントリー作成を失敗させない。
type NotifyMember = Prisma.CompanyMemberGetPayload<{ include: { userAccount: true } }>;

// 通知先の解決: 指定された担当者ID（優先順）のうち、対象企業に属するアクティブな担当者を返す。
// 誰も有効でなければ、対象企業の entry.approve 権限を持つアクティブ担当者全員へフォールバック。
async function resolveNotifyMembers(
  companyId: string,
  preferredMemberIds: (string | null | undefined)[],
  options: { union?: boolean } = {}
): Promise<NotifyMember[]> {
  const ids = [...new Set(preferredMemberIds.filter((id): id is string => !!id))];
  let members: NotifyMember[] = [];
  if (options.union) {
    if (ids.length > 0) {
      members = await prisma.companyMember.findMany({
        where: { id: { in: ids }, companyId, status: "ACTIVE" },
        include: { userAccount: true },
      });
    }
  } else {
    for (const memberId of ids) {
      members = await prisma.companyMember.findMany({
        where: {
          id: memberId,
          companyId, // 対象企業に属することを確認
          status: "ACTIVE",
        },
        include: { userAccount: true },
      });
      if (members.length > 0) break;
    }
  }
  if (members.length === 0) {
    const approverRoles = Object.values(RoleCode).filter((role) =>
      hasPermission([role], "entry.approve")
    );
    members = await prisma.companyMember.findMany({
      where: {
        companyId,
        status: "ACTIVE",
        roles: { some: { role: { in: approverRoles } } },
      },
      include: { userAccount: true },
    });
  }
  return members;
}

async function notifyEntryReceived(
  entry: { id: string; type: string; demandCompanyId: string; supplyCompanyId: string },
  project: ProjectForNotify & { salesMemberId: string | null; createdByMemberId: string | null; updatedByMemberId: string | null },
  engineer: EngineerForNotify & { salesMemberId: string | null; createdByMemberId: string | null; updatedByMemberId: string | null },
  // 申込者からのメッセージ（一斉スカウトのスカウト文＝最初のメッセージ、または申込み時の自由記述）。
  // 保存前に連絡先検査（§21）を通っている本文のみ渡す（2026-11-10 郭指示: スカウト文もメールに載せる）
  senderText?: string | null
) {
  try {
    const receivingCompanyId =
      entry.type === "PROPOSAL" ? entry.demandCompanyId : entry.supplyCompanyId;
    const target = entry.type === "PROPOSAL" ? project : engineer;
    const members = await resolveNotifyMembers(receivingCompanyId, [
      target.salesMemberId,
      target.createdByMemberId,
      target.updatedByMemberId,
    ]);
    // 相手対象の情報を本文に載せる（提案=人材の Level 1 情報、スカウト=案件の情報。2026-11-10 郭指示）
    const detail =
      entry.type === "PROPOSAL"
        ? `貴社案件「${project.name}」（${project.code}）への商談の申込み（人材のご提案）が届きました。
提案人材コード: ${engineer.code}

${engineerNotifyText(engineer)}`
        : `貴社人材（${engineer.code}）への商談の申込み（案件のご提案）が届きました。
対象案件: 「${project.name}」（${project.code}）

${projectNotifyText(project)}`;
    const senderBlock = senderText?.trim()
      ? `

■ 申込者からのメッセージ
${senderText.trim()}`
      : "";
    // PRO: Slack/Teams 通知（Level 1 の範囲のみ。PRO版仕様書 §4.9）
    dispatchWebhooks(receivingCompanyId, {
      event: "entry.received",
      title: entry.type === "PROPOSAL" ? "案件への商談申込みが届きました" : "人材への商談申込みが届きました",
      text: `案件「${project.name}」（${project.code}） × 人材 ${engineer.code}`,
      url: `${appBaseUrl()}/entries/${entry.id}`,
    });
    await Promise.all(
      members.map((m) =>
        sendMail({
          to: m.userAccount.email,
          subject:
            entry.type === "PROPOSAL"
              ? "【SES DirectMatch】案件への商談の申込みが届きました"
              : "【SES DirectMatch】人材への商談の申込みが届きました",
          body: `${m.userAccount.name} 様

${detail}${senderBlock}

以下のURLから商談の内容をご確認ください。
${appBaseUrl()}/entries/${entry.id}`,
        })
      )
    );
  } catch (e) {
    console.error(`[mail] エントリー受信通知の送信に失敗 entryId=${entry.id}`, e);
  }
}

// メッセージ受信通知: 相手企業の担当者へメール。
// 宛先は「この商談で相手企業からメッセージを送った担当者」「相手企業が商談を申し込んだ場合はその申込者」「相手企業側の対象の営業担当」
// 「相手企業側の対象（案件 or 人材）の登録者・最終更新者」の和集合。誰も有効でなければ承認権限者全員。
// 双方承認前は相手企業名・人材氏名等の Level 2 情報を含めない（送信者は担当者名のみ）（§10, §20.3）。
// 通知の失敗はメッセージ送信を失敗させない。
async function notifyMessageReceived(
  entry: {
    id: string;
    demandCompanyId: string;
    supplyCompanyId: string;
    createdByCompanyId: string;
    createdByMemberId: string;
    project: { name: string; code: string; salesMemberId: string | null; createdByMemberId: string | null; updatedByMemberId: string | null };
    engineer: { code: string; salesMemberId: string | null; createdByMemberId: string | null; updatedByMemberId: string | null };
  },
  message: { senderCompanyId: string; senderName: string; body: string }
) {
  try {
    const receivingCompanyId =
      message.senderCompanyId === entry.demandCompanyId ? entry.supplyCompanyId : entry.demandCompanyId;
    const target = receivingCompanyId === entry.demandCompanyId ? entry.project : entry.engineer;
    const priorSenders = await prisma.entryMessage.findMany({
      where: { entryId: entry.id, senderCompanyId: receivingCompanyId },
      select: { senderMemberId: true },
      distinct: ["senderMemberId"],
    });
    const members = await resolveNotifyMembers(
      receivingCompanyId,
      [
        ...priorSenders.map((m) => m.senderMemberId),
        entry.createdByCompanyId === receivingCompanyId ? entry.createdByMemberId : null,
        target.salesMemberId, // 営業担当（2026-11-10）
        target.createdByMemberId,
        target.updatedByMemberId,
      ],
      { union: true }
    );
    // PRO: Slack/Teams 通知（メッセージ本文は含めない。PRO版仕様書 §4.9）
    dispatchWebhooks(receivingCompanyId, {
      event: "message.received",
      title: "商談に新しいメッセージが届きました",
      text: `案件「${entry.project.name}」（${entry.project.code}） × 人材 ${entry.engineer.code}`,
      url: `${appBaseUrl()}/entries/${entry.id}`,
    });
    await Promise.all(
      members.map((m) =>
        sendMail({
          to: m.userAccount.email,
          subject: "【SES DirectMatch】商談に新しいメッセージが届きました",
          body: `${m.userAccount.name} 様

商談（案件「${entry.project.name}」（${entry.project.code}） × 人材 ${entry.engineer.code}）に
${message.senderName} 様から新しいメッセージが届きました。

----------------------------------------
${message.body}
----------------------------------------

返信は以下のURLから商談画面で行ってください（このメールに返信しても相手には届きません）。
${appBaseUrl()}/entries/${entry.id}`,
        })
      )
    );
  } catch (e) {
    console.error(`[mail] メッセージ受信通知の送信に失敗 entryId=${entry.id}`, e);
  }
}

// Level 2 開示後の添付ファイル（職務経歴書原本）取得: エントリー当事者のみ、
// 双方承認（Disclosure 作成）後のみ。片側承認のみでの開示は禁止（§20.3）
export async function getEntrySkillSheetFile(auth: AuthContext, entryId: string) {
  const e = await prisma.entry.findUnique({
    where: { id: entryId },
    include: { disclosure: true, engineer: { include: { skillSheetDocument: true } } },
  });
  if (!e || !sideOf(e, auth.companyId)) return null; // 当事者以外は 404 相当（§29）
  if (!e.disclosure) return null;
  const doc = e.engineer.skillSheetDocument;
  if (!doc) return null;
  const content = await readFile(doc.storagePath).catch(() => null);
  if (!content) return null;
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "SkillSheetDownloaded",
    targetType: "Entry",
    targetId: e.id,
    metadata: { engineerId: e.engineerId },
  });
  return { filename: doc.filename, mimeType: doc.mimeType, content };
}

export type CreateEntryInput = {
  type: "PROPOSAL" | "SCOUT";
  // 最初のメッセージ本文（一斉スカウトのスカウト文）。呼び出し側で連絡先検査（§21）済みであること。
  // 商談の EntryMessage として保存し、受信通知メールにも載せる
  message?: string;
  projectId: string;
  engineerId: string;
  note?: string;
  subtierApproved?: boolean;
};

export async function createEntry(auth: AuthContext, input: CreateEntryInput) {
  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
    include: { skills: true },
  });
  const engineer = await prisma.engineer.findUnique({
    where: { id: input.engineerId },
    include: { consents: true, skills: true }, // skills は受信通知メールの人材情報（Level 1）用
  });
  if (!project || !engineer) return { error: { code: "NOT_FOUND" as const } };
  // 論理削除済み人材（本人削除請求 §26）はエントリー対象外。存在推測を防ぐため 404 を返す
  if (engineer.deletedAt) return { error: { code: "NOT_FOUND" as const } };

  // 自由記述 note の連絡先検査（§21）: 相互承認前の中抜き（直接連絡の誘導）を防ぐ。
  // メッセージと同じ基準で、連絡先を含む場合は保存せず修正要求＋監査記録とする。
  if (input.note) {
    const findings = detectContactInfo(input.note);
    if (findings.length > 0) {
      await audit({
        tenantCompanyId: auth.companyId,
        actorUserId: auth.userAccountId,
        action: "ContactInfoBlocked",
        targetType: "Entry",
        targetId: input.engineerId,
        metadata: { kinds: findings, field: "note" },
      });
      return {
        error: {
          code: "PII_VALIDATION_FAILED" as const,
          message: `補足メモに連絡先情報（${findings.join(", ")}）を含めることはできません。修正してください`,
        },
      };
    }
  }

  if (input.type === "PROPOSAL") {
    // 自社人材を他社案件へ提案
    if (engineer.tenantCompanyId !== auth.companyId)
      return { error: { code: "FORBIDDEN" as const, message: "自社管理人材のみ提案できます" } };
    if (project.tenantCompanyId === auth.companyId)
      return { error: { code: "VALIDATION_ERROR" as const, message: "自社案件への提案はできません" } };
    if (project.status !== "PUBLISHED")
      return { error: { code: "NOT_FOUND" as const } };
  } else {
    // 他社人材へ自社案件を提案（商談を申し込む）
    if (project.tenantCompanyId !== auth.companyId)
      return { error: { code: "FORBIDDEN" as const, message: "自社案件のみ商談を申し込めます" } };
    if (engineer.tenantCompanyId === auth.companyId)
      return { error: { code: "VALIDATION_ERROR" as const, message: "自社人材への商談申込みは不要です" } };
    if (engineer.status !== "PUBLISHED") return { error: { code: "NOT_FOUND" as const } };
  }

  // 終了（クローズ）した案件は商談申込み不可（進行状態は手動設定）
  if (project.workflowStatus === "ENDED")
    return { error: { code: "VALIDATION_ERROR" as const, message: "終了した案件には商談を申し込めません" } };

  // 公開状態・本人同意（§19.1）
  if (engineer.status !== "PUBLISHED" || !hasValidConsent(engineer.consents))
    return {
      error: { code: "CONSENT_REQUIRED" as const, message: "人材が公開状態でないか、有効な本人同意がありません" },
    };

  // 受入所属区分（§12）
  if (project.acceptedTypes.length > 0 && !project.acceptedTypes.includes(engineer.affiliationType))
    return {
      error: { code: "VALIDATION_ERROR" as const, message: "この案件の受入所属区分の対象外です" },
    };

  // 労働者派遣の案件（基本契約第4条）: 供給側企業の直接雇用（自社社員）のみ提案可。
  // 一社下・再委託先・個人事業主の人材は派遣できない（二重派遣・違法な労働者供給の防止）。
  // 供給側企業には有効な労働者派遣事業許可（番号・有効期限）と派遣元責任者の登録が必須
  if (project.contractType === DISPATCH_CONTRACT_TYPE) {
    if (engineer.affiliationType !== "EMPLOYEE")
      return {
        error: {
          code: "VALIDATION_ERROR" as const,
          message:
            "労働者派遣の案件には供給側企業が直接雇用する人材（自社社員）のみ提案できます（一社下・再委託先等の人材は派遣できません）",
        },
      };
    const supplyCompany = await prisma.company.findUniqueOrThrow({
      where: { id: engineer.tenantCompanyId },
    });
    if (!supplyCompany.dispatchLicenseNumber)
      return {
        error: {
          code: "VALIDATION_ERROR" as const,
          message: "労働者派遣事業許可番号が未登録です（設定 > 企業情報で登録してください）",
        },
      };
    if (!supplyCompany.dispatchLicenseExpiry || supplyCompany.dispatchLicenseExpiry < new Date())
      return {
        error: {
          code: "VALIDATION_ERROR" as const,
          message: "労働者派遣事業許可の有効期限が未登録または期限切れです",
        },
      };
    if (!supplyCompany.dispatchManagerName)
      return {
        error: {
          code: "VALIDATION_ERROR" as const,
          message: "派遣元責任者が未登録です（設定 > 企業情報で登録してください）",
        },
      };
  }

  // 一社下（§12.4）: 案件側の一社下可、直接契約確認済みの一社下関係、案件単位の承認が必須
  if (engineer.affiliationType === "SUBTIER1") {
    if (!project.allowSubtier)
      return { error: { code: "VALIDATION_ERROR" as const, message: "一社下不可の案件です" } };
    const rel = await prisma.companyRelationship.findFirst({
      where: { companyId: engineer.tenantCompanyId, type: "SUBTIER", contractConfirmed: true },
    });
    if (!rel)
      return {
        error: {
          code: "VALIDATION_ERROR" as const,
          message: "直接契約が確認済みの一社下企業関係が登録されていません（企業間関係で登録してください）",
        },
      };
    if (!input.subtierApproved)
      return {
        error: {
          code: "VALIDATION_ERROR" as const,
          message: "案件単位の一社下企業承認が必要です",
        },
      };
  }

  const demandCompanyId = project.tenantCompanyId;
  const supplyCompanyId = engineer.tenantCompanyId;

  try {
    const entry = await prisma.entry.create({
      data: {
        type: input.type,
        // 申請側の承認は提出時に記録（提案=供給側承認、スカウト=需要側承認）
        status: input.type === "PROPOSAL" ? "SUPPLY_APPROVED" : "DEMAND_APPROVED",
        projectId: project.id,
        engineerId: engineer.id,
        demandCompanyId,
        supplyCompanyId,
        createdByCompanyId: auth.companyId,
        createdByMemberId: auth.memberId,
        note: input.note,
        subtierApproved: input.subtierApproved ?? false,
        supplyApprovedAt: input.type === "PROPOSAL" ? new Date() : null,
        demandApprovedAt: input.type === "SCOUT" ? new Date() : null,
      },
      include: ENTRY_INCLUDE,
    });
    await audit({
      tenantCompanyId: auth.companyId,
      actorUserId: auth.userAccountId,
      action: "EntrySubmitted",
      targetType: "Entry",
      targetId: entry.id,
      metadata: { type: input.type, projectId: project.id, engineerId: engineer.id },
    });
    if (input.message?.trim()) {
      await prisma.entryMessage.create({
        data: {
          entryId: entry.id,
          senderCompanyId: auth.companyId,
          senderMemberId: auth.memberId,
          senderName: auth.userName,
          body: input.message.trim(),
        },
      });
    }
    await notifyEntryReceived(entry, project, engineer, input.message ?? input.note);
    return {
      entry: serializeEntry(
        entry,
        auth,
        await companyNameMap([entry.demandCompanyId, entry.supplyCompanyId])
      ),
    };
  } catch (e) {
    // 重複応募ブロック（§18）
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      return {
        error: { code: "DUPLICATE_ENTRY" as const, message: "同一人材×同一案件の商談が既に存在します" },
      };
    throw e;
  }
}

// 双方承認（§20.3）: 承認確認と Level 2 開示レコード作成を同一トランザクションで行う。
// 冪等性: 状態条件付き updateMany で並行承認の二重処理を防ぐ（§34）。
export async function approveEntry(auth: AuthContext, entryId: string) {
  const result = await prisma.$transaction(async (tx) => {
    const entry = await tx.entry.findUnique({ where: { id: entryId } });
    if (!entry) return { error: { code: "NOT_FOUND" as const } };
    const side = sideOf(entry, auth.companyId);
    if (!side) return { error: { code: "NOT_FOUND" as const } }; // 当事者外は404（§29）

    const approval = applyApproval(entry, side);
    if (!approval.ok)
      return {
        error: {
          code: "VERSION_CONFLICT" as const,
          message: approval.error === "ALREADY_APPROVED" ? "既に承認済みです" : "承認可能な状態ではありません",
        },
      };

    // 楽観的条件付き更新: 同時実行時はどちらか一方のみ成功する
    const field = side === "SUPPLY" ? "supplyApprovedAt" : "demandApprovedAt";
    const updated = await tx.entry.updateMany({
      where: { id: entryId, [field]: null, status: entry.status },
      data: { [field]: new Date(), status: approval.nextStatus },
    });
    if (updated.count !== 1)
      return { error: { code: "VERSION_CONFLICT" as const, message: "同時更新が発生しました。再読み込みしてください" } };

    if (approval.mutual) {
      // Level 2 開示スナップショット（相互・同時開示 §10, §20.3）
      const [engineer, demandCompany, supplyCompany] = await Promise.all([
        tx.engineer.findUniqueOrThrow({ where: { id: entry.engineerId } }),
        tx.company.findUniqueOrThrow({ where: { id: entry.demandCompanyId } }),
        tx.company.findUniqueOrThrow({ where: { id: entry.supplyCompanyId } }),
      ]);
      await tx.disclosure.create({
        data: {
          entryId,
          level: 2,
          payload: {
            engineerName: engineer.name,
            engineerRateYen: engineer.desiredRateYen,
            demandCompanyName: demandCompany.name,
            supplyCompanyName: supplyCompany.name,
          },
        },
      });
      // 商談開始に連動して案件・人材の状態を「商談中」へ（成約・稼働中などは上書きしない）
      await Promise.all([
        tx.engineer.updateMany({
          where: { id: entry.engineerId, workStatus: "PROPOSING" },
          data: { workStatus: "NEGOTIATING" },
        }),
        tx.project.updateMany({
          where: { id: entry.projectId, workflowStatus: "RECRUITING" },
          data: { workflowStatus: "NEGOTIATING" },
        }),
      ]);
    }
    return { ok: true as const, mutual: approval.mutual, side };
  });

  if ("error" in result) return result;

  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: result.mutual ? "MutualApprovalCompleted" : "EntryApproved",
    targetType: "Entry",
    targetId: entryId,
    metadata: { side: result.side },
  });
  if (result.mutual) {
    // PRO: 双方承認（商談開始）を両社へ Slack/Teams 通知（PRO版仕様書 §4.9）
    const e = await prisma.entry.findUnique({ where: { id: entryId }, include: { project: { select: { name: true, code: true } }, engineer: { select: { code: true } } } });
    if (e) {
      const payload = {
        event: "entry.approved" as const,
        title: "双方承認が成立し、商談が開始されました",
        text: `案件「${e.project.name}」（${e.project.code}） × 人材 ${e.engineer.code}`,
        url: `${appBaseUrl()}/entries/${entryId}`,
      };
      dispatchWebhooks(e.demandCompanyId, payload);
      dispatchWebhooks(e.supplyCompanyId, payload);
    }
  }
  return result;
}

export async function declineEntry(auth: AuthContext, entryId: string, reason: string | undefined, kind: "DECLINED" | "WITHDRAWN") {
  const entry = await prisma.entry.findUnique({ where: { id: entryId } });
  if (!entry || !sideOf(entry, auth.companyId)) return { error: { code: "NOT_FOUND" as const } };
  if (!canDecline(entry.status))
    return { error: { code: "VERSION_CONFLICT" as const, message: "この状態では操作できません" } };
  // 辞退は申請側、見送りは相手側
  const isCreator = entry.createdByCompanyId === auth.companyId;
  if (kind === "WITHDRAWN" && !isCreator)
    return { error: { code: "FORBIDDEN" as const, message: "辞退は申請側のみ可能です" } };
  if (kind === "DECLINED" && isCreator)
    return { error: { code: "FORBIDDEN" as const, message: "見送りは受信側のみ可能です" } };

  // 見送り・辞退理由も相手企業に表示されるため、開示（相互承認）前は連絡先検査を行う（§21）
  if (reason) {
    const disclosed = await prisma.disclosure.findUnique({ where: { entryId } });
    if (!disclosed) {
      const findings = detectContactInfo(reason);
      if (findings.length > 0) {
        await audit({
          tenantCompanyId: auth.companyId,
          actorUserId: auth.userAccountId,
          action: "ContactInfoBlocked",
          targetType: "Entry",
          targetId: entryId,
          metadata: { kinds: findings, field: "declinedReason" },
        });
        return {
          error: {
            code: "PII_VALIDATION_FAILED" as const,
            message: `理由に連絡先情報（${findings.join(", ")}）を含めることはできません。修正してください`,
          },
        };
      }
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.entry.update({
      where: { id: entryId },
      data: { status: kind, declinedReason: reason },
    });
    // 商談開始後の見送り・辞退は、他に進行中の商談がなければ「商談中」を元の状態へ戻す
    const NEGO_ACTIVE = [
      "MUTUALLY_APPROVED",
      "INTERVIEW",
      "CONDITIONS",
      "CONTRACTING",
      "ON_HOLD",
    ] as const;
    if ((NEGO_ACTIVE as readonly string[]).includes(entry.status)) {
      const [engineerActive, projectActive] = await Promise.all([
        tx.entry.count({ where: { engineerId: entry.engineerId, status: { in: [...NEGO_ACTIVE] } } }),
        tx.entry.count({ where: { projectId: entry.projectId, status: { in: [...NEGO_ACTIVE] } } }),
      ]);
      if (engineerActive === 0)
        await tx.engineer.updateMany({
          where: { id: entry.engineerId, workStatus: "NEGOTIATING" },
          data: { workStatus: "PROPOSING" },
        });
      if (projectActive === 0)
        await tx.project.updateMany({
          where: { id: entry.projectId, workflowStatus: "NEGOTIATING" },
          data: { workflowStatus: "RECRUITING" },
        });
    }
  });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: kind === "DECLINED" ? "EntryDeclined" : "EntryWithdrawn",
    targetType: "Entry",
    targetId: entryId,
  });
  return { ok: true as const };
}

// メッセージ送信（§21）: 相互承認前は連絡先を検出した場合、保存せず修正要求＋監査記録
export async function sendMessage(auth: AuthContext, entryId: string, body: string) {
  const entry = await prisma.entry.findUnique({
    where: { id: entryId },
    include: { disclosure: true, project: true, engineer: true },
  });
  if (!entry || !sideOf(entry, auth.companyId)) return { error: { code: "NOT_FOUND" as const } };

  if (!entry.disclosure) {
    const findings = detectContactInfo(body);
    if (findings.length > 0) {
      await audit({
        tenantCompanyId: auth.companyId,
        actorUserId: auth.userAccountId,
        action: "ContactInfoBlocked",
        targetType: "Entry",
        targetId: entryId,
        metadata: { kinds: findings },
      });
      return {
        error: {
          code: "PII_VALIDATION_FAILED" as const,
          message: `相互承認前のメッセージに連絡先情報（${findings.join(", ")}）を含めることはできません。修正して再送してください`,
        },
      };
    }
  }

  const message = await prisma.entryMessage.create({
    data: {
      entryId,
      senderCompanyId: auth.companyId,
      senderMemberId: auth.memberId,
      senderName: auth.userName,
      body,
    },
  });
  await notifyMessageReceived(entry, message);
  return { message };
}

// 既読の記録（PRO版仕様書 §4.6）: 当事者が商談詳細を開いたとき、相手企業からの未読メッセージに readAt を付ける。
// 記録はプランを問わず行い、表示は PRO 版のみ（送信側が PRO のとき「既読」を出す）
export async function markMessagesRead(auth: AuthContext, entryId: string): Promise<number> {
  const entry = await prisma.entry.findUnique({ where: { id: entryId } });
  if (!entry || !sideOf(entry, auth.companyId)) return 0;
  const r = await prisma.entryMessage.updateMany({
    where: { entryId, senderCompanyId: { not: auth.companyId }, readAt: null },
    data: { readAt: new Date() },
  });
  return r.count;
}

// 面談登録（§20.2: 双方承認後のみ）
export async function scheduleInterview(
  auth: AuthContext,
  entryId: string,
  input: { scheduledAt: string; method: string; note?: string }
) {
  const entry = await prisma.entry.findUnique({ where: { id: entryId } });
  if (!entry || !sideOf(entry, auth.companyId)) return { error: { code: "NOT_FOUND" as const } };
  if (!canScheduleInterview(entry.status))
    return { error: { code: "VERSION_CONFLICT" as const, message: "面談は双方承認後に設定できます" } };

  const interview = await prisma.interview.create({
    data: {
      entryId,
      scheduledAt: new Date(input.scheduledAt),
      method: input.method,
      note: input.note,
    },
  });
  if (entry.status === "MUTUALLY_APPROVED") {
    await prisma.entry.update({ where: { id: entryId }, data: { status: "INTERVIEW" } });
  }
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "InterviewConfirmed",
    targetType: "Entry",
    targetId: entryId,
    metadata: { interviewId: interview.id },
  });
  // PRO: 相手企業へ面談設定を Slack/Teams 通知（PRO版仕様書 §4.9）
  dispatchWebhooks(entry.demandCompanyId === auth.companyId ? entry.supplyCompanyId : entry.demandCompanyId, {
    event: "interview.scheduled",
    title: "面談が設定されました",
    text: `${new Date(input.scheduledAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}（${input.method}）`,
    url: `${appBaseUrl()}/entries/${entryId}`,
  });
  return { interview };
}

// 面談の変更（日時・方法・メモ。2026-11-06 郭指示）。予定中（SCHEDULED）の面談のみ。両社の当事者が変更できる
// - Web 会議（組込み）の会議室がある面談の日時を変えた場合は会議室・本人用 URL を維持し、有効時間（前後1時間）を新しい日時に合わせる
// - 方法を Web 会議（組込み）以外へ変えた場合は会議室・本人用 URL を無効化する（PRO版仕様書 §4.8）
export async function rescheduleInterview(
  auth: AuthContext,
  interviewId: string,
  input: { scheduledAt?: string; method?: string; note?: string | null }
) {
  const iv = await prisma.interview.findUnique({ where: { id: interviewId }, include: { entry: true } });
  if (!iv || !sideOf(iv.entry, auth.companyId)) return { error: { code: "NOT_FOUND" as const } };
  if (iv.status !== "SCHEDULED")
    return { error: { code: "VERSION_CONFLICT" as const, message: "キャンセル・終了した面談は変更できません" } };
  const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : iv.scheduledAt;
  if (Number.isNaN(scheduledAt.getTime())) return { error: { code: "VALIDATION_ERROR" as const, message: "日時が不正です" } };
  const method = input.method ?? iv.method;
  const note = input.note === undefined ? iv.note : input.note;
  const timeChanged = scheduledAt.getTime() !== iv.scheduledAt.getTime();
  const dropMeeting = iv.meetingProvider === "JITSI" && method !== "Web会議（組込み）";
  const data: Prisma.InterviewUpdateInput = { scheduledAt, method, note };
  if (dropMeeting) Object.assign(data, { meetingProvider: "NONE", meetingRoomId: null, guestTokenHash: null, guestExpiresAt: null });
  else if (iv.meetingProvider === "JITSI" && timeChanged) data.guestExpiresAt = guestWindow(scheduledAt).to;
  const interview = await prisma.interview.update({ where: { id: iv.id }, data });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "InterviewRescheduled",
    targetType: "Entry",
    targetId: iv.entryId,
    metadata: { interviewId: iv.id, scheduledAt: scheduledAt.toISOString(), previousScheduledAt: iv.scheduledAt.toISOString(), method, meetingRevoked: dropMeeting },
  });
  if (timeChanged || method !== iv.method) {
    dispatchWebhooks(iv.entry.demandCompanyId === auth.companyId ? iv.entry.supplyCompanyId : iv.entry.demandCompanyId, {
      event: "interview.scheduled",
      title: "面談の予定が変更されました",
      text: `${scheduledAt.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}（${method}）`,
      url: `${appBaseUrl()}/entries/${iv.entryId}`,
    });
  }
  return { interview };
}

// 条件調整へ（面談後）
export async function moveToConditions(auth: AuthContext, entryId: string) {
  const entry = await prisma.entry.findUnique({ where: { id: entryId } });
  if (!entry || !sideOf(entry, auth.companyId)) return { error: { code: "NOT_FOUND" as const } };
  if (!canMoveToConditions(entry.status))
    return { error: { code: "VERSION_CONFLICT" as const, message: "面談中のエントリーのみ条件調整へ進められます" } };
  await prisma.entry.update({ where: { id: entryId }, data: { status: "CONDITIONS" } });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "EntryMovedToConditions",
    targetType: "Entry",
    targetId: entryId,
  });
  return { ok: true as const };
}
