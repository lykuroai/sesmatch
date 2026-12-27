// 企業申込・審査・担当者管理（§6.4, §7）

import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import { hashPassword } from "@/server/auth/password";
import type { AuthContext } from "@/server/auth/session";
import { randomBytes } from "crypto";
import { sendMail, appBaseUrl } from "@/server/mail";
import { checkCompanyDuplicate } from "@/server/pipeline/llm-company-check";
import { judgeCompanyDuplicate, registryJurisdiction } from "@/server/services/company-duplicate";
import { effectivePlan } from "@/server/plan/features";
import { judgeCompanyValidity, judgeRegistryMatch } from "@/server/services/company-validity";
import { lookupCorporateNumber } from "@/server/services/houjin-bangou";
import { checkCompanyPlausibility } from "@/server/pipeline/llm-company-validity";
import { normalizeJpMobile } from "@/lib/mobile-phone";
import { isDisposableEmail } from "@/lib/disposable-email";
import { isMobilePhoneRegistered, isPhoneVerified } from "@/server/services/phone-verification";

// PRO お試し期間（PRO版仕様書 §2）
export const TRIAL_DAYS = 30;

// 新規登録画面で「お試し PRO 版」を選んだ企業に TRIAL を付与する（2026-12-26 郭指示）。
// 登録直後の基本版の企業だけが対象（1社1回）。運営の承認は不要で、30日後は自動的に基本版へ戻る（請求なし）。
// 確認待ち（APPLIED）で作成された企業は approveCompany が開通時点から30日に取り直す
export async function startRegistrationTrial(companyId: string, now = new Date()) {
  const expiresAt = new Date(now.getTime() + TRIAL_DAYS * 86_400_000);
  const updated = await prisma.company.updateMany({
    where: { id: companyId, plan: "FREE", planStartedAt: null },
    data: { plan: "TRIAL", planStartedAt: now, planExpiresAt: expiresAt },
  });
  if (updated.count === 0)
    return { error: { code: "VALIDATION_ERROR" as const, message: "お試し PRO 版を開始できる状態ではありません" } };
  await audit({
    tenantCompanyId: companyId,
    action: "company.plan.update",
    targetType: "Company",
    targetId: companyId,
    metadata: { from: "FREE", to: "TRIAL", planExpiresAt: expiresAt.toISOString(), by: "register" },
  });
  return { ok: true as const, planExpiresAt: expiresAt };
}

// 企業IDから現在の企業名を引くマップ（社名変更を表示へ即時反映するため。開示スナップショットの代替表示に使う）
export async function companyNameMap(ids: string[]): Promise<Map<string, string>> {
  const companies = await prisma.company.findMany({
    where: { id: { in: [...new Set(ids)] } },
    select: { id: true, name: true },
  });
  return new Map(companies.map((c) => [c.id, c.name]));
}

// 登録用URLの有効期間（24時間）
export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

// 企業申込の第1段階（§6.4.1、2026-11-04 変更）: メールアドレスのみ受け付け、登録用URL（トークン付き・24時間有効）をメールで送る。
// 第2段階（残り項目の入力）は URL を開いた画面で行う
export async function requestEmailVerificationLink(email: string) {
  // 使い捨てメールアドレスでは申込めない（2026-12-27 郭指示）
  if (isDisposableEmail(email)) {
    await audit({ action: "CompanyApplicationRejectedByCheck", targetType: "Company", metadata: { field: "email", method: "disposable" } });
    return {
      error: {
        code: "VALIDATION_ERROR" as const,
        message: "使い捨てメールアドレスは企業登録に使用できません。貴社で通常お使いのメールアドレスを入力してください",
      },
    };
  }
  const existing = await prisma.userAccount.findUnique({ where: { email } });
  if (existing)
    return { error: { code: "DUPLICATE_ENTRY" as const, message: "このメールアドレスは登録済みです" } };
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS);
  // 同じメールで再送した場合は新しい URL に置き換える（古い URL は無効になる）
  await prisma.emailVerification.upsert({
    where: { email },
    create: { email, token, expiresAt },
    update: { token, expiresAt },
  });
  await sendMail({
    to: email,
    subject: "【SES DirectMatch】企業登録のご案内（登録用URL）",
    body: `SES DirectMatch の企業登録を受け付けました。

以下の URL を開いて、企業情報・代表者・パスワードを入力すると登録が完了します。

${appBaseUrl()}/apply/register?token=${token}

この URL は 24 時間有効です。期限が切れた場合は、申込画面からメールアドレスを再送信してください。
このメールに心当たりがない場合は破棄してください。`,
  });
  return { ok: true as const };
}

// 登録用URLのトークンを検証し、紐づくメールアドレスを返す（無効・期限切れは null）
export async function getEmailVerificationByToken(token: string): Promise<{ email: string } | null> {
  if (!token) return null;
  const v = await prisma.emailVerification.findUnique({ where: { token } });
  if (!v || v.expiresAt < new Date()) return null;
  return { email: v.email };
}

// 企業申込の第2段階（§6.4: メール確認 → 事業者情報入力 → 規約同意 → 自動審査 → 即時開通。2026-08-22に運営の手動審査を廃止）
// 自動審査 = 登録用URL（メール確認）+ 重複チェック（法人番号/正規化名・管轄/LLM類似判定）。通過すれば ACTIVE で作成する
// 入力内容チェック（2026-12-26 郭指示。テスト入力・いたずら入力の防止）: 明らかに不正な入力は受け付けず修正を求め、
// 疑わしい入力（決定的チェックの review、または LLM 判定）は即時開通せず運営の確認待ち（APPLIED）で作成する
export async function applyCompany(input: {
  companyName: string;
  companyType: "CORPORATION" | "SOLE_PROPRIETOR";
  corporateNumber?: string;
  mobilePhone?: string; // 個人事業者は必須（SMS 認証済みの携帯電話番号。2026-12-27 郭指示）。法人は使わない
  address: string; // 必須。都道府県から入力（管轄法務局の重複判定に使用）
  ownerName: string;
  password: string;
  agreedToTerms: boolean;
  emailVerificationToken: string; // 登録用URLのトークン（第1段階でメール送付済み）
  duplicateWarningConfirmed?: boolean; // 警告画面で「別企業として申込む」を確認済み
}) {
  if (!input.agreedToTerms)
    return { error: { code: "VALIDATION_ERROR" as const, message: "規約・基本契約への同意が必要です" } };
  // 代表メールの検証（登録用URLのトークン）。メールアドレスは入力値ではなくここで確定する
  const verification = await getEmailVerificationByToken(input.emailVerificationToken.trim());
  if (!verification)
    return {
      error: {
        code: "VALIDATION_ERROR" as const,
        message: "登録用URLが無効か期限切れです。申込画面からメールアドレスを再送信してください",
      },
    };
  const email = verification.email;
  // 法人番号は法人の場合必須（2026-12-26 郭指示。国税庁の登録情報との照合・重複判定に使用）。個人事業者は不要
  if (input.companyType === "CORPORATION" && !input.corporateNumber)
    return { error: { code: "VALIDATION_ERROR" as const, message: "法人番号（13桁）を入力してください" } };
  if (input.companyType === "SOLE_PROPRIETOR") input = { ...input, corporateNumber: undefined };
  if (input.corporateNumber && !/^\d{13}$/.test(input.corporateNumber))
    return { error: { code: "VALIDATION_ERROR" as const, message: "法人番号は13桁で入力してください" } };
  // 個人事業者は携帯電話番号の SMS 認証が必須（2026-12-27 郭指示）。登録画面で認証を済ませた番号（この代表メールに紐づく）だけを受け付ける。
  // SMS が使えない環境では認証を完了できないため、個人事業者の申込は成立しない。法人は対象外（法人番号の照合で確認する）
  let mobilePhone: string | null = null;
  if (input.companyType === "SOLE_PROPRIETOR") {
    mobilePhone = normalizeJpMobile(input.mobilePhone ?? "");
    if (!mobilePhone || !(await isPhoneVerified(email, mobilePhone)))
      return {
        error: {
          code: "VALIDATION_ERROR" as const,
          message: "携帯電話番号の SMS 認証が完了していません。認証コードを送信して認証を完了してください",
        },
      };
    if (await isMobilePhoneRegistered(mobilePhone))
      return { error: { code: "DUPLICATE_ENTRY" as const, message: "この携帯電話番号は既に登録されています" } };
  }
  // 所在地は必須。管轄法務局（都道府県）の重複判定に使うため、都道府県からの入力を求める
  const address = input.address.trim();
  if (!address)
    return { error: { code: "VALIDATION_ERROR" as const, message: "所在地を入力してください" } };
  if (!registryJurisdiction(address))
    return {
      error: {
        code: "VALIDATION_ERROR" as const,
        message: "所在地は都道府県から入力してください（例: 東京都台東区上野1-1-1）",
      },
    };

  // 入力内容チェック（決定的）: 意味のない企業名・法人格なし・法人番号の検査用数字不一致・番地のない所在地などは受け付けない
  const validity = judgeCompanyValidity({
    companyName: input.companyName,
    companyType: input.companyType,
    corporateNumber: input.corporateNumber,
    address,
    ownerName: input.ownerName,
  });
  if (validity.level === "ng") {
    await audit({
      action: "CompanyApplicationRejectedByCheck",
      targetType: "Company",
      metadata: { field: validity.field }, // 入力値そのものは記録しない
    });
    return { error: { code: "VALIDATION_ERROR" as const, message: validity.message } };
  }

  // 法人番号の照合（法人のみ）: 国税庁の登録情報（商号・本店所在地）と入力内容を突き合わせる。
  // 番号が存在しない・閉鎖済み・商号不一致は受け付けない。所在地の都道府県が異なる場合は運営の確認待ちにする。
  // アプリケーション ID 未設定・API 障害時は照会をスキップ（検査用数字の検証までで通す）
  const registryReasons: string[] = [];
  if (input.companyType === "CORPORATION" && input.corporateNumber) {
    const lookup = await lookupCorporateNumber(input.corporateNumber);
    if (lookup.status !== "unavailable") {
      const match = judgeRegistryMatch(
        { companyName: input.companyName, address },
        lookup.status === "found" ? lookup.record : null
      );
      if (match.level === "ng") {
        await audit({
          action: "CompanyApplicationRejectedByCheck",
          targetType: "Company",
          metadata: { field: match.field, method: "registry" },
        });
        return { error: { code: "VALIDATION_ERROR" as const, message: match.message } };
      }
      if (match.level === "review") registryReasons.push(...match.reasons);
    }
  }

  const existing = await prisma.userAccount.findUnique({ where: { email } });
  if (existing)
    return { error: { code: "DUPLICATE_ENTRY" as const, message: "このメールアドレスは登録済みです" } };

  // ---- 企業の重複チェック ----
  // 正規化名＋管轄法務局が一致 → NG / 片方のみ一致 → 警告（確認の上で続行可）
  const allCompanies = await prisma.company.findMany({
    select: { name: true, address: true, corporateNumber: true },
  });
  // ① 法人番号の完全一致（決定的）
  if (
    input.corporateNumber &&
    allCompanies.some((c) => c.corporateNumber === input.corporateNumber)
  )
    return {
      error: {
        code: "DUPLICATE_ENTRY" as const,
        message:
          "この法人番号の企業は既に登録されています。担当者として参加する場合は既存企業の代表から招待を受けてください",
      },
    };
  // ② 正規化した企業名・所在地（管轄法務局）による決定的判定
  const judgement = judgeCompanyDuplicate(
    { name: input.companyName, address },
    allCompanies
  );
  if (judgement.level === "ng") {
    await audit({
      action: "CompanyDuplicateDetected",
      targetType: "Company",
      metadata: { matchedName: judgement.matchedName, method: "deterministic" },
    });
    return {
      error: {
        code: "DUPLICATE_ENTRY" as const,
        message: `同一管轄（都道府県）内に同名の企業（${judgement.matchedName}）が既に登録されています。担当者として参加する場合は既存企業の代表から招待を受けてください（別企業の場合は運営へお問い合わせください）`,
      },
    };
  }
  if (judgement.level === "warning" && !input.duplicateWarningConfirmed) {
    return {
      duplicateWarning: {
        matchedName: judgement.matchedName ?? "",
        matchedField: judgement.matchedField ?? "name",
      },
    };
  }
  // ③ LLM による表記ゆれ・同一企業判定（名称＋所在地。障害時はスキップ）。
  // 検出時も即ブロックせず警告扱い（誤判定の可能性があるため申込者の確認で続行可）
  if (!input.duplicateWarningConfirmed) {
    const llmCheck = await checkCompanyDuplicate(
      { name: input.companyName, address },
      allCompanies
    );
    if (llmCheck?.duplicate) {
      await audit({
        action: "CompanyDuplicateDetected",
        targetType: "Company",
        metadata: { matchedName: llmCheck.matchedName, reason: llmCheck.reason.slice(0, 200), method: "llm" },
      });
      return {
        duplicateWarning: {
          matchedName: llmCheck.matchedName ?? "",
          matchedField: "name" as const,
        },
      };
    }
  }

  // 入力内容チェック（疑わしい入力の判定）: 決定的チェックの review に加え、LLM で名称・所在地の不自然さを見る。
  // 疑わしい場合も拒否はせず、即時開通をやめて運営の確認待ち（APPLIED）にする
  const reviewReasons = [...(validity.level === "review" ? validity.reasons : []), ...registryReasons];
  const plausibility = await checkCompanyPlausibility({
    companyType: input.companyType,
    name: input.companyName,
    address,
  });
  if (plausibility?.suspicious)
    reviewReasons.push(`AI 判定: ${plausibility.reason || "テスト・いたずら入力の疑い"}`);
  const pendingReview = reviewReasons.length > 0;

  const passwordHash = await hashPassword(input.password);
  const company = await prisma.$transaction(async (tx) => {
    const company = await tx.company.create({
      data: {
        name: input.companyName,
        companyType: input.companyType,
        corporateNumber: input.corporateNumber,
        mobilePhone,
        mobileVerifiedAt: mobilePhone ? new Date() : null,
        address,
        // 自動審査（重複チェック・入力内容チェック）を通過すれば即時開通。approvedAt は利用開始日時（有料化再開時の無料期間判定 §23.0 に使用）。
        // 入力内容が疑わしい場合は運営の確認待ち（承認で開通）
        status: pendingReview ? "APPLIED" : "ACTIVE",
        approvedAt: pendingReview ? null : new Date(),
      },
    });
    const account = await tx.userAccount.create({
      data: { email, passwordHash, name: input.ownerName },
    });
    const member = await tx.companyMember.create({
      data: { companyId: company.id, userAccountId: account.id },
    });
    await tx.companyMemberRole.create({ data: { memberId: member.id, role: "OWNER" } });
    await tx.emailVerification.delete({ where: { email } }); // 使用済みの登録用URLを破棄
    await tx.phoneVerification.deleteMany({ where: { email } }); // 使用済みの携帯認証を破棄
    return { ...company, ownerMemberId: member.id };
  });
  await audit({
    tenantCompanyId: company.id,
    action: "CompanyApplied",
    targetType: "Company",
    targetId: company.id,
    metadata: {
      companyType: input.companyType,
      // 重複警告を確認済みで申込んだ事実は運営が事後監視できるよう記録する
      duplicateWarningConfirmed: input.duplicateWarningConfirmed === true,
      autoApproved: !pendingReview, // 2026-08-22以降は自動審査で即時開通（入力内容が疑わしい場合のみ運営確認）
      ...(pendingReview ? { reviewReasons } : {}),
    },
  });
  if (pendingReview) {
    await sendMail({
      to: email,
      subject: "【SES DirectMatch】企業登録の申込を受け付けました（確認中）",
      body: `${input.ownerName} 様

${input.companyName} の企業登録の申込を受け付けました。
入力いただいた内容を運営で確認しております。確認が完了しましたら、メールでご案内いたします（通常1〜2営業日）。
確認が完了するまではログインいただけません。

入力内容に誤りがあった場合や、ご不明な点は運営までお問い合わせください。`,
    });
    // 運営へ通知（OPERATIONS_MAIL 未設定時は送らない。送信失敗しても受付は成立）
    const opsMail = process.env.OPERATIONS_MAIL;
    if (opsMail)
      await sendMail({
        to: opsMail,
        subject: "【SES DirectMatch 運営】企業登録の確認待ちがあります",
        body: `入力内容チェックで確認が必要と判定された企業登録の申込があります。
運営コンソールの「企業承認」で内容を確認し、承認または却下してください。

企業名: ${input.companyName}
企業形態: ${input.companyType === "CORPORATION" ? "法人" : "個人事業者"}
法人番号: ${input.corporateNumber ?? "（未入力）"}
携帯電話番号: ${mobilePhone ? "SMS 認証済み（番号は運営コンソールで確認）" : "（対象外）"}
所在地: ${address}
判定理由:
${reviewReasons.map((r) => `・${r}`).join("\n")}

${appBaseUrl()}/admin`,
      }).catch(() => {});
    return { companyId: company.id, ownerMemberId: company.ownerMemberId, pendingReview: true };
  }
  await sendMail({
    to: email,
    subject: "【SES DirectMatch】企業登録が完了しました",
    body: `${input.ownerName} 様

${input.companyName} の企業登録が完了し、ご利用を開始いただけます。
以下の URL から登録したメールアドレスとパスワードでログインしてください。

${appBaseUrl()}/login`,
  });
  return { companyId: company.id, ownerMemberId: company.ownerMemberId, pendingReview: false };
}

// 運営承認: 承認して企業コンソールを開通する（運営トークンで保護）。
// 対象は審査待ち（APPLIED）の企業: CSV 取込由来と、申込フローの入力内容チェックで確認待ちになった企業（2026-12-26）。
// 申込フロー（本人がパスワード設定済み）のオーナーへ承認通知メールを送る。
// パスワード未発行（CSV取込由来）の担当者へは、承認時の初期パスワード自動発行は行わない。
// 開通後、運営が担当者ごとに「初期パスワード再発行（再招待）」で個別に発行する。
export async function approveCompany(companyId: string) {
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) return { error: { code: "NOT_FOUND" as const } };
  if (company.status !== "APPLIED")
    return { error: { code: "VERSION_CONFLICT" as const, message: "審査待ちの企業ではありません" } };
  // approvedAt は利用開始日時（有料化再開時の無料期間判定 §23.0 に使用）
  // 登録時に「お試し PRO 版」を選んだ企業は、確認待ちの間に期間が減らないよう開通時点から30日に取り直す
  const approvedAt = new Date();
  const trialActive = company.plan === "TRIAL" && !!company.planExpiresAt && company.planExpiresAt > approvedAt;
  await prisma.company.update({
    where: { id: companyId },
    data: {
      status: "ACTIVE",
      approvedAt,
      ...(trialActive ? { planStartedAt: approvedAt, planExpiresAt: new Date(approvedAt.getTime() + TRIAL_DAYS * 86_400_000) } : {}),
    },
  });
  await audit({
    tenantCompanyId: companyId,
    action: "CompanyApproved",
    targetType: "Company",
    targetId: companyId,
  });
  // 申込フロー（本人がパスワード設定済み）はオーナーへの承認通知のみ
  const owner = await prisma.companyMember.findFirst({
    where: { companyId, roles: { some: { role: "OWNER" } } },
    include: { userAccount: true },
  });
  if (owner) {
    await sendMail({
      to: owner.userAccount.email,
      subject: "【SES DirectMatch】企業登録が承認されました",
      body: `${owner.userAccount.name} 様

${company.name} の企業登録が承認され、利用を開始できるようになりました。
以下の URL から申込時のメールアドレスとパスワードでログインしてください。

${appBaseUrl()}/login`,
    });
  }
  return { ok: true as const };
}

export async function listPendingCompanies() {
  // 審査待ち（APPLIED）は CSV 取込由来と、申込フローの入力内容チェックで確認待ちになった企業。
  // 承認判断に必要な詳細（所在地・担当者の氏名/メール/ロール）を含めて返す
  const companies = await prisma.company.findMany({
    where: { status: "APPLIED" },
    orderBy: { createdAt: "asc" },
    include: { members: { include: { userAccount: true, roles: true } } },
  });
  return companies.map((c) => ({
    id: c.id,
    name: c.name,
    companyType: c.companyType,
    corporateNumber: c.corporateNumber,
    mobilePhone: c.mobilePhone,
    address: c.address,
    createdAt: c.createdAt,
    members: c.members.map((m) => ({
      name: m.userAccount.name,
      email: m.userAccount.email,
      roles: m.roles.map((r) => r.role),
    })),
  }));
}

// 運営承認の却下（対象は審査待ち（APPLIED）の企業）。担当者へ通知メールを送り、登録データ（企業・担当者・アカウント）を削除する
export async function rejectCompany(companyId: string, reason?: string) {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    include: { members: { include: { userAccount: true } } },
  });
  if (!company) return { error: { code: "NOT_FOUND" as const } };
  if (company.status !== "APPLIED")
    return { error: { code: "VERSION_CONFLICT" as const, message: "審査待ちの企業ではありません" } };

  const recipients = company.members.map((m) => ({
    email: m.userAccount.email,
    name: m.userAccount.name,
  }));
  // 監査ログは削除前に記録（PII は含めない）
  await audit({
    tenantCompanyId: companyId,
    action: "CompanyRejected",
    targetType: "Company",
    targetId: companyId,
    metadata: { reason: (reason ?? "").slice(0, 200) },
  });
  await prisma.$transaction(async (tx) => {
    const members = await tx.companyMember.findMany({ where: { companyId } });
    await tx.companyMemberRole.deleteMany({
      where: { memberId: { in: members.map((m) => m.id) } },
    });
    await tx.companyMember.deleteMany({ where: { companyId } });
    for (const m of members) {
      const remaining = await tx.companyMember.count({
        where: { userAccountId: m.userAccountId },
      });
      if (remaining === 0) {
        await tx.session.deleteMany({ where: { userAccountId: m.userAccountId } });
        await tx.userAccount.delete({ where: { id: m.userAccountId } });
      }
    }
    await tx.company.delete({ where: { id: companyId } });
  });
  for (const r of recipients) {
    await sendMail({
      to: r.email,
      subject: "【SES DirectMatch】企業登録審査の結果について",
      body: `${r.name} 様

${company.name} の企業登録につきまして、審査の結果、今回はご登録を見送らせていただくことになりました。${reason ? `

理由: ${reason}` : ""}

ご不明な点は運営までお問い合わせください。`,
    });
  }
  return { ok: true as const };
}

// 運営: 全企業の一覧（企業修正画面用）
export async function listAllCompanies() {
  return prisma.company.findMany({
    orderBy: { createdAt: "desc" },
    take: 500,
    include: { _count: { select: { members: true } } },
  });
}

// 運営: 企業情報の修正（取込した不完全データの補完。企業情報の全項目を修正できる）
export async function updateCompanyByOperations(
  companyId: string,
  input: {
    name: string;
    companyType: "CORPORATION" | "SOLE_PROPRIETOR";
    corporateNumber?: string;
    address?: string;
    dispatchLicenseNumber?: string;
    dispatchLicenseExpiry?: string;
    dispatchManagerName?: string;
  }
) {
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) return { error: { code: "NOT_FOUND" as const } };
  const corporateNumber = (input.corporateNumber ?? "").replace(/\D/g, "");
  if (corporateNumber && !/^\d{13}$/.test(corporateNumber))
    return { error: { code: "VALIDATION_ERROR" as const, message: "法人番号は13桁で入力してください" } };
  // 派遣許可情報の検査は企業側の修正（updateOwnCompany）と同じルール
  const dispatchLicenseNumber = input.dispatchLicenseNumber?.trim() || null;
  const dispatchLicenseExpiry = input.dispatchLicenseExpiry
    ? new Date(input.dispatchLicenseExpiry)
    : null;
  if (dispatchLicenseNumber && !dispatchLicenseExpiry)
    return {
      error: {
        code: "VALIDATION_ERROR" as const,
        message: "労働者派遣事業許可番号を登録する場合は許可有効期限も入力してください",
      },
    };
  if (dispatchLicenseExpiry && isNaN(dispatchLicenseExpiry.getTime()))
    return { error: { code: "VALIDATION_ERROR" as const, message: "許可有効期限の日付が不正です" } };
  await prisma.company.update({
    where: { id: companyId },
    data: {
      name: input.name,
      companyType: input.companyType,
      corporateNumber: corporateNumber || null,
      address: input.address?.trim() || null,
      dispatchLicenseNumber,
      dispatchLicenseExpiry,
      dispatchManagerName: input.dispatchManagerName?.trim() || null,
    },
  });
  await audit({
    tenantCompanyId: companyId,
    action: "CompanyUpdatedByOperations",
    targetType: "Company",
    targetId: companyId,
  });
  return { ok: true as const };
}

// 企業情報の修正（企業オーナー・企業管理者）。名称・種別・法人番号・所在地・派遣許可情報を自社分のみ変更できる
export async function updateOwnCompany(
  auth: AuthContext,
  input: {
    name: string;
    companyType: "CORPORATION" | "SOLE_PROPRIETOR";
    corporateNumber?: string;
    address?: string;
    dispatchLicenseNumber?: string;
    dispatchLicenseExpiry?: string;
    dispatchManagerName?: string;
  }
) {
  const corporateNumber = (input.corporateNumber ?? "").replace(/\D/g, "");
  // 法人番号は任意入力。指定時のみ形式を検査
  if (corporateNumber && !/^\d{13}$/.test(corporateNumber))
    return { error: { code: "VALIDATION_ERROR" as const, message: "法人番号は13桁で入力してください" } };
  // 派遣許可情報は任意入力だが、番号を登録する場合は有効期限も必須（労働者派遣案件への提案時に有効性を検査）
  const dispatchLicenseNumber = input.dispatchLicenseNumber?.trim() || null;
  const dispatchLicenseExpiry = input.dispatchLicenseExpiry
    ? new Date(input.dispatchLicenseExpiry)
    : null;
  if (dispatchLicenseNumber && !dispatchLicenseExpiry)
    return {
      error: {
        code: "VALIDATION_ERROR" as const,
        message: "労働者派遣事業許可番号を登録する場合は許可有効期限も入力してください",
      },
    };
  if (dispatchLicenseExpiry && isNaN(dispatchLicenseExpiry.getTime()))
    return { error: { code: "VALIDATION_ERROR" as const, message: "許可有効期限の日付が不正です" } };
  await prisma.company.update({
    where: { id: auth.companyId }, // 自社のみ（テナント分離）
    data: {
      name: input.name,
      companyType: input.companyType,
      corporateNumber: corporateNumber || null,
      address: input.address?.trim() || null,
      dispatchLicenseNumber,
      dispatchLicenseExpiry,
      dispatchManagerName: input.dispatchManagerName?.trim() || null,
    },
  });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "CompanyProfileUpdated",
    targetType: "Company",
    targetId: auth.companyId,
    metadata: { companyType: input.companyType },
  });
  return { ok: true as const };
}

// 運営: 企業の無効化／有効化（2026-12-26 郭指示）。削除できない（業務データを持つ）企業の利用を止める。
// 無効化（ACTIVE → SUSPENDED）: 担当者はログイン・API トークンとも使えなくなり（認証側が ACTIVE のみ許可）、
// 公開中の人材・案件を停止中にして他社の検索・マッチングから外す。データ・商談・契約の記録は残す。
// 有効化（SUSPENDED → ACTIVE）: ログインできる状態に戻す。人材・案件は自動で再公開しない（企業が公開し直す）
export async function setCompanyEnabledByOperations(companyId: string, enabled: boolean) {
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) return { error: { code: "NOT_FOUND" as const } };
  const from = enabled ? "SUSPENDED" : "ACTIVE";
  if (company.status !== from)
    return {
      error: {
        code: "VERSION_CONFLICT" as const,
        message: enabled
          ? "無効になっている企業のみ有効に戻せます"
          : "開通している企業のみ無効にできます",
      },
    };
  let engineers = 0;
  let projects = 0;
  await prisma.$transaction(async (tx) => {
    // 条件付き更新で並行操作を排他
    const r = await tx.company.updateMany({
      where: { id: companyId, status: from },
      data: { status: enabled ? "ACTIVE" : "SUSPENDED" },
    });
    if (r.count === 0 || enabled) return;
    engineers = (
      await tx.engineer.updateMany({
        where: { tenantCompanyId: companyId, status: "PUBLISHED" },
        data: { status: "SUSPENDED" },
      })
    ).count;
    projects = (
      await tx.project.updateMany({
        where: { tenantCompanyId: companyId, status: "PUBLISHED" },
        data: { status: "SUSPENDED" },
      })
    ).count;
  });
  await audit({
    tenantCompanyId: companyId,
    action: enabled ? "CompanyEnabledByOperations" : "CompanyDisabledByOperations",
    targetType: "Company",
    targetId: companyId,
    metadata: enabled ? undefined : { unpublishedEngineers: engineers, unpublishedProjects: projects },
  });
  return { ok: true as const, unpublishedEngineers: engineers, unpublishedProjects: projects };
}

// 運営: 企業の削除（取込ミス等の是正用）。人材・案件・取込書類などの業務データを持つ企業は
// 削除できない（先にデータ側の整理が必要）。担当者は物理削除し、他企業に所属が残らない
// アカウントはセッションごと削除する。監査ログは追記型のため削除しない。
export async function deleteCompanyByOperations(companyId: string) {
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) return { error: { code: "NOT_FOUND" as const } };
  const [engineers, projects, documents, relationships, reports, privacyRequests] =
    await prisma.$transaction([
      prisma.engineer.count({ where: { tenantCompanyId: companyId } }),
      prisma.project.count({ where: { tenantCompanyId: companyId } }),
      prisma.sourceDocument.count({ where: { tenantCompanyId: companyId } }),
      prisma.companyRelationship.count({ where: { companyId } }),
      prisma.report.count({ where: { tenantCompanyId: companyId } }),
      prisma.privacyRequest.count({ where: { tenantCompanyId: companyId } }),
    ]);
  if (engineers + projects + documents + relationships + reports + privacyRequests > 0)
    return {
      error: {
        code: "VERSION_CONFLICT" as const,
        message: "人材・案件・取込などの業務データがあるため削除できません",
      },
    };
  await prisma.$transaction(async (tx) => {
    const members = await tx.companyMember.findMany({ where: { companyId } });
    await tx.companyMemberRole.deleteMany({
      where: { memberId: { in: members.map((m) => m.id) } },
    });
    await tx.companyMember.deleteMany({ where: { companyId } });
    for (const m of members) {
      const remaining = await tx.companyMember.count({
        where: { userAccountId: m.userAccountId },
      });
      if (remaining === 0) {
        await tx.session.deleteMany({ where: { userAccountId: m.userAccountId } });
        await tx.userAccount.delete({ where: { id: m.userAccountId } });
      }
    }
    await tx.company.delete({ where: { id: companyId } });
  });
  await audit({
    tenantCompanyId: companyId,
    action: "CompanyDeletedByOperations",
    targetType: "Company",
    targetId: companyId,
  });
  return { ok: true as const };
}

// 運営: 企業の担当者一覧（運営コンソールの担当者管理用）
export async function listCompanyMembersByOperations(companyId: string) {
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) return { error: { code: "NOT_FOUND" as const } };
  const members = await prisma.companyMember.findMany({
    where: { companyId },
    include: { userAccount: true, roles: true },
    orderBy: { createdAt: "asc" },
  });
  return {
    items: members.map((m) => ({
      id: m.id,
      name: m.userAccount.name,
      email: m.userAccount.email,
      status: m.status,
      roles: m.roles.map((r) => r.role),
      passwordIssued: m.userAccount.passwordHash !== "", // 初期パスワード配信済みか
    })),
  };
}

// 運営: 担当者の修正（氏名・メールアドレス）。運営権限のためオーナーも修正可
export async function updateMemberByOperations(
  memberId: string,
  input: { name: string; email: string }
) {
  const member = await prisma.companyMember.findUnique({
    where: { id: memberId },
    include: { userAccount: true },
  });
  if (!member) return { error: { code: "NOT_FOUND" as const } };
  if (input.email !== member.userAccount.email) {
    const dup = await prisma.userAccount.findUnique({ where: { email: input.email } });
    if (dup)
      return { error: { code: "DUPLICATE_ENTRY" as const, message: "このメールアドレスは登録済みです" } };
  }
  await prisma.userAccount.update({
    where: { id: member.userAccountId },
    data: { name: input.name, email: input.email },
  });
  await audit({
    tenantCompanyId: member.companyId,
    action: "MemberProfileUpdatedByOperations",
    targetType: "CompanyMember",
    targetId: memberId,
    metadata: { emailChanged: input.email !== member.userAccount.email },
  });
  return { ok: true as const };
}

// 運営: 担当者の削除（オーナーも削除可）。他企業に所属が残らなければアカウントも削除
export async function deleteMemberByOperations(memberId: string) {
  const member = await prisma.companyMember.findUnique({ where: { id: memberId } });
  if (!member) return { error: { code: "NOT_FOUND" as const } };
  await prisma.$transaction(async (tx) => {
    await tx.companyMemberRole.deleteMany({ where: { memberId } });
    await tx.companyMember.delete({ where: { id: memberId } });
    const remaining = await tx.companyMember.count({
      where: { userAccountId: member.userAccountId },
    });
    if (remaining === 0) {
      await tx.session.deleteMany({ where: { userAccountId: member.userAccountId } });
      await tx.userAccount.delete({ where: { id: member.userAccountId } });
    }
  });
  await audit({
    tenantCompanyId: member.companyId,
    action: "MemberDeletedByOperations",
    targetType: "CompanyMember",
    targetId: memberId,
  });
  return { ok: true as const };
}

// 運営: 担当者をオーナーに昇格（既存ロールは維持して OWNER を追加）。
// 取込企業は初期ロールが企業管理者のみでオーナー不在のため、運営がここで指名する
export async function promoteMemberToOwnerByOperations(memberId: string) {
  const member = await prisma.companyMember.findUnique({
    where: { id: memberId },
    include: { roles: true },
  });
  if (!member) return { error: { code: "NOT_FOUND" as const } };
  if (member.roles.some((r) => r.role === "OWNER"))
    return { error: { code: "VERSION_CONFLICT" as const, message: "既に代表です" } };
  await prisma.companyMemberRole.create({ data: { memberId, role: "OWNER" } });
  await audit({
    tenantCompanyId: member.companyId,
    action: "MemberPromotedToOwnerByOperations",
    targetType: "CompanyMember",
    targetId: memberId,
  });
  return { ok: true as const };
}

// 運営: 担当者の再招待（個別に初期パスワードを再発行して招待メールを送る）。
// 旧パスワード・旧セッションは失効し、停止中の担当者は有効に戻す
export async function reinviteMemberByOperations(memberId: string) {
  const member = await prisma.companyMember.findUnique({
    where: { id: memberId },
    include: { userAccount: true, company: true },
  });
  if (!member) return { error: { code: "NOT_FOUND" as const } };
  const initialPassword = randomBytes(9).toString("base64url");
  const passwordHash = await hashPassword(initialPassword);
  await prisma.$transaction([
    prisma.userAccount.update({ where: { id: member.userAccountId }, data: { passwordHash } }),
    prisma.companyMember.update({ where: { id: memberId }, data: { status: "ACTIVE" } }),
    prisma.session.deleteMany({ where: { userAccountId: member.userAccountId } }),
  ]);
  await audit({
    tenantCompanyId: member.companyId,
    action: "MemberReinvitedByOperations",
    targetType: "CompanyMember",
    targetId: memberId,
  });
  await sendMail({
    to: member.userAccount.email,
    subject: "【SES DirectMatch】メンバー招待のお知らせ",
    body: `${member.userAccount.name} 様

${member.company.name} のメンバーとして招待されました。
以下の URL から次の初期パスワードでログインし、パスワードを変更してください。

ログイン: ${appBaseUrl()}/login
メールアドレス: ${member.userAccount.email}
初期パスワード: ${initialPassword}`,
  });
  return { memberId: member.id, initialPassword };
}

// 運営: 企業リスト（CSV）の一括取込。取込した企業は審査待ち（APPLIED）で登録し、
// 運営が企業審査で承認するまで有効化しない（ログイン不可）。担当者はパスワード未発行
// （passwordHash 空）で作成し、初期パスワードの設定と招待メールの配信は承認時
// （approveCompany）に行う。取込時点ではメールを一切送らない。
// 行単位で成否を返し、失敗行はスキップする。
export type CompanyImportRow = {
  companyName: string;
  companyType: "CORPORATION" | "SOLE_PROPRIETOR";
  corporateNumber?: string;
  ownerName: string;
  email: string;
};

export async function importCompanies(rows: CompanyImportRow[]) {
  const results: {
    row: number;
    companyName: string;
    ok: boolean;
    skipped?: boolean;
    message?: string;
  }[] = [];
  let created = 0; // 新規に開通した企業数（既存企業への担当者追加は含めない）
  for (const [i, row] of rows.entries()) {
    const rowNo = i + 1;
    const fail = (message: string) =>
      results.push({ row: rowNo, companyName: row.companyName, ok: false, message });
    // 重複などの既登録データはエラーにせず読み飛ばす
    const skip = (message: string) =>
      results.push({ row: rowNo, companyName: row.companyName, ok: true, skipped: true, message });

    if (!row.companyName || !row.ownerName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) {
      fail("企業名・担当者名・メールアドレスは必須です");
      continue;
    }
    // 法人番号は任意（不完全なリストを許容し、後から企業修正で補完する）。指定時のみ形式を検査
    if (row.corporateNumber && !/^\d{13}$/.test(row.corporateNumber)) {
      fail("法人番号は13桁で入力してください");
      continue;
    }
    const existing = await prisma.userAccount.findUnique({ where: { email: row.email } });
    if (existing) {
      skip("スキップ: このメールアドレスは登録済みです");
      continue;
    }

    // 同名企業が既にある場合は、新規作成せず既存企業へ担当者として追加する
    // （同一 CSV 内で同じ企業の担当者が複数行あるケース）。取込担当者は全員企業管理者（ADMIN）権限。
    // 取込時点ではパスワードを発行しない。開通後、運営が担当者ごとの「再招待」で初期パスワードを発行する
    const sameName = await prisma.company.findFirst({ where: { name: row.companyName } });
    if (sameName) {
      try {
        await prisma.$transaction(async (tx) => {
          const account = await tx.userAccount.create({
            data: { email: row.email, passwordHash: "", name: row.ownerName },
          });
          const member = await tx.companyMember.create({
            data: { companyId: sameName.id, userAccountId: account.id },
          });
          await tx.companyMemberRole.create({
            data: { memberId: member.id, role: "ADMIN" },
          });
        });
      } catch {
        skip("スキップ: 重複データ");
        continue;
      }
      await audit({
        tenantCompanyId: sameName.id,
        action: "CompanyImportMemberAdded",
        targetType: "Company",
        targetId: sameName.id,
        metadata: { row: rowNo },
      });
      results.push({
        row: rowNo,
        companyName: row.companyName,
        ok: true,
        message: "既存企業に担当者を追加しました",
      });
      continue;
    }

    let company;
    try {
      company = await prisma.$transaction(async (tx) => {
        const company = await tx.company.create({
          data: {
            name: row.companyName,
            companyType: row.companyType,
            corporateNumber: row.corporateNumber || undefined,
            status: "APPLIED", // 運営の承認（企業審査）で開通するまで無効
          },
        });
        const account = await tx.userAccount.create({
          data: { email: row.email, passwordHash: "", name: row.ownerName },
        });
        const member = await tx.companyMember.create({
          data: { companyId: company.id, userAccountId: account.id },
        });
        await tx.companyMemberRole.create({
          data: { memberId: member.id, role: "ADMIN" },
        });
        return company;
      });
    } catch {
      // 一意制約違反（同一メールの重複行など）は読み飛ばして継続
      skip("スキップ: 重複データ");
      continue;
    }
    await audit({
      tenantCompanyId: company.id,
      action: "CompanyImported",
      targetType: "Company",
      targetId: company.id,
      metadata: { companyType: row.companyType, row: rowNo },
    });
    created++;
    results.push({ row: rowNo, companyName: row.companyName, ok: true });
  }
  return { created, results };
}

// 運営: 全担当者の一覧（メール配信の宛先選択用）
// 未開通（承認待ち・無効）の企業の担当者は配信対象から外す（2026-12-26 郭指示）
export async function listAllMembersByOperations() {
  const members = await prisma.companyMember.findMany({
    where: { company: { status: "ACTIVE" } },
    include: { userAccount: true, company: true },
    orderBy: [{ company: { name: "asc" } }, { createdAt: "asc" }],
    take: 5000,
  });
  return {
    items: members.map((m) => ({
      id: m.id,
      name: m.userAccount.name,
      email: m.userAccount.email,
      status: m.status,
      companyId: m.companyId,
      companyName: m.company.name,
      companyStatus: m.company.status,
    })),
  };
}

// 運営: 販促先リスト（CSV）の取込。企業CSVと同じフォーマット（3列/5列）を受け付け、
// 企業名・担当者名・メールアドレスを配信先として保存する（テナント登録はしない）。
// 登録済みメールアドレスの行はエラーにせずスキップする（冪等）
export async function importProspects(rows: CompanyImportRow[]) {
  const results: {
    row: number;
    companyName: string;
    ok: boolean;
    skipped?: boolean;
    message?: string;
  }[] = [];
  let created = 0;
  for (const [i, row] of rows.entries()) {
    const rowNo = i + 1;
    if (!row.companyName || !row.ownerName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) {
      results.push({
        row: rowNo,
        companyName: row.companyName,
        ok: false,
        message: "企業名・担当者名・メールアドレスは必須です",
      });
      continue;
    }
    const existing = await prisma.prospectContact.findUnique({ where: { email: row.email } });
    if (existing) {
      results.push({
        row: rowNo,
        companyName: row.companyName,
        ok: true,
        skipped: true,
        message: "スキップ: このメールアドレスは登録済みです",
      });
      continue;
    }
    await prisma.prospectContact.create({
      data: { companyName: row.companyName, contactName: row.ownerName, email: row.email },
    });
    created++;
    results.push({ row: rowNo, companyName: row.companyName, ok: true });
  }
  await audit({
    action: "ProspectsImported",
    targetType: "ProspectContact",
    metadata: { rows: rows.length, created },
  });
  return { created, results };
}

// 運営: 販促先の一覧（メール配信の宛先選択用）
export async function listProspects() {
  const items = await prisma.prospectContact.findMany({
    orderBy: [{ companyName: "asc" }, { createdAt: "asc" }],
    take: 5000,
  });
  return { items };
}

// 運営: 販促先の削除
export async function deleteProspect(id: string) {
  const prospect = await prisma.prospectContact.findUnique({ where: { id } });
  if (!prospect) return { error: { code: "NOT_FOUND" as const } };
  await prisma.prospectContact.delete({ where: { id } });
  await audit({
    action: "ProspectDeleted",
    targetType: "ProspectContact",
    targetId: id,
  });
  return { ok: true as const };
}

// 運営: 選択した担当者・販促先への一斉メール配信（営業PR・お知らせ）。
// 実行は運営者の明示操作を前提とする。同一メールアドレスへの重複配信は除外。
// 監査ログには件名・件数のみ記録し、宛先の氏名・メールアドレス（PII）は含めない。
export async function sendBroadcastMailByOperations(input: {
  memberIds?: string[];
  prospectIds?: string[];
  subject: string;
  body: string;
}) {
  const memberIds = [...new Set(input.memberIds ?? [])];
  const prospectIds = [...new Set(input.prospectIds ?? [])];
  const requested = memberIds.length + prospectIds.length;
  if (requested === 0)
    return { error: { code: "VALIDATION_ERROR" as const, message: "宛先を選択してください" } };
  const foundMembers = memberIds.length
    ? await prisma.companyMember.findMany({
        where: { id: { in: memberIds } },
        include: { userAccount: true, company: { select: { status: true } } },
      })
    : [];
  // 未開通（承認待ち・無効）の企業の担当者には配信しない（2026-12-26 郭指示）。宛先に含まれていても除外する
  const members = foundMembers.filter((m) => m.company.status === "ACTIVE");
  const excluded = foundMembers.length - members.length;
  const prospects = prospectIds.length
    ? await prisma.prospectContact.findMany({ where: { id: { in: prospectIds } } })
    : [];
  const recipients = [
    ...members.map((m) => m.userAccount.email),
    ...prospects.map((p) => p.email),
  ];
  if (recipients.length === 0)
    return {
      error: {
        code: "NOT_FOUND" as const,
        message:
          excluded > 0
            ? "配信できる宛先がありません（未開通の企業の担当者には配信しません）"
            : "宛先が見つかりません",
      },
    };
  const seen = new Set<string>();
  let sent = 0;
  for (const email of recipients) {
    if (seen.has(email)) continue;
    seen.add(email);
    await sendMail({ to: email, subject: input.subject, body: input.body });
    sent++;
  }
  await audit({
    action: "OperationsBroadcastMailSent",
    targetType: "CompanyMember",
    metadata: {
      subject: input.subject,
      requested,
      sent,
      prospects: prospects.length,
      excluded, // 未開通の企業の担当者として除外した件数
    },
  });
  return { sent, excluded, notFound: requested - foundMembers.length - prospects.length };
}

const ASSIGNABLE_ROLES = [
  "ADMIN",
  "SALES",
  "HR_MANAGER",
  "PROJECT_MANAGER",
  "CONTRACT",
  "ACCOUNTING",
  "PRIVACY_OFFICER",
  "AUDITOR",
  "VIEWER",
] as const;
type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

// 担当者招待（§6.4, §28: /company/members/invitations）
// 初期パスワードは招待メール（SES）で本人に送り、画面にも一度だけ返す。
export async function inviteMember(
  auth: AuthContext,
  input: { email: string; name: string; roles: string[] }
) {
  const roles = input.roles.filter((r): r is AssignableRole =>
    (ASSIGNABLE_ROLES as readonly string[]).includes(r)
  );
  if (roles.length === 0)
    return { error: { code: "VALIDATION_ERROR" as const, message: "ロールを1つ以上選択してください（代表は招待できません）" } };
  const existing = await prisma.userAccount.findUnique({ where: { email: input.email } });
  if (existing)
    return { error: { code: "DUPLICATE_ENTRY" as const, message: "このメールアドレスは登録済みです" } };

  const initialPassword = randomBytes(9).toString("base64url");
  const passwordHash = await hashPassword(initialPassword);
  const member = await prisma.$transaction(async (tx) => {
    const account = await tx.userAccount.create({
      data: { email: input.email, passwordHash, name: input.name },
    });
    const member = await tx.companyMember.create({
      data: { companyId: auth.companyId, userAccountId: account.id },
    });
    await tx.companyMemberRole.createMany({
      data: roles.map((role) => ({ memberId: member.id, role })),
    });
    return member;
  });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "MemberInvited",
    targetType: "CompanyMember",
    targetId: member.id,
    metadata: { roles },
  });
  const company = await prisma.company.findUnique({ where: { id: auth.companyId } });
  await sendMail({
    to: input.email,
    subject: "【SES DirectMatch】メンバー招待のお知らせ",
    body: `${input.name} 様

${company?.name ?? ""} のメンバーとして招待されました。
以下の URL から次の初期パスワードでログインし、パスワードを変更してください。

ログイン: ${appBaseUrl()}/login
メールアドレス: ${input.email}
初期パスワード: ${initialPassword}`,
  });
  return { memberId: member.id, initialPassword };
}

// ロール変更（§7.2）。オーナーロールの付与・剥奪はこのAPIでは行わない。
export async function updateMemberRoles(
  auth: AuthContext,
  memberId: string,
  roles: string[]
) {
  const member = await prisma.companyMember.findFirst({
    where: { id: memberId, companyId: auth.companyId }, // テナント分離
    include: { roles: true },
  });
  if (!member) return { error: { code: "NOT_FOUND" as const } };
  if (member.roles.some((r) => r.role === "OWNER"))
    return { error: { code: "FORBIDDEN" as const, message: "代表のロールは変更できません" } };

  const nextRoles = roles.filter((r): r is AssignableRole =>
    (ASSIGNABLE_ROLES as readonly string[]).includes(r)
  );
  if (nextRoles.length === 0)
    return { error: { code: "VALIDATION_ERROR" as const, message: "ロールを1つ以上指定してください" } };

  await prisma.$transaction([
    prisma.companyMemberRole.deleteMany({ where: { memberId } }),
    prisma.companyMemberRole.createMany({
      data: nextRoles.map((role) => ({ memberId, role })),
    }),
  ]);
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "MemberRolesUpdated",
    targetType: "CompanyMember",
    targetId: memberId,
    metadata: { roles: nextRoles },
  });
  return { ok: true as const };
}

// 退職・停止（§7.6 の一部: ログイン停止 + セッション失効）
export async function suspendMember(auth: AuthContext, memberId: string) {
  const member = await prisma.companyMember.findFirst({
    where: { id: memberId, companyId: auth.companyId },
    include: { roles: true },
  });
  if (!member) return { error: { code: "NOT_FOUND" as const } };
  if (member.roles.some((r) => r.role === "OWNER"))
    return { error: { code: "FORBIDDEN" as const, message: "代表は停止できません" } };
  if (member.id === auth.memberId)
    return { error: { code: "FORBIDDEN" as const, message: "自分自身は停止できません" } };

  await prisma.$transaction([
    prisma.companyMember.update({ where: { id: memberId }, data: { status: "RETIRED" } }),
    prisma.session.deleteMany({ where: { userAccountId: member.userAccountId } }), // 全端末ログアウト
  ]);
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "MemberSuspended",
    targetType: "CompanyMember",
    targetId: memberId,
  });
  return { ok: true as const };
}

// 担当者情報の修正（氏名・メールアドレス）。オーナーは対象外。
export async function updateMemberProfile(
  auth: AuthContext,
  memberId: string,
  input: { name: string; email: string }
) {
  const member = await prisma.companyMember.findFirst({
    where: { id: memberId, companyId: auth.companyId }, // テナント分離
    include: { roles: true, userAccount: true },
  });
  if (!member) return { error: { code: "NOT_FOUND" as const } };
  if (member.roles.some((r) => r.role === "OWNER"))
    return { error: { code: "FORBIDDEN" as const, message: "代表の情報は変更できません" } };
  if (input.email !== member.userAccount.email) {
    const dup = await prisma.userAccount.findUnique({ where: { email: input.email } });
    if (dup)
      return { error: { code: "DUPLICATE_ENTRY" as const, message: "このメールアドレスは登録済みです" } };
  }
  await prisma.userAccount.update({
    where: { id: member.userAccountId },
    data: { name: input.name, email: input.email },
  });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "MemberProfileUpdated",
    targetType: "CompanyMember",
    targetId: memberId,
    metadata: { emailChanged: input.email !== member.userAccount.email }, // 監査ログに PII は含めない
  });
  return { ok: true as const };
}

// 再招待: 初期パスワードを再発行して招待メールを再送する（§6.4）。
// 旧パスワード・旧セッションは失効し、停止（RETIRED）中の担当者は有効に戻す。
export async function reinviteMember(auth: AuthContext, memberId: string) {
  const member = await prisma.companyMember.findFirst({
    where: { id: memberId, companyId: auth.companyId }, // テナント分離
    include: { roles: true, userAccount: true },
  });
  if (!member) return { error: { code: "NOT_FOUND" as const } };
  if (member.roles.some((r) => r.role === "OWNER"))
    return { error: { code: "FORBIDDEN" as const, message: "代表は再招待できません" } };
  if (member.id === auth.memberId)
    return { error: { code: "FORBIDDEN" as const, message: "自分自身は再招待できません" } };

  const initialPassword = randomBytes(9).toString("base64url");
  const passwordHash = await hashPassword(initialPassword);
  await prisma.$transaction([
    prisma.userAccount.update({ where: { id: member.userAccountId }, data: { passwordHash } }),
    prisma.companyMember.update({ where: { id: memberId }, data: { status: "ACTIVE" } }),
    prisma.session.deleteMany({ where: { userAccountId: member.userAccountId } }), // 全端末ログアウト
  ]);
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "MemberReinvited",
    targetType: "CompanyMember",
    targetId: memberId,
  });
  const company = await prisma.company.findUnique({ where: { id: auth.companyId } });
  await sendMail({
    to: member.userAccount.email,
    subject: "【SES DirectMatch】メンバー招待のお知らせ（再送）",
    body: `${member.userAccount.name} 様

${company?.name ?? ""} のメンバーとして招待されました。
以下の URL から次の初期パスワードでログインし、パスワードを変更してください。
（以前の招待のパスワードは無効になりました）

ログイン: ${appBaseUrl()}/login
メールアドレス: ${member.userAccount.email}
初期パスワード: ${initialPassword}`,
  });
  return { memberId: member.id, initialPassword };
}

// 担当者の削除（アカウント物理削除）。オーナー・自分自身は削除不可。
export async function deleteMember(auth: AuthContext, memberId: string) {
  const member = await prisma.companyMember.findFirst({
    where: { id: memberId, companyId: auth.companyId }, // テナント分離
    include: { roles: true },
  });
  if (!member) return { error: { code: "NOT_FOUND" as const } };
  if (member.roles.some((r) => r.role === "OWNER"))
    return { error: { code: "FORBIDDEN" as const, message: "代表は削除できません" } };
  if (member.id === auth.memberId)
    return { error: { code: "FORBIDDEN" as const, message: "自分自身は削除できません" } };

  await prisma.$transaction(async (tx) => {
    await tx.companyMemberRole.deleteMany({ where: { memberId } });
    await tx.companyMember.delete({ where: { id: memberId } });
    // 他企業への所属が残っていない場合のみアカウント本体とセッションを削除
    const remaining = await tx.companyMember.count({
      where: { userAccountId: member.userAccountId },
    });
    if (remaining === 0) {
      await tx.session.deleteMany({ where: { userAccountId: member.userAccountId } });
      await tx.userAccount.delete({ where: { id: member.userAccountId } });
    }
  });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "MemberDeleted",
    targetType: "CompanyMember",
    targetId: memberId, // 監査ログに氏名・メール等の PII は含めない
  });
  return { ok: true as const };
}

// ---- 利用プラン（PRO版仕様書 §2, §5, §8.1）----

// 自社のプラン情報（企業コンソール表示用）
export async function getOwnPlan(auth: AuthContext) {
  const c = await prisma.company.findUniqueOrThrow({
    where: { id: auth.companyId },
    select: {
      plan: true,
      planStartedAt: true,
      planExpiresAt: true,
      planSeats: true,
      planBillingCycle: true,
      paymentMethod: true,
    },
  });
  const activeMembers = await prisma.companyMember.count({
    where: { companyId: auth.companyId, status: "ACTIVE" },
  });
  return {
    plan: c.plan,
    effectivePlan: effectivePlan(c),
    planStartedAt: c.planStartedAt,
    planExpiresAt: c.planExpiresAt,
    planSeats: c.planSeats,
    planBillingCycle: c.planBillingCycle,
    paymentMethod: c.paymentMethod,
    activeMembers,
  };
}

// 運営: プラン変更（TRIAL 付与・PRO 開始・期限・席数・決済方法）。企業側からは変更できない。
// 期限は FREE では持たない。TRIAL は期限必須（既定 30日）。監査に記録する（個人情報は含めない）
export async function updateCompanyPlanByOperations(
  companyId: string,
  input: {
    plan: "FREE" | "TRIAL" | "PRO";
    planExpiresAt?: string | null; // "YYYY-MM-DD"（その日の終わり JST まで有効）または null
    planSeats?: number;
    paymentMethod?: "INVOICE" | "CARD";
  }
) {
  // 支払周期は月払いのみ（年払いは 2026-11-05 廃止）。既存の YEARLY 設定があっても MONTHLY に戻す
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) return { error: { code: "NOT_FOUND" as const } };
  // カード決済（Stripe）で契約中の企業は、プラン・決済方法を運営側で変えない（二重請求・請求漏れを防ぐ。§4.15）
  if (company.stripeSubscriptionId && (input.plan !== company.plan || (input.paymentMethod && input.paymentMethod !== "CARD")))
    return {
      error: {
        code: "VERSION_CONFLICT" as const,
        message: "カード決済（Stripe）で契約中のため、プランと決済方法は変更できません。先に Stripe 側のサブスクリプションを解約してください（席数・期限は変更可）",
      },
    };

  let planExpiresAt: Date | null = null;
  if (input.plan !== "FREE") {
    if (input.planExpiresAt) {
      // 日付のみの指定はその日の 23:59:59 JST（= 翌日 00:00 JST の直前）まで有効とする
      const d = new Date(`${input.planExpiresAt}T23:59:59+09:00`);
      if (isNaN(d.getTime()))
        return { error: { code: "VALIDATION_ERROR" as const, message: "期限の日付が不正です" } };
      planExpiresAt = d;
    } else if (input.plan === "TRIAL") {
      planExpiresAt = new Date(Date.now() + TRIAL_DAYS * 86_400_000);
    }
  }
  const planSeats = input.planSeats ?? company.planSeats;
  if (!Number.isInteger(planSeats) || planSeats < 1)
    return { error: { code: "VALIDATION_ERROR" as const, message: "席数は1以上の整数で入力してください" } };

  const startedAt =
    input.plan === "FREE" ? null : company.plan === "FREE" || company.plan !== input.plan ? new Date() : company.planStartedAt;
  const updated = await prisma.company.update({
    where: { id: companyId },
    data: {
      plan: input.plan,
      planExpiresAt,
      planStartedAt: startedAt,
      planSeats,
      planBillingCycle: "MONTHLY",
      paymentMethod: input.paymentMethod ?? company.paymentMethod,
    },
  });
  await audit({
    tenantCompanyId: companyId,
    action: "company.plan.update",
    targetType: "Company",
    targetId: companyId,
    metadata: {
      from: company.plan,
      to: updated.plan,
      planExpiresAt: updated.planExpiresAt?.toISOString() ?? null,
      planSeats: updated.planSeats,
      planBillingCycle: updated.planBillingCycle,
      paymentMethod: updated.paymentMethod,
      by: "operations",
    },
  });
  return { ok: true, plan: updated.plan, planExpiresAt: updated.planExpiresAt, planStartedAt: updated.planStartedAt };
}
