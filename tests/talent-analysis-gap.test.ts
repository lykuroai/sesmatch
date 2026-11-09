// LLM 人材分析 第2段階（PRO版仕様書 §4.16、2026-11-09 郭確定）の純粋ロジック:
// スキル充足表の判定・市場需要の集計（5件未満除外、主軸領域）・単価の位置・モック出力のスキーマ適合
import { describe, expect, it } from "vitest";
import {
  DEMAND_MIN_SAMPLE,
  bandBounds,
  fulfillmentTable,
  marketDemand,
  monthKey,
  positionOf,
  rateAssessment,
} from "@/server/analysis/gap";
import { loadSkill } from "@/server/analysis/skills";
import { SKILL_OUTPUT } from "@/server/analysis/schemas";
import { findForbiddenKeys, profileInput } from "@/server/analysis/logic";
import { MockLlmGateway } from "@/server/pipeline/llm";

const now = new Date("2026-11-09T00:00:00Z");
const engineer = {
  skills: [
    { name: "Java", months: 84, lastUsedAt: new Date("2026-10-01") },
    { name: "Spring Boot", months: 48, lastUsedAt: new Date("2026-10-01") },
    { name: "Oracle", months: 60, lastUsedAt: new Date("2024-03-01") }, // 2年以上前
    { name: "AWS", months: 6, lastUsedAt: null },
    { name: "Docker", months: 0, lastUsedAt: null }, // 期間不明
  ],
  processes: ["基本設計", "開発"],
  roles: ["PL"],
  industries: ["金融"],
};

describe("スキル充足表（機械判定）", () => {
  it("充足・経験不足・最終使用が古い・未保有・工程欄での保有を判定する", () => {
    const t = fulfillmentTable(
      {
        requiredSkills: [
          { name: "Java", minMonths: 36 }, // OK
          { name: "AWS", minMonths: 12 }, // SHORT（6ヶ月）
          { name: "Oracle", minMonths: null }, // STALE
          { name: "Kubernetes", minMonths: null }, // MISSING
          { name: "基本設計", minMonths: null }, // 工程欄で保有 → OK
          { name: "Docker", minMonths: 12 }, // 期間不明（0）は不足と断定しない → OK
        ],
        preferredSkills: [{ name: "Python" }, { name: "Spring Boot" }],
      },
      engineer,
      undefined,
      now
    );
    const by = Object.fromEntries(t.rows.map((r) => [r.name, r]));
    expect(by["Java"].status).toBe("OK");
    expect(by["AWS"].status).toBe("SHORT");
    expect(by["Oracle"].status).toBe("STALE");
    expect(by["Oracle"].lastUsedAt).toBe("2024-03");
    expect(by["Kubernetes"].status).toBe("MISSING");
    expect(by["基本設計"]).toMatchObject({ status: "OK", heldAs: "process_role_industry", months: null });
    expect(by["Docker"].status).toBe("OK");
    expect(by["Python"]).toMatchObject({ required: false, status: "MISSING" });
    expect(by["Spring Boot"]).toMatchObject({ required: false, status: "OK" });
    expect(t).toMatchObject({ requiredTotal: 6, requiredOk: 4, requiredMissing: 2, preferredTotal: 2, preferredHeld: 1 });
  });

  it("表記ゆれは正規化関数で名寄せする", () => {
    const t = fulfillmentTable({ requiredSkills: [{ name: "JAVA", minMonths: null }], preferredSkills: [] }, engineer, (s) => s.toLowerCase(), now);
    expect(t.rows[0].status).toBe("OK");
  });
});

describe("市場需要（公開案件の必須スキル出現頻度）", () => {
  const proj = (skills: string[], industry: string | null = null, processes: string[] = []) => ({ requiredSkills: skills, industry, processes });
  it("出現5件未満の技術を除外し、主軸領域（業種・工程が重なる案件）と全体を分けて集計する", () => {
    const projects = [
      ...Array.from({ length: 6 }, () => proj(["Kubernetes", "Java"], "金融")), // 主軸領域 6件
      ...Array.from({ length: 5 }, () => proj(["Python"], "製造")), // 全体のみ 5件
      ...Array.from({ length: 4 }, () => proj(["Rust"], "金融")), // 4件 → 除外
    ];
    const d = marketDemand(projects, engineer, undefined, now);
    expect(d.month).toBe("2026-11");
    expect(d.totalProjects).toBe(15);
    expect(d.domainProjects).toBe(10); // 金融 10件
    expect(d.overall.map((r) => r.skill)).toEqual(["Java", "Kubernetes", "Python"]);
    expect(d.overall.find((r) => r.skill === "Java")?.held).toBe(true);
    expect(d.domain.map((r) => r.skill)).toEqual(["Java", "Kubernetes"]);
    expect(d.overall.some((r) => r.skill === "Rust")).toBe(false);
    expect(d.missing).toEqual([
      { skill: "Kubernetes", count: 6, scope: "domain" },
      { skill: "Python", count: 5, scope: "overall" },
    ]);
    expect(DEMAND_MIN_SAMPLE).toBe(5);
  });

  it("1案件内の重複スキルは1回と数え、保有判定は工程・役割・業種欄も見る", () => {
    const projects = Array.from({ length: 5 }, () => proj(["基本設計", "基本設計", "PL"], null, ["開発"]));
    const d = marketDemand(projects, engineer, undefined, now);
    expect(d.overall).toEqual([
      { skill: "PL", count: 5, held: true },
      { skill: "基本設計", count: 5, held: true },
    ]);
    expect(d.domainProjects).toBe(5); // 工程「開発」が重なる
    expect(d.missing).toEqual([]);
  });
});

describe("単価の位置（人材の単価帯 × 市場レンジ）", () => {
  const row = (skill: string, prefecture: string, q1: number, med: number, q3: number, count = 10) => ({ skill, prefecture, count, excluded: 0, q1Yen: q1, medianYen: med, q3Yen: q3 });
  it("帯の上端が Q1 以下なら下位、下端が Q3 以上なら上位、重なれば範囲内", () => {
    const band = bandBounds(750_000);
    expect(band).toEqual({ lower: 700_000, upper: 800_000 });
    expect(positionOf(band, { q1Yen: 800_000, q3Yen: 950_000 })).toBe("BELOW_Q1");
    expect(positionOf(band, { q1Yen: 550_000, q3Yen: 700_000 })).toBe("ABOVE_Q3");
    expect(positionOf(band, { q1Yen: 650_000, q3Yen: 850_000 })).toBe("IN_RANGE");
  });

  it("主要スキル（経験月数上位3件）× 居住都道府県／全国の行を選び、多数決で総合位置を出す。実額は含めない", () => {
    const a = rateAssessment(
      { desiredRateYen: 750_000, residencePrefecture: "東京都", skills: engineer.skills },
      {
        byPrefecture: [row("Java", "東京都", 700_000, 800_000, 900_000), row("Oracle", "東京都", 600_000, 650_000, 700_000), row("AWS", "東京都", 900_000, 1_000_000, 1_100_000)],
        nationwide: [row("Java", "全国・未指定", 650_000, 760_000, 850_000), row("Spring Boot", "全国・未指定", 850_000, 900_000, 950_000)],
      },
      undefined,
      now
    );
    // 上位3件 = Java(84), Oracle(60), Spring Boot(48)。AWS(6) は対象外
    expect(a.rows.map((r) => `${r.skill}/${r.prefecture}/${r.position}`)).toEqual([
      "Java/東京都/IN_RANGE",
      "Java/全国/IN_RANGE",
      "Oracle/東京都/ABOVE_Q3",
      "Spring Boot/全国/BELOW_Q1",
    ]);
    expect(a.overall).toBe("IN_RANGE");
    expect(a.rateBand).toBe("70〜80万円");
    // 単価に効く技術: 全国レンジの中央値が高い未保有技術のみ（Java/Spring Boot は保有なので除外）
    expect(a.highRateSkills).toEqual([]);
    expect(JSON.stringify(a)).not.toContain("750000");
    expect(a.month).toBe("2026-11");
  });

  it("highRateSkills は全国レンジの中央値降順で未保有技術のみ、最大8件", () => {
    const nationwide = [row("Kubernetes", "全国・未指定", 800_000, 950_000, 1_000_000), row("Java", "全国・未指定", 650_000, 760_000, 850_000), row("Go", "全国・未指定", 800_000, 900_000, 950_000, 6)];
    const a = rateAssessment({ desiredRateYen: 750_000, residencePrefecture: null, skills: engineer.skills }, { byPrefecture: [], nationwide }, undefined, now);
    expect(a.highRateSkills).toEqual([
      { skill: "Kubernetes", medianYen: 950_000, count: 10 },
      { skill: "Go", medianYen: 900_000, count: 6 },
    ]);
  });

  it("該当する市場データが無ければ INSUFFICIENT_DATA", () => {
    const a = rateAssessment({ desiredRateYen: 600_000, residencePrefecture: null, skills: engineer.skills }, { byPrefecture: [], nationwide: [] }, undefined, now);
    expect(a.rows).toEqual([]);
    expect(a.overall).toBe("INSUFFICIENT_DATA");
  });

  it("monthKey は YYYY-MM", () => {
    expect(monthKey(new Date("2026-02-28T15:00:00Z"))).toBe("2026-02");
  });
});

describe("第2段階スキル: 定義の読み込みとモック出力", () => {
  const mock = new MockLlmGateway();
  const e = profileInput({
    affiliationType: "EMPLOYEE", residenceCity: "東京都中野区", availableFrom: null, availabilityRate: 100, desiredRateYen: 750_000,
    remotePreference: "R2", maxOnsiteDaysPerWeek: 3, travelOk: false, summary: "", processes: engineer.processes, roles: engineer.roles, industries: engineer.industries,
    skills: engineer.skills.map((s) => ({ ...s, category: "LANGUAGE" })),
  });
  const run = (name: "skill-gap" | "market-gap" | "rate-advice", input: unknown) => {
    const skill = loadSkill(name);
    expect(skill.instructions).toContain("禁止事項");
    expect(skill.instructions).toContain("国籍");
    return mock.runSkill({ name: skill.name, version: skill.version, instructions: skill.instructions, jsonSchema: SKILL_OUTPUT[name].json, input });
  };
  it("skill-gap", async () => {
    const fulfillment = fulfillmentTable({ requiredSkills: [{ name: "Kubernetes", minMonths: null }, { name: "AWS", minMonths: 12 }], preferredSkills: [] }, engineer, undefined, now);
    const input = { fulfillment, project: {}, engineer: e };
    expect(findForbiddenKeys(input)).toEqual([]);
    const r = await run("skill-gap", input);
    const parsed = SKILL_OUTPUT["skill-gap"].zod.parse(r.raw);
    expect(parsed.gaps.map((g) => g.skill)).toEqual(["Kubernetes", "AWS"]);
    expect(parsed.gaps[0].priority).toBe("high");
    expect(parsed.gaps[1].priority).toBe("medium");
  });
  it("market-gap", async () => {
    const demand = marketDemand(Array.from({ length: 5 }, () => ({ requiredSkills: ["Go"], industry: "金融", processes: [] })), engineer, undefined, now);
    const r = await run("market-gap", { demand, engineer: e });
    const parsed = SKILL_OUTPUT["market-gap"].zod.parse(r.raw);
    expect(parsed.recommendations[0]).toMatchObject({ skill: "Go", priority: "high" });
  });
  it("rate-advice（データ不足）", async () => {
    const assessment = rateAssessment({ desiredRateYen: 750_000, residencePrefecture: null, skills: engineer.skills }, { byPrefecture: [], nationwide: [] }, undefined, now);
    const r = await run("rate-advice", { assessment, engineer: e });
    const parsed = SKILL_OUTPUT["rate-advice"].zod.parse(r.raw);
    expect(parsed.assessment).toBe("INSUFFICIENT_DATA");
  });
});
