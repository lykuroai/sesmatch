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
import { SKILL_OUTPUT, type AnalysisKind, type SkillName } from "@/server/analysis/schemas";
import {
  analysisFreshness,
  findForbiddenKeys,
  hashInput,
  matchExplainInput,
  profileInput,
} from "@/server/analysis/logic";
import { buildTermNormalizer, toEngineerForMatch, toProjectForMatch } from "./matching";
import type { Prisma } from "@prisma/client";

type SvcError = { error: { code: "NOT_FOUND" | "PLAN_REQUIRED" | "VALIDATION_ERROR" | "LLM_ERROR"; message?: string } };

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

// スキルを実行して保存する（共通部）。LLM の出力は zod で検証し、不正なら LLM_ERROR
async function generate(
  auth: AuthContext,
  skillName: SkillName,
  engineerId: string,
  projectId: string | null,
  input: unknown,
  inputHash: string
): Promise<AnalysisView | SvcError> {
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
  const row = await prisma.engineerAnalysis.create({
    data: {
      tenantCompanyId: auth.companyId,
      engineerId,
      projectId,
      kind: out.kind,
      inputHash,
      skillVersion: skill.version,
      result: parsed.data as Prisma.InputJsonValue,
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
