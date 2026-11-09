// 人材分析の純粋ロジック（PRO版仕様書 §4.16）。DB・LLM に依存しない（テスト対象）。
// - LLM に渡す入力は Level 1 情報のみに整形する。氏名・実額単価・年代・国籍・最寄駅・連絡先は含めない
//   （差別要因の排除と、結果を閲覧可能な企業間で共有するため）
// - 入力ハッシュ（SHA-256）で「同じ入力なら再実行しない」を判定する。キー順に依存しないよう安定化して文字列化する
import { createHash } from "crypto";
import { AFFILIATION_LABELS, REMOTE_LEVEL_LABELS, SKILL_CATEGORY_LABELS, rateBand } from "@/lib/constants";
import type { MatchResult } from "@/server/matching/engine";

// 入力に含めてはいけない項目（キー名）。整形後の JSON にこれらのキーが現れないことをテストで保証する。
// 氏名（Engineer.name）はキー名 name がスキル名・案件名と重なるため、整形関数が項目自体を持たないことで除外する
export const FORBIDDEN_INPUT_KEYS = [
  "ageBand",
  "nationality",
  "foreignNational",
  "noForeignNational",
  "desiredRateYen",
  "nearestStation",
  "email",
  "phone",
  "tenantCompanyId",
  "companyName",
  "partnerCompanyName",
] as const;

export type EngineerForAnalysis = {
  affiliationType: string;
  residenceCity: string | null;
  availableFrom: Date | string | null;
  availabilityRate: number;
  desiredRateYen: number; // 帯に変換して渡す（実額は渡さない）
  remotePreference: string;
  maxOnsiteDaysPerWeek: number | null;
  travelOk: boolean;
  summary: string;
  processes: string[];
  roles: string[];
  industries: string[];
  skills: { category: string; name: string; months: number; lastUsedAt: Date | string | null }[];
};

export type ProfileInput = {
  affiliationType: string;
  residenceCity: string | null;
  availableFrom: string | null; // YYYY-MM（日まで渡さない）
  availabilityRate: number;
  rateBand: string;
  remotePreference: string;
  maxOnsiteDaysPerWeek: number | null;
  travelOk: boolean;
  summary: string;
  processes: string[];
  roles: string[];
  industries: string[];
  skills: { category: string; name: string; months: number; lastUsedAt: string | null }[];
};

const yearMonth = (d: Date | string | null | undefined): string | null => {
  if (!d) return null;
  const date = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 7);
};

// 人材 → Level 1 の分析入力。スキルは経験月数の降順（同数は名称順）で並べ、順序差でハッシュが変わらないようにする
export function profileInput(e: EngineerForAnalysis): ProfileInput {
  const skills = [...e.skills]
    .sort((a, b) => b.months - a.months || a.name.localeCompare(b.name, "ja"))
    .map((s) => ({
      category: SKILL_CATEGORY_LABELS[s.category] ?? s.category,
      name: s.name,
      months: s.months,
      lastUsedAt: yearMonth(s.lastUsedAt),
    }));
  return {
    affiliationType: AFFILIATION_LABELS[e.affiliationType] ?? e.affiliationType,
    residenceCity: e.residenceCity,
    availableFrom: yearMonth(e.availableFrom),
    availabilityRate: e.availabilityRate,
    rateBand: rateBand(e.desiredRateYen),
    remotePreference: REMOTE_LEVEL_LABELS[e.remotePreference] ?? e.remotePreference,
    maxOnsiteDaysPerWeek: e.maxOnsiteDaysPerWeek,
    travelOk: e.travelOk,
    summary: e.summary,
    processes: [...e.processes].sort(),
    roles: [...e.roles].sort(),
    industries: [...e.industries].sort(),
    skills,
  };
}

export type ProjectForAnalysis = {
  name: string;
  anonymousSummary: string;
  industry: string | null;
  startDate: Date | string;
  longTerm: boolean;
  locationCity: string | null;
  onsiteDaysPerWeek: number;
  remoteLevel: string;
  rateMaxYen: number; // 案件の単価上限は Level 1 で公開される情報
  contractType: string;
  allowSubtier: boolean;
  acceptedTypes: string[];
  processes: string[];
  requiredSkills: { name: string; minMonths: number | null }[];
  preferredSkills: { name: string }[];
};

export type ProjectInput = {
  name: string;
  anonymousSummary: string;
  industry: string | null;
  startMonth: string | null;
  longTerm: boolean;
  locationCity: string | null;
  onsiteDaysPerWeek: number;
  remoteLevel: string;
  rateMaxYen: number;
  contractType: string;
  allowSubtier: boolean;
  acceptedTypes: string[];
  processes: string[];
  requiredSkills: { name: string; minMonths: number | null }[];
  preferredSkills: string[];
};

export function projectInput(p: ProjectForAnalysis): ProjectInput {
  return {
    name: p.name,
    anonymousSummary: p.anonymousSummary,
    industry: p.industry,
    startMonth: yearMonth(p.startDate),
    longTerm: p.longTerm,
    locationCity: p.locationCity,
    onsiteDaysPerWeek: p.onsiteDaysPerWeek,
    remoteLevel: REMOTE_LEVEL_LABELS[p.remoteLevel] ?? p.remoteLevel,
    rateMaxYen: p.rateMaxYen,
    contractType: p.contractType,
    allowSubtier: p.allowSubtier,
    acceptedTypes: p.acceptedTypes.map((t) => AFFILIATION_LABELS[t] ?? t).sort(),
    processes: [...p.processes].sort(),
    requiredSkills: [...p.requiredSkills]
      .map((s) => ({ name: s.name, minMonths: s.minMonths ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name, "ja")),
    preferredSkills: p.preferredSkills.map((s) => s.name).sort(),
  };
}

export type MatchExplainInput = {
  match: MatchResult;
  project: ProjectInput;
  engineer: ProfileInput;
};

export function matchExplainInput(
  project: ProjectForAnalysis,
  engineer: EngineerForAnalysis,
  match: MatchResult
): MatchExplainInput {
  return {
    match: {
      passed: match.passed,
      score: match.score,
      breakdown: match.breakdown,
      matchedConditions: match.matchedConditions,
      missingConditions: match.missingConditions,
      warnings: match.warnings,
    },
    project: projectInput(project),
    engineer: profileInput(engineer),
  };
}

// キー順に依存しない JSON 文字列化（オブジェクトのキーを辞書順に並べる。配列は順序を保つ）
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

export function hashInput(input: unknown): string {
  return createHash("sha256").update(stableStringify(input)).digest("hex");
}

// 整形済み入力に禁止キーが含まれていないか（防御的チェック。含まれていれば LLM に送らない）
export function findForbiddenKeys(input: unknown): string[] {
  const found = new Set<string>();
  const walk = (v: unknown) => {
    if (v === null || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(walk);
    for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
      if ((FORBIDDEN_INPUT_KEYS as readonly string[]).includes(k)) found.add(k);
      walk(child);
    }
  };
  walk(input);
  return [...found];
}

// 保存結果の状態。stale=入力が変わった、skillOutdated=スキルが改訂された（どちらも「次に開いたとき」に再計算する遅延方式）
export function analysisFreshness(
  saved: { inputHash: string; skillVersion: string } | null,
  currentHash: string,
  currentSkillVersion: string
): { stale: boolean; skillOutdated: boolean; reusable: boolean } {
  if (!saved) return { stale: false, skillOutdated: false, reusable: false };
  const stale = saved.inputHash !== currentHash;
  const skillOutdated = saved.skillVersion !== currentSkillVersion;
  return { stale, skillOutdated, reusable: !stale && !skillOutdated };
}
