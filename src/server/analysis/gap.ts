// 第2段階（PRO版仕様書 §4.16 第2段階、2026-11-09 郭確定）の純粋ロジック。DB・LLM に依存しない。
// - スキル充足表: 案件の必須・歓迎スキルごとに、人材の保有・経験月数・最終使用から機械的に判定する（LLM は判定しない）
// - 市場需要: 公開案件の必須スキル出現頻度と人材の保有スキルの差分（出現 5 件未満は根拠にしない）
// - 単価の位置: 人材の単価帯（10万円幅）と市場レンジ（案件側の単価上限の Q1〜Q3）の位置関係
// - 市場に基づく分析は集計月（YYYY-MM）を入力に含め、月が変われば stale になる
import { normalizeSkillTerm, rateBand } from "@/lib/constants";
import type { MarketRateRow } from "@/server/services/analytics";

export type Normalizer = (name: string) => string;

export type SkillHolding = { name: string; months: number; lastUsedAt: Date | string | null };
export type EngineerForGap = {
  skills: SkillHolding[];
  processes: string[];
  roles: string[];
  industries: string[];
};
export type ProjectForGap = {
  requiredSkills: { name: string; minMonths: number | null }[];
  preferredSkills: { name: string }[];
};

// 最終使用が 24 か月以上前なら「要確認」（マッチングエンジンの警告と同じ基準）
export const STALE_MONTHS = 24;

export type FulfillmentStatus = "OK" | "SHORT" | "STALE" | "MISSING";
export type FulfillmentRow = {
  name: string; // 案件側の表記
  required: boolean;
  minMonths: number | null;
  held: boolean; // スキル欄または工程・役割・業種欄で保有
  heldAs: "skill" | "process_role_industry" | null;
  months: number | null; // 保有時の経験月数（0 は期間不明）
  lastUsedAt: string | null; // YYYY-MM
  status: FulfillmentStatus;
};

const ym = (d: Date | string | null | undefined): string | null => {
  if (!d) return null;
  const date = typeof d === "string" ? new Date(d) : d;
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 7);
};

function monthsSince(d: Date | string, now: Date): number {
  const date = typeof d === "string" ? new Date(d) : d;
  return (now.getFullYear() - date.getFullYear()) * 12 + (now.getMonth() - date.getMonth());
}

// 案件スキル1件の判定
export function judgeSkill(
  spec: { name: string; required: boolean; minMonths: number | null },
  engineer: EngineerForGap,
  n: Normalizer,
  now: Date
): FulfillmentRow {
  const key = n(spec.name);
  const skill = engineer.skills.find((s) => n(s.name) === key);
  const base = { name: spec.name, required: spec.required, minMonths: spec.minMonths };
  if (skill) {
    const short = spec.minMonths != null && skill.months > 0 && skill.months < spec.minMonths;
    const stale = skill.lastUsedAt != null && monthsSince(skill.lastUsedAt, now) >= STALE_MONTHS;
    return {
      ...base,
      held: true,
      heldAs: "skill",
      months: skill.months,
      lastUsedAt: ym(skill.lastUsedAt),
      status: short ? "SHORT" : stale ? "STALE" : "OK",
    };
  }
  const inOther = [...engineer.processes, ...engineer.roles, ...engineer.industries].some((v) => n(v) === key);
  if (inOther)
    return { ...base, held: true, heldAs: "process_role_industry", months: null, lastUsedAt: null, status: spec.minMonths ? "SHORT" : "OK" };
  return { ...base, held: false, heldAs: null, months: null, lastUsedAt: null, status: "MISSING" };
}

export type FulfillmentTable = {
  rows: FulfillmentRow[];
  requiredTotal: number;
  requiredOk: number; // OK または STALE（保有はしている）
  requiredMissing: number; // SHORT + MISSING
  preferredTotal: number;
  preferredHeld: number;
};

// 充足表（必須→歓迎の順。各グループ内は案件側の記載順）
export function fulfillmentTable(
  project: ProjectForGap,
  engineer: EngineerForGap,
  n: Normalizer = normalizeSkillTerm,
  now: Date = new Date()
): FulfillmentTable {
  const rows = [
    ...project.requiredSkills.map((s) => judgeSkill({ name: s.name, required: true, minMonths: s.minMonths ?? null }, engineer, n, now)),
    ...project.preferredSkills.map((s) => judgeSkill({ name: s.name, required: false, minMonths: null }, engineer, n, now)),
  ];
  const req = rows.filter((r) => r.required);
  const pref = rows.filter((r) => !r.required);
  return {
    rows,
    requiredTotal: req.length,
    requiredOk: req.filter((r) => r.status === "OK" || r.status === "STALE").length,
    requiredMissing: req.filter((r) => r.status === "SHORT" || r.status === "MISSING").length,
    preferredTotal: pref.length,
    preferredHeld: pref.filter((r) => r.held).length,
  };
}

// ---- 市場需要（公開案件の必須スキル出現頻度）----

export const DEMAND_MIN_SAMPLE = 5; // 出現 5 件未満の技術は根拠にしない（市場単価と同じ基準）
export const DEMAND_TOP_N = 15;

export type DemandProject = { requiredSkills: string[]; industry: string | null; processes: string[] };
export type DemandRow = { skill: string; count: number; held: boolean };
export type MarketDemand = {
  month: string; // 集計月 YYYY-MM
  totalProjects: number;
  domainProjects: number; // 人材の業種・工程と重なる案件数
  overall: DemandRow[]; // 全体の上位（出現 5 件以上）
  domain: DemandRow[]; // 主軸領域の上位（出現 5 件以上）
  missing: { skill: string; count: number; scope: "overall" | "domain" }[]; // 人材が持たない高需要技術
};

export const monthKey = (now: Date = new Date()): string => now.toISOString().slice(0, 7);

export function countSkills(projects: DemandProject[], n: Normalizer): Map<string, { skill: string; count: number }> {
  const m = new Map<string, { skill: string; count: number }>();
  for (const p of projects) {
    const seen = new Set<string>();
    for (const raw of p.requiredSkills) {
      const key = n(raw);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const cur = m.get(key) ?? { skill: raw.trim(), count: 0 };
      cur.count++;
      m.set(key, cur);
    }
  }
  return m;
}

export function marketDemand(
  projects: DemandProject[],
  engineer: EngineerForGap,
  n: Normalizer = normalizeSkillTerm,
  now: Date = new Date(),
  minSample = DEMAND_MIN_SAMPLE
): MarketDemand {
  const heldKeys = new Set([...engineer.skills.map((s) => n(s.name)), ...engineer.processes.map(n), ...engineer.roles.map(n), ...engineer.industries.map(n)]);
  const ind = new Set(engineer.industries.map(n));
  const proc = new Set(engineer.processes.map(n));
  const domainProjects = projects.filter(
    (p) => (p.industry && ind.has(n(p.industry))) || p.processes.some((x) => proc.has(n(x)))
  );
  const toRows = (m: Map<string, { skill: string; count: number }>): DemandRow[] =>
    [...m.entries()]
      .filter(([, v]) => v.count >= minSample)
      .sort((a, b) => b[1].count - a[1].count || a[1].skill.localeCompare(b[1].skill, "ja"))
      .slice(0, DEMAND_TOP_N)
      .map(([key, v]) => ({ skill: v.skill, count: v.count, held: heldKeys.has(key) }));
  const overall = toRows(countSkills(projects, n));
  const domain = toRows(countSkills(domainProjects, n));
  const missing: MarketDemand["missing"] = [];
  const seen = new Set<string>();
  for (const r of domain) if (!r.held && !seen.has(n(r.skill))) { seen.add(n(r.skill)); missing.push({ skill: r.skill, count: r.count, scope: "domain" }); }
  for (const r of overall) if (!r.held && !seen.has(n(r.skill))) { seen.add(n(r.skill)); missing.push({ skill: r.skill, count: r.count, scope: "overall" }); }
  return { month: monthKey(now), totalProjects: projects.length, domainProjects: domainProjects.length, overall, domain, missing };
}

// ---- 単価の位置（人材の単価帯 × 市場レンジ）----

export type RatePosition = "BELOW_Q1" | "IN_RANGE" | "ABOVE_Q3";
export type RateMarketRow = {
  skill: string;
  prefecture: string; // 都道府県名 または "全国"
  count: number;
  q1Yen: number;
  medianYen: number;
  q3Yen: number;
  position: RatePosition;
};
export type RateAssessment = {
  month: string;
  rateBand: string; // 例 70〜80万円（実額は渡さない）
  bandLowerYen: number;
  bandUpperYen: number;
  rows: RateMarketRow[];
  overall: RatePosition | "INSUFFICIENT_DATA"; // 行が無ければ INSUFFICIENT_DATA、あれば中央値の多数決
  // 全国レンジの中央値が高い技術のうち人材が未保有のもの（「単価に効く技術」の根拠。LLM はここにある技術名しか挙げない）
  highRateSkills: { skill: string; medianYen: number; count: number }[];
};

export const HIGH_RATE_SKILLS_TOP_N = 8;

export function bandBounds(rateYen: number): { lower: number; upper: number } {
  const lower = Math.floor(rateYen / 100_000) * 100_000;
  return { lower, upper: lower + 100_000 };
}

export function positionOf(band: { lower: number; upper: number }, row: { q1Yen: number; q3Yen: number }): RatePosition {
  if (band.upper <= row.q1Yen) return "BELOW_Q1";
  if (band.lower >= row.q3Yen) return "ABOVE_Q3";
  return "IN_RANGE";
}

// 主要スキル（経験月数上位）× 居住都道府県／全国 の市場レンジ行を選び、位置を付ける
export function rateAssessment(
  engineer: { desiredRateYen: number; residencePrefecture: string | null; skills: SkillHolding[] },
  market: { byPrefecture: MarketRateRow[]; nationwide: MarketRateRow[] },
  n: Normalizer = normalizeSkillTerm,
  now: Date = new Date(),
  topSkills = 3
): RateAssessment {
  const band = bandBounds(engineer.desiredRateYen);
  const keys = [...engineer.skills]
    .sort((a, b) => b.months - a.months || a.name.localeCompare(b.name, "ja"))
    .slice(0, topSkills)
    .map((s) => n(s.name));
  const rows: RateMarketRow[] = [];
  for (const key of keys) {
    const pref = engineer.residencePrefecture
      ? market.byPrefecture.find((r) => n(r.skill) === key && r.prefecture === engineer.residencePrefecture)
      : undefined;
    const nat = market.nationwide.find((r) => n(r.skill) === key);
    for (const [row, label] of [
      [pref, engineer.residencePrefecture ?? ""],
      [nat, "全国"],
    ] as const) {
      if (!row) continue;
      rows.push({ skill: row.skill, prefecture: label, count: row.count, q1Yen: row.q1Yen, medianYen: row.medianYen, q3Yen: row.q3Yen, position: positionOf(band, row) });
    }
  }
  let overall: RateAssessment["overall"] = "INSUFFICIENT_DATA";
  if (rows.length > 0) {
    const tally: Record<RatePosition, number> = { BELOW_Q1: 0, IN_RANGE: 0, ABOVE_Q3: 0 };
    for (const r of rows) tally[r.position]++;
    overall = (Object.keys(tally) as RatePosition[]).sort((a, b) => tally[b] - tally[a])[0];
  }
  const heldKeys = new Set(engineer.skills.map((s) => n(s.name)));
  const highRateSkills = [...market.nationwide]
    .filter((r) => !heldKeys.has(n(r.skill)))
    .sort((a, b) => b.medianYen - a.medianYen || b.count - a.count || a.skill.localeCompare(b.skill, "ja"))
    .slice(0, HIGH_RATE_SKILLS_TOP_N)
    .map((r) => ({ skill: r.skill, medianYen: r.medianYen, count: r.count }));
  return { month: monthKey(now), rateBand: rateBand(engineer.desiredRateYen), bandLowerYen: band.lower, bandUpperYen: band.upper, rows, overall, highRateSkills };
}
