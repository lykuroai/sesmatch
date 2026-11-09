// 第3段階（PRO版仕様書 §4.16 第3段階、2026-11-09 郭確定）の純粋ロジック。DB・LLM に依存しない（テスト対象）。
// - スキルシート改善提案: 自社人材のみ。入力は Level 1 整形＋市場需要集計＋取込原文（郭決定で含める。原文は氏名を含み得るため、
//   出力の概要案はサーバーが氏名・自社名・連絡先を検査し、含まれていれば保存しない）
// - 自社ポートフォリオ分析: 自社人材全体を集計値にしてから LLM に渡す（個人単位の情報・年代分布は渡さない）
import { AFFILIATION_LABELS, ENGINEER_WORK_STATUS_LABELS, normalizeSkillTerm, rateBand } from "@/lib/constants";
import { detectContactInfo } from "@/server/pipeline/pii";
import type { MarketRateRow } from "@/server/services/analytics";
import { profileInput, type EngineerForAnalysis, type ProfileInput } from "./logic";
import { DEMAND_MIN_SAMPLE, STALE_MONTHS, countSkills, monthKey, type DemandProject, type MarketDemand, type Normalizer, type SkillHolding } from "./gap";

// ---- スキルシート改善提案 ----

export const SOURCE_TEXT_MAX_CHARS = 6000; // 取込原文は先頭 6,000 文字まで（トークン上限と費用の抑制）

export type SheetAdviceInput = {
  engineer: ProfileInput;
  demand: MarketDemand;
  sourceText: string | null; // 取込原文（自社人材のみ。無ければ null）
  sourceTextTruncated: boolean;
};

export function sheetAdviceInput(e: EngineerForAnalysis, demand: MarketDemand, sourceText: string | null | undefined): SheetAdviceInput {
  const text = (sourceText ?? "").replace(/\r\n/g, "\n").trim();
  const truncated = text.length > SOURCE_TEXT_MAX_CHARS;
  return {
    engineer: profileInput(e),
    demand,
    sourceText: text ? (truncated ? text.slice(0, SOURCE_TEXT_MAX_CHARS) : text) : null,
    sourceTextTruncated: truncated,
  };
}

export type DraftProblem = "NAME" | "COMPANY_NAME" | "CONTACT";

const squash = (s: string) => s.replace(/[\s　]+/g, "");
const COMPANY_SUFFIX = /株式会社|有限会社|合同会社|合資会社|一般社団法人|\(株\)|（株）|\(有\)|（有）|Inc\.?|Co\.,?\s*Ltd\.?|LLC|Corp\.?/gi;

// 概要案に氏名・自社名・連絡先が含まれていないか（含まれていれば保存しない）。
// 氏名は全体・空白除去・2文字以上の各部分で照合する（「太郎」だけでも検出）
export function checkSummaryDraft(draft: string, ctx: { engineerName: string; companyName: string | null }): DraftProblem[] {
  const problems: DraftProblem[] = [];
  const text = draft;
  const squashed = squash(text);
  const name = ctx.engineerName.trim();
  if (name) {
    const parts = name.split(/[\s　・]+/).filter((p) => p.length >= 2);
    const squashedName = squash(name);
    // 空白除去後の照合は 3 文字以上のときだけ（2 文字では一般語と衝突しやすい）
    const hit = text.includes(name) || (squashedName.length >= 3 && squashed.includes(squashedName)) || parts.some((p) => text.includes(p));
    if (hit) problems.push("NAME");
  }
  const company = (ctx.companyName ?? "").trim();
  if (company) {
    const core = company.replace(COMPANY_SUFFIX, "").trim();
    const hit = text.includes(company) || (core.length >= 2 && text.includes(core));
    if (hit) problems.push("COMPANY_NAME");
  }
  if (detectContactInfo(text).length > 0) problems.push("CONTACT");
  return problems;
}

// ---- 自社ポートフォリオ分析 ----

export const PORTFOLIO_SKILL_TOP_N = 40;
export const PORTFOLIO_RATE_SKILLS_TOP_N = 10;
export const AVAILABLE_SOON_MONTHS = 3;

export type PortfolioEngineer = {
  status: string; // PUBLISHED / DRAFT / SUSPENDED
  workStatus: string; // PROPOSING / NEGOTIATING / CONTRACTED / WORKING
  affiliationType: string;
  desiredRateYen: number; // 帯に丸めて件数のみ渡す
  availableFrom: Date | string | null;
  skills: SkillHolding[];
  processes: string[];
  roles: string[];
  industries: string[];
};

export type PortfolioFunnel = {
  months: number;
  submitted: number;
  approved: number;
  interviewed: number;
  contracted: number;
  sentSubmitted: number; // 自社から申込んだ件数
  receivedSubmitted: number; // 他社から受けた件数
};

export type CountRow = { name: string; count: number };
export type PortfolioSkillRow = { skill: string; holders: number; avgMonths: number; staleHolders: number; share: number };
export type PortfolioSummary = {
  month: string;
  headcount: {
    total: number;
    published: number;
    unpublished: number;
    byWorkStatus: CountRow[];
    byAffiliation: CountRow[];
  };
  availableSoon: number; // 紹介中・商談中で、稼働開始日が未設定または 3 か月以内
  skills: PortfolioSkillRow[]; // 保有人数上位（最大 40）
  processes: CountRow[];
  roles: CountRow[];
  industries: CountRow[];
  rateBands: { band: string; lowerYen: number; count: number }[];
  concentration: {
    topSkill: { skill: string; share: number } | null;
    topIndustry: { name: string; share: number } | null;
    topRateBand: { band: string; share: number } | null;
  };
  demand: {
    month: string;
    totalProjects: number;
    overall: { skill: string; count: number; holders: number }[]; // 公開案件の必須スキル上位（5 件以上）と自社の保有人数
    uncovered: { skill: string; count: number; holders: number }[]; // 需要上位のうち保有 1 名以下
  };
  marketRates: { skill: string; holders: number; ownBandMode: string | null; count: number; q1Yen: number; medianYen: number; q3Yen: number }[];
  funnel: PortfolioFunnel | null;
};

const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 100) : 0);

function tally(values: string[], label?: (v: string) => string): CountRow[] {
  const m = new Map<string, number>();
  for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()]
    .map(([name, count]) => ({ name: label ? label(name) : name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ja"));
}

function monthsSince(d: Date | string, now: Date): number {
  const date = typeof d === "string" ? new Date(d) : d;
  return (now.getFullYear() - date.getFullYear()) * 12 + (now.getMonth() - date.getMonth());
}

export function portfolioSummary(
  engineers: PortfolioEngineer[],
  projects: DemandProject[],
  nationwide: MarketRateRow[],
  funnel: PortfolioFunnel | null,
  n: Normalizer = normalizeSkillTerm,
  now: Date = new Date(),
  minSample = DEMAND_MIN_SAMPLE
): PortfolioSummary {
  const total = engineers.length;

  // スキル分布（用語の名寄せ。表示名は最も多い表記、同数なら名称順。人材の並び順に依存させない＝ハッシュを安定させる）
  const skillMap = new Map<string, { skill: string; spellings: Map<string, number>; holders: number; monthsSum: number; monthsKnown: number; stale: number }>();
  for (const e of engineers) {
    const seen = new Set<string>();
    for (const s of e.skills) {
      const key = n(s.name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const cur = skillMap.get(key) ?? { skill: "", spellings: new Map<string, number>(), holders: 0, monthsSum: 0, monthsKnown: 0, stale: 0 };
      const spelled = s.name.trim();
      cur.spellings.set(spelled, (cur.spellings.get(spelled) ?? 0) + 1);
      cur.holders++;
      if (s.months > 0) {
        cur.monthsSum += s.months;
        cur.monthsKnown++;
      }
      if (s.lastUsedAt && monthsSince(s.lastUsedAt, now) >= STALE_MONTHS) cur.stale++;
      skillMap.set(key, cur);
    }
  }
  for (const v of skillMap.values()) {
    // 同数のときはコードポイント順（大文字始まりの表記 "Java" を "java" より優先）
    v.skill = [...v.spellings.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0][0];
  }
  const skillsSorted = [...skillMap.entries()].sort((a, b) => b[1].holders - a[1].holders || a[1].skill.localeCompare(b[1].skill, "ja"));
  const skills: PortfolioSkillRow[] = skillsSorted.slice(0, PORTFOLIO_SKILL_TOP_N).map(([, v]) => ({
    skill: v.skill,
    holders: v.holders,
    avgMonths: v.monthsKnown > 0 ? Math.round(v.monthsSum / v.monthsKnown) : 0,
    staleHolders: v.stale,
    share: pct(v.holders, total),
  }));

  const industries = tally(engineers.flatMap((e) => e.industries));
  const rateBandRows = tally(engineers.map((e) => String(Math.floor(e.desiredRateYen / 100_000) * 100_000)))
    .map((r) => ({ band: rateBand(Number(r.name)), lowerYen: Number(r.name), count: r.count }))
    .sort((a, b) => a.lowerYen - b.lowerYen);
  const topRateBand = [...rateBandRows].sort((a, b) => b.count - a.count)[0];

  const availableSoon = engineers.filter((e) => {
    if (!["PROPOSING", "NEGOTIATING"].includes(e.workStatus)) return false;
    if (!e.availableFrom) return true;
    const d = typeof e.availableFrom === "string" ? new Date(e.availableFrom) : e.availableFrom;
    return monthsSince(d, now) >= -AVAILABLE_SOON_MONTHS;
  }).length;

  // 市場需要（公開案件の必須スキル出現頻度、5 件未満除外）と自社の保有人数
  const overall = [...countSkills(projects, n).entries()]
    .filter(([, v]) => v.count >= minSample)
    .sort((a, b) => b[1].count - a[1].count || a[1].skill.localeCompare(b[1].skill, "ja"))
    .slice(0, 15)
    .map(([key, v]) => ({ skill: v.skill, count: v.count, holders: skillMap.get(key)?.holders ?? 0 }));
  const uncovered = overall.filter((r) => r.holders <= 1);

  // 自社の主要保有スキル × 全国レンジ（案件上限の集計）。自社側は最頻の単価帯のみ
  const marketRates: PortfolioSummary["marketRates"] = [];
  for (const [key, v] of skillsSorted.slice(0, PORTFOLIO_RATE_SKILLS_TOP_N)) {
    const row = nationwide.find((r) => n(r.skill) === key);
    if (!row) continue;
    const holders = engineers.filter((e) => e.skills.some((s) => n(s.name) === key));
    const mode = tally(holders.map((e) => rateBand(e.desiredRateYen)))[0]?.name ?? null;
    marketRates.push({ skill: v.skill, holders: v.holders, ownBandMode: mode, count: row.count, q1Yen: row.q1Yen, medianYen: row.medianYen, q3Yen: row.q3Yen });
  }

  return {
    month: monthKey(now),
    headcount: {
      total,
      published: engineers.filter((e) => e.status === "PUBLISHED").length,
      unpublished: engineers.filter((e) => e.status !== "PUBLISHED").length,
      byWorkStatus: tally(engineers.map((e) => e.workStatus), (v) => ENGINEER_WORK_STATUS_LABELS[v] ?? v),
      byAffiliation: tally(engineers.map((e) => e.affiliationType), (v) => AFFILIATION_LABELS[v] ?? v),
    },
    availableSoon,
    skills,
    processes: tally(engineers.flatMap((e) => e.processes)),
    roles: tally(engineers.flatMap((e) => e.roles)),
    industries,
    rateBands: rateBandRows,
    concentration: {
      topSkill: skills[0] ? { skill: skills[0].skill, share: skills[0].share } : null,
      topIndustry: industries[0] ? { name: industries[0].name, share: pct(industries[0].count, total) } : null,
      topRateBand: topRateBand ? { band: topRateBand.band, share: pct(topRateBand.count, total) } : null,
    },
    demand: { month: monthKey(now), totalProjects: projects.length, overall, uncovered },
    marketRates,
    funnel,
  };
}
