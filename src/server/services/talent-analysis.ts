// LLM 人材分析（PRO版仕様書 §4.16、2026-11-09 郭指示）
// - 要求時のみ生成（一覧での自動生成・一括再生成はしない）。同じ対象・種別・入力ハッシュ・スキル版の保存結果があれば再利用
// - 入力は Level 1 情報のみ（logic.ts）。結果に氏名・実額・年代・国籍を含めないため、対象を閲覧できる企業間で結果を共有できる
// - プロフィール分析は PRO（talent_analysis）、マッチ理由の言語化は基本版にも開放
// - 結果は助言。採否・公開・単価を自動で変えない
import { prisma } from "@/server/db";
import { audit } from "@/server/audit";
import type { AuthContext } from "@/server/auth/session";
import { assertFeature } from "@/server/plan/features";
import { llmGateway } from "@/server/pipeline/llm";
import { score } from "@/server/matching/engine";
import { loadSkill } from "@/server/analysis/skills";
import { SKILL_OUTPUT, type AnalysisKind, type CompanyAnalysisKind, type SheetAdviceResult, type SkillName } from "@/server/analysis/schemas";
import {
  analysisFreshness,
  findForbiddenKeys,
  hashInput,
  matchExplainInput,
  profileInput,
  projectInput,
} from "@/server/analysis/logic";
import { fulfillmentTable, marketDemand, rateAssessment } from "@/server/analysis/gap";
import { checkSummaryDraft, portfolioSummary, sheetAdviceInput, type PortfolioFunnel, type PortfolioSummary } from "@/server/analysis/portfolio";
import { aggregateMarketRates, getFunnel, rangeOfMonths } from "./analytics";
import { prefectureOf } from "@/lib/constants";
import { buildTermNormalizer, toEngineerForMatch, toProjectForMatch } from "./matching";
import type { Prisma } from "@prisma/client";

type SvcError = { error: { code: "NOT_FOUND" | "PLAN_REQUIRED" | "VALIDATION_ERROR" | "LLM_ERROR" | "FORBIDDEN"; message?: string } };

export type AnalysisView = {
  id: string;
  kind: AnalysisKind;
  result: unknown;
  skillVersion: string;
  model: string;
  createdAt: string;
  reused: boolean; // true=保存結果を返した（LLM を呼んでいない）
};

export type AnalysisStatus = {
  analysis: AnalysisView | null;
  stale: boolean; // 入力（人材・案件）が変わった → 「再分析」を案内
  skillOutdated: boolean; // スキルが改訂された → 「新しい分析観点があります」を案内
  currentSkillVersion: string;
};

// 対象の人材を取得（getEngineer と同じ可視性: 自社は常に、他社は公開中のみ。論理削除は自社のみ）
async function loadEngineer(auth: AuthContext, engineerId: string) {
  const e = await prisma.engineer.findUnique({
    where: { id: engineerId },
    include: { skills: true, consents: true },
  });
  if (!e) return null;
  if (e.tenantCompanyId !== auth.companyId && (e.deletedAt || e.status !== "PUBLISHED")) return null;
  return e;
}

async function loadProject(auth: AuthContext, projectId: string) {
  const p = await prisma.project.findUnique({ where: { id: projectId }, include: { skills: true } });
  if (!p) return null;
  if (p.tenantCompanyId !== auth.companyId && p.status !== "PUBLISHED") return null;
  return p;
}

// 直近の保存結果（対象・種別・案件が一致するもの。要求企業は問わない＝Level 1 の結果は共有）
async function latestSaved(engineerId: string, kind: AnalysisKind, projectId: string | null) {
  return prisma.engineerAnalysis.findFirst({
    where: { engineerId, kind, projectId },
    orderBy: { createdAt: "desc" },
  });
}

async function reusable(engineerId: string, kind: AnalysisKind, projectId: string | null, inputHash: string, skillVersion: string) {
  return prisma.engineerAnalysis.findFirst({
    where: { engineerId, kind, projectId, inputHash, skillVersion },
    orderBy: { createdAt: "desc" },
  });
}

function toView(row: { id: string; kind: string; result: unknown; skillVersion: string; model: string; createdAt: Date }, reused: boolean): AnalysisView {
  return {
    id: row.id,
    kind: row.kind as AnalysisKind,
    result: row.result,
    skillVersion: row.skillVersion,
    model: row.model,
    createdAt: row.createdAt.toISOString(),
    reused,
  };
}

// スキルを実行して zod で検証する（共通部）。不正な出力は LLM_ERROR。
// postCheck: 保存前の追加検査（スキルシート改善提案の氏名・自社名・連絡先検査など）。文字列を返すとその理由で LLM_ERROR
async function callSkill(
  skillName: SkillName,
  input: unknown,
  postCheck?: (result: unknown) => string | null
): Promise<{ skill: ReturnType<typeof loadSkill>; run: Awaited<ReturnType<typeof llmGateway.runSkill>>; result: unknown } | SvcError> {
  const skill = loadSkill(skillName);
  const out = SKILL_OUTPUT[skillName];
  const forbidden = findForbiddenKeys(input);
  if (forbidden.length > 0)
    return { error: { code: "VALIDATION_ERROR", message: `分析入力に送信禁止の項目が含まれています（${forbidden.join(", ")}）` } };
  let run;
  try {
    run = await llmGateway.runSkill({
      name: skill.name,
      version: skill.version,
      instructions: skill.instructions,
      jsonSchema: out.json,
      input,
    });
  } catch (e) {
    return { error: { code: "LLM_ERROR", message: e instanceof Error ? e.message : "分析の生成に失敗しました" } };
  }
  const parsed = out.zod.safeParse(run.raw);
  if (!parsed.success) return { error: { code: "LLM_ERROR", message: "分析結果の形式が不正です。もう一度お試しください" } };
  const problem = postCheck?.(parsed.data);
  if (problem) return { error: { code: "LLM_ERROR", message: problem } };
  return { skill, run, result: parsed.data };
}

// 人材単位のスキルを実行して engineer_analyses に保存する
async function generate(
  auth: AuthContext,
  skillName: SkillName,
  engineerId: string,
  projectId: string | null,
  input: unknown,
  inputHash: string,
  postCheck?: (result: unknown) => string | null
): Promise<AnalysisView | SvcError> {
  const called = await callSkill(skillName, input, postCheck);
  if ("error" in called) return called;
  const { skill, run, result } = called;
  const out = SKILL_OUTPUT[skillName];
  const row = await prisma.engineerAnalysis.create({
    data: {
      tenantCompanyId: auth.companyId,
      engineerId,
      projectId,
      kind: out.kind,
      inputHash,
      skillVersion: skill.version,
      result: result as Prisma.InputJsonValue,
      model: run.model,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
    },
  });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "EngineerAnalysisGenerated",
    targetType: "Engineer",
    targetId: engineerId, // 結果本文・氏名は記録しない
    metadata: { kind: out.kind, projectId, skill: skill.name, skillVersion: skill.version, model: run.model },
  });
  return toView(row, false);
}

// ---- 人材プロフィール分析（PRO）----

export async function getProfileAnalysis(auth: AuthContext, engineerId: string): Promise<AnalysisStatus | SvcError> {
  const gate = assertFeature(auth, "talent_analysis");
  if (gate) return gate;
  const e = await loadEngineer(auth, engineerId);
  if (!e) return { error: { code: "NOT_FOUND" } };
  const skill = loadSkill("engineer-profile");
  const hash = hashInput(profileInput(e));
  const saved = await latestSaved(e.id, "PROFILE", null);
  const f = analysisFreshness(saved, hash, skill.version);
  return {
    analysis: saved ? toView(saved, true) : null,
    stale: f.stale,
    skillOutdated: f.skillOutdated,
    currentSkillVersion: skill.version,
  };
}

export async function runProfileAnalysis(auth: AuthContext, engineerId: string): Promise<AnalysisStatus | SvcError> {
  const gate = assertFeature(auth, "talent_analysis");
  if (gate) return gate;
  const e = await loadEngineer(auth, engineerId);
  if (!e) return { error: { code: "NOT_FOUND" } };
  const skill = loadSkill("engineer-profile");
  const input = profileInput(e);
  const hash = hashInput(input);
  const existing = await reusable(e.id, "PROFILE", null, hash, skill.version);
  const view = existing ? toView(existing, true) : await generate(auth, "engineer-profile", e.id, null, input, hash);
  if ("error" in view) return view;
  return { analysis: view, stale: false, skillOutdated: false, currentSkillVersion: skill.version };
}

// ---- マッチ理由の言語化（基本版にも開放）----

async function pairInput(auth: AuthContext, engineerId: string, projectId: string) {
  const [e, p] = await Promise.all([loadEngineer(auth, engineerId), loadProject(auth, projectId)]);
  if (!e || !p) return null;
  // マッチングサービスと同じ扱い: 自社のデータは公開前でも計算対象にする
  const normalize = await buildTermNormalizer();
  const pm = { ...toProjectForMatch(p), status: p.tenantCompanyId === auth.companyId ? ("PUBLISHED" as const) : p.status };
  const em = { ...toEngineerForMatch(e), status: e.tenantCompanyId === auth.companyId ? ("PUBLISHED" as const) : e.status };
  const match = score(pm, em, { normalize });
  const projectForAnalysis = {
    ...p,
    requiredSkills: p.skills.filter((s) => s.required).map((s) => ({ name: s.name, minMonths: s.minMonths })),
    preferredSkills: p.skills.filter((s) => !s.required).map((s) => ({ name: s.name })),
  };
  return { e, p, input: matchExplainInput(projectForAnalysis, e, match), match };
}

export async function getMatchExplain(auth: AuthContext, engineerId: string, projectId: string): Promise<(AnalysisStatus & { match: unknown }) | SvcError> {
  const pair = await pairInput(auth, engineerId, projectId);
  if (!pair) return { error: { code: "NOT_FOUND" } };
  const skill = loadSkill("match-explain");
  const hash = hashInput(pair.input);
  const saved = await latestSaved(pair.e.id, "MATCH_EXPLAIN", pair.p.id);
  const f = analysisFreshness(saved, hash, skill.version);
  return {
    analysis: saved ? toView(saved, true) : null,
    stale: f.stale,
    skillOutdated: f.skillOutdated,
    currentSkillVersion: skill.version,
    match: pair.match,
  };
}

export async function runMatchExplain(auth: AuthContext, engineerId: string, projectId: string): Promise<(AnalysisStatus & { match: unknown }) | SvcError> {
  const pair = await pairInput(auth, engineerId, projectId);
  if (!pair) return { error: { code: "NOT_FOUND" } };
  const skill = loadSkill("match-explain");
  const hash = hashInput(pair.input);
  const existing = await reusable(pair.e.id, "MATCH_EXPLAIN", pair.p.id, hash, skill.version);
  const view = existing ? toView(existing, true) : await generate(auth, "match-explain", pair.e.id, pair.p.id, pair.input, hash);
  if ("error" in view) return view;
  return { analysis: view, stale: false, skillOutdated: false, currentSkillVersion: skill.version, match: pair.match };
}

// ---- 第2段階（2026-11-09 郭確定）: スキルギャップ（対象案件あり）／市場需要とのギャップ／適正単価。いずれも PRO ----

// 案件の必須・歓迎スキルの形に揃える（分析入力用）
const projectSkills = (p: { skills: { name: string; required: boolean; minMonths: number | null }[] }) => ({
  requiredSkills: p.skills.filter((s) => s.required).map((s) => ({ name: s.name, minMonths: s.minMonths })),
  preferredSkills: p.skills.filter((s) => !s.required).map((s) => ({ name: s.name })),
});

// スキルギャップ（人材 × 案件）。ハードフィルターの通過有無にかかわらず実行できる
async function gapPairInput(auth: AuthContext, engineerId: string, projectId: string) {
  const [e, p] = await Promise.all([loadEngineer(auth, engineerId), loadProject(auth, projectId)]);
  if (!e || !p) return null;
  const normalize = await buildTermNormalizer();
  const fulfillment = fulfillmentTable(projectSkills(p), e, normalize);
  const input = { fulfillment, project: projectInput({ ...p, ...projectSkills(p) }), engineer: profileInput(e) };
  return { e, p, input, fulfillment };
}

export async function getSkillGap(auth: AuthContext, engineerId: string, projectId: string): Promise<(AnalysisStatus & { fulfillment: unknown }) | SvcError> {
  const gate = assertFeature(auth, "talent_analysis");
  if (gate) return gate;
  const pair = await gapPairInput(auth, engineerId, projectId);
  if (!pair) return { error: { code: "NOT_FOUND" } };
  const skill = loadSkill("skill-gap");
  const hash = hashInput(pair.input);
  const saved = await latestSaved(pair.e.id, "SKILL_GAP", pair.p.id);
  const f = analysisFreshness(saved, hash, skill.version);
  return { analysis: saved ? toView(saved, true) : null, stale: f.stale, skillOutdated: f.skillOutdated, currentSkillVersion: skill.version, fulfillment: pair.fulfillment };
}

export async function runSkillGap(auth: AuthContext, engineerId: string, projectId: string): Promise<(AnalysisStatus & { fulfillment: unknown }) | SvcError> {
  const gate = assertFeature(auth, "talent_analysis");
  if (gate) return gate;
  const pair = await gapPairInput(auth, engineerId, projectId);
  if (!pair) return { error: { code: "NOT_FOUND" } };
  const skill = loadSkill("skill-gap");
  const hash = hashInput(pair.input);
  const existing = await reusable(pair.e.id, "SKILL_GAP", pair.p.id, hash, skill.version);
  const view = existing ? toView(existing, true) : await generate(auth, "skill-gap", pair.e.id, pair.p.id, pair.input, hash);
  if ("error" in view) return view;
  return { analysis: view, stale: false, skillOutdated: false, currentSkillVersion: skill.version, fulfillment: pair.fulfillment };
}

// 市場需要（公開案件の必須スキル）。企業名・案件名は取得しない
async function publishedProjectsForMarket() {
  const projects = await prisma.project.findMany({
    where: { status: "PUBLISHED", workflowStatus: { notIn: ["ENDED", "CONTRACTED"] } },
    select: { industry: true, processes: true, locationCity: true, rateMaxYen: true, skills: { where: { required: true }, select: { name: true } } },
  });
  return projects.map((p) => ({
    requiredSkills: p.skills.map((s) => s.name),
    industry: p.industry,
    processes: p.processes,
    locationCity: p.locationCity,
    rateMaxYen: p.rateMaxYen,
  }));
}

async function marketGapInput(auth: AuthContext, engineerId: string) {
  const e = await loadEngineer(auth, engineerId);
  if (!e) return null;
  const [projects, normalize] = await Promise.all([publishedProjectsForMarket(), buildTermNormalizer()]);
  const demand = marketDemand(projects, e, normalize);
  return { e, input: { demand, engineer: profileInput(e) }, demand };
}

export async function getMarketGap(auth: AuthContext, engineerId: string): Promise<(AnalysisStatus & { demand: unknown }) | SvcError> {
  const gate = assertFeature(auth, "talent_analysis");
  if (gate) return gate;
  const r = await marketGapInput(auth, engineerId);
  if (!r) return { error: { code: "NOT_FOUND" } };
  const skill = loadSkill("market-gap");
  const hash = hashInput(r.input);
  const saved = await latestSaved(r.e.id, "MARKET_GAP", null);
  const f = analysisFreshness(saved, hash, skill.version);
  return { analysis: saved ? toView(saved, true) : null, stale: f.stale, skillOutdated: f.skillOutdated, currentSkillVersion: skill.version, demand: r.demand };
}

export async function runMarketGap(auth: AuthContext, engineerId: string): Promise<(AnalysisStatus & { demand: unknown }) | SvcError> {
  const gate = assertFeature(auth, "talent_analysis");
  if (gate) return gate;
  const r = await marketGapInput(auth, engineerId);
  if (!r) return { error: { code: "NOT_FOUND" } };
  const skill = loadSkill("market-gap");
  const hash = hashInput(r.input);
  const existing = await reusable(r.e.id, "MARKET_GAP", null, hash, skill.version);
  const view = existing ? toView(existing, true) : await generate(auth, "market-gap", r.e.id, null, r.input, hash);
  if ("error" in view) return view;
  return { analysis: view, stale: false, skillOutdated: false, currentSkillVersion: skill.version, demand: r.demand };
}

// 適正単価（自社人材のみ。他社人材の値付けの材料にしない）。市場レンジは公開案件の単価上限（analytics と同じ集計）
type RateInput = { e: { id: string }; input: unknown; assessment: unknown };
async function rateInput(auth: AuthContext, engineerId: string): Promise<RateInput | SvcError> {
  const e = await loadEngineer(auth, engineerId);
  if (!e) return { error: { code: "NOT_FOUND" as const } };
  if (e.tenantCompanyId !== auth.companyId) return { error: { code: "FORBIDDEN" as const, message: "適正単価の助言は自社人材のみ利用できます" } };
  const [projects, normalize] = await Promise.all([publishedProjectsForMarket(), buildTermNormalizer()]);
  const byPrefecture = aggregateMarketRates(projects);
  const nationwide = aggregateMarketRates(projects.map((p) => ({ ...p, locationCity: null })));
  const assessment = rateAssessment(
    { desiredRateYen: e.desiredRateYen, residencePrefecture: prefectureOf(e.residenceCity), skills: e.skills },
    { byPrefecture, nationwide },
    normalize
  );
  return { e, input: { assessment, engineer: profileInput(e) }, assessment };
}

export async function getRateAdvice(auth: AuthContext, engineerId: string): Promise<(AnalysisStatus & { assessment: unknown }) | SvcError> {
  const gate = assertFeature(auth, "talent_analysis");
  if (gate) return gate;
  const r = await rateInput(auth, engineerId);
  if ("error" in r) return r;
  const skill = loadSkill("rate-advice");
  const hash = hashInput(r.input);
  const saved = await latestSaved(r.e.id, "RATE_ADVICE", null);
  const f = analysisFreshness(saved, hash, skill.version);
  return { analysis: saved ? toView(saved, true) : null, stale: f.stale, skillOutdated: f.skillOutdated, currentSkillVersion: skill.version, assessment: r.assessment };
}

export async function runRateAdvice(auth: AuthContext, engineerId: string): Promise<(AnalysisStatus & { assessment: unknown }) | SvcError> {
  const gate = assertFeature(auth, "talent_analysis");
  if (gate) return gate;
  const r = await rateInput(auth, engineerId);
  if ("error" in r) return r;
  const skill = loadSkill("rate-advice");
  const hash = hashInput(r.input);
  const existing = await reusable(r.e.id, "RATE_ADVICE", null, hash, skill.version);
  const view = existing ? toView(existing, true) : await generate(auth, "rate-advice", r.e.id, null, r.input, hash);
  if ("error" in view) return view;
  return { analysis: view, stale: false, skillOutdated: false, currentSkillVersion: skill.version, assessment: r.assessment };
}

// ---- 第3段階（2026-11-09 郭確定）: スキルシート改善提案（自社人材のみ）／自社ポートフォリオ分析（企業単位）。いずれも PRO ----

// スキルシート改善提案。入力に取込原文（自社のみ参照可。氏名を含み得る）を含めるため自社人材に限定し、
// 出力の概要案は保存前に氏名・自社名・連絡先を検査する（含まれていれば保存せず LLM_ERROR）
type SheetInput = { e: { id: string; name: string }; input: unknown; companyName: string | null; hasSourceText: boolean };
async function sheetInput(auth: AuthContext, engineerId: string): Promise<SheetInput | SvcError> {
  const e = await loadEngineer(auth, engineerId);
  if (!e) return { error: { code: "NOT_FOUND" as const } };
  if (e.tenantCompanyId !== auth.companyId) return { error: { code: "FORBIDDEN" as const, message: "スキルシート改善提案は自社人材のみ利用できます" } };
  const [projects, normalize, company] = await Promise.all([
    publishedProjectsForMarket(),
    buildTermNormalizer(),
    prisma.company.findUnique({ where: { id: auth.companyId }, select: { name: true } }),
  ]);
  const demand = marketDemand(projects, e, normalize);
  const input = sheetAdviceInput(e, demand, e.maskedSourceText);
  return { e, input, companyName: company?.name ?? null, hasSourceText: input.sourceText != null };
}

const sheetPostCheck = (ctx: { engineerName: string; companyName: string | null }) => (result: unknown) => {
  const problems = checkSummaryDraft((result as SheetAdviceResult).summaryDraft, ctx);
  if (problems.length === 0) return null;
  const labels = problems.map((p) => (p === "NAME" ? "氏名" : p === "COMPANY_NAME" ? "自社名" : "連絡先")).join("・");
  return `改善案に${labels}が含まれていたため保存しませんでした。もう一度お試しください`;
};

export async function getSheetAdvice(auth: AuthContext, engineerId: string): Promise<(AnalysisStatus & { hasSourceText: boolean }) | SvcError> {
  const gate = assertFeature(auth, "talent_analysis");
  if (gate) return gate;
  const r = await sheetInput(auth, engineerId);
  if ("error" in r) return r;
  const skill = loadSkill("sheet-advice");
  const hash = hashInput(r.input);
  const saved = await latestSaved(r.e.id, "SHEET_ADVICE", null);
  const f = analysisFreshness(saved, hash, skill.version);
  return { analysis: saved ? toView(saved, true) : null, stale: f.stale, skillOutdated: f.skillOutdated, currentSkillVersion: skill.version, hasSourceText: r.hasSourceText };
}

export async function runSheetAdvice(auth: AuthContext, engineerId: string): Promise<(AnalysisStatus & { hasSourceText: boolean }) | SvcError> {
  const gate = assertFeature(auth, "talent_analysis");
  if (gate) return gate;
  const r = await sheetInput(auth, engineerId);
  if ("error" in r) return r;
  const skill = loadSkill("sheet-advice");
  const hash = hashInput(r.input);
  const existing = await reusable(r.e.id, "SHEET_ADVICE", null, hash, skill.version);
  const view = existing
    ? toView(existing, true)
    : await generate(auth, "sheet-advice", r.e.id, null, r.input, hash, sheetPostCheck({ engineerName: r.e.name, companyName: r.companyName }));
  if ("error" in view) return view;
  return { analysis: view, stale: false, skillOutdated: false, currentSkillVersion: skill.version, hasSourceText: r.hasSourceText };
}

// 自社ポートフォリオ分析（企業単位、company_analyses）。自社人材全体（論理削除を除く。公開・下書きとも）の集計値だけを渡す
export const PORTFOLIO_FUNNEL_MONTHS = 6;

export type PortfolioStatus = {
  analysis: (Omit<AnalysisView, "kind"> & { kind: CompanyAnalysisKind }) | null;
  stale: boolean;
  skillOutdated: boolean;
  currentSkillVersion: string;
  summary: PortfolioSummary; // 機械集計（画面にも表示）
};

async function portfolioInput(auth: AuthContext) {
  const [engineers, projects, normalize, funnel] = await Promise.all([
    prisma.engineer.findMany({
      where: { tenantCompanyId: auth.companyId, deletedAt: null },
      select: {
        status: true,
        workStatus: true,
        affiliationType: true,
        desiredRateYen: true,
        availableFrom: true,
        processes: true,
        roles: true,
        industries: true,
        skills: { select: { name: true, months: true, lastUsedAt: true } },
      },
    }),
    publishedProjectsForMarket(),
    buildTermNormalizer(),
    getFunnel(auth, rangeOfMonths(PORTFOLIO_FUNNEL_MONTHS)),
  ]);
  const nationwide = aggregateMarketRates(projects.map((p) => ({ ...p, locationCity: null })));
  const f: PortfolioFunnel = {
    months: PORTFOLIO_FUNNEL_MONTHS,
    submitted: funnel.total.submitted,
    approved: funnel.total.approved,
    interviewed: funnel.total.interviewed,
    contracted: funnel.total.contracted,
    sentSubmitted: funnel.sent.submitted,
    receivedSubmitted: funnel.received.submitted,
  };
  return portfolioSummary(engineers, projects, nationwide, f, normalize);
}

function toCompanyView(row: { id: string; kind: string; result: unknown; skillVersion: string; model: string; createdAt: Date }, reused: boolean) {
  return { ...toView(row, reused), kind: row.kind as CompanyAnalysisKind };
}

export async function getPortfolio(auth: AuthContext): Promise<PortfolioStatus | SvcError> {
  const gate = assertFeature(auth, "talent_analysis");
  if (gate) return gate;
  const summary = await portfolioInput(auth);
  const skill = loadSkill("portfolio");
  const hash = hashInput(summary);
  const saved = await prisma.companyAnalysis.findFirst({ where: { tenantCompanyId: auth.companyId, kind: "PORTFOLIO" }, orderBy: { createdAt: "desc" } });
  const f = analysisFreshness(saved, hash, skill.version);
  return { analysis: saved ? toCompanyView(saved, true) : null, stale: f.stale, skillOutdated: f.skillOutdated, currentSkillVersion: skill.version, summary };
}

export async function runPortfolio(auth: AuthContext): Promise<PortfolioStatus | SvcError> {
  const gate = assertFeature(auth, "talent_analysis");
  if (gate) return gate;
  const summary = await portfolioInput(auth);
  if (summary.headcount.total === 0) return { error: { code: "VALIDATION_ERROR", message: "分析対象の自社人材がありません" } };
  const skill = loadSkill("portfolio");
  const hash = hashInput(summary);
  const existing = await prisma.companyAnalysis.findFirst({
    where: { tenantCompanyId: auth.companyId, kind: "PORTFOLIO", inputHash: hash, skillVersion: skill.version },
    orderBy: { createdAt: "desc" },
  });
  if (existing) return { analysis: toCompanyView(existing, true), stale: false, skillOutdated: false, currentSkillVersion: skill.version, summary };
  const called = await callSkill("portfolio", summary);
  if ("error" in called) return called;
  const row = await prisma.companyAnalysis.create({
    data: {
      tenantCompanyId: auth.companyId,
      kind: "PORTFOLIO",
      inputHash: hash,
      skillVersion: skill.version,
      result: called.result as Prisma.InputJsonValue,
      model: called.run.model,
      inputTokens: called.run.inputTokens,
      outputTokens: called.run.outputTokens,
    },
  });
  await audit({
    tenantCompanyId: auth.companyId,
    actorUserId: auth.userAccountId,
    action: "CompanyAnalysisGenerated",
    targetType: "Company",
    targetId: auth.companyId,
    metadata: { kind: "PORTFOLIO", skill: skill.name, skillVersion: skill.version, model: called.run.model, headcount: summary.headcount.total },
  });
  return { analysis: toCompanyView(row, false), stale: false, skillOutdated: false, currentSkillVersion: skill.version, summary };
}
