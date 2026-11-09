// LLM 人材分析（PRO版仕様書 §4.16）の純粋ロジック: 入力整形（Level 1 のみ）・ハッシュ・鮮度判定・スキル読込・モック出力
import { describe, expect, it } from "vitest";
import {
  FORBIDDEN_INPUT_KEYS,
  analysisFreshness,
  findForbiddenKeys,
  hashInput,
  matchExplainInput,
  profileInput,
  stableStringify,
  type EngineerForAnalysis,
  type ProjectForAnalysis,
} from "@/server/analysis/logic";
import { loadSkill, parseSkillMarkdown } from "@/server/analysis/skills";
import { SKILL_OUTPUT } from "@/server/analysis/schemas";
import { MockLlmGateway } from "@/server/pipeline/llm";

// 実データに近い人材（PII・差別要因を含む）。整形後にこれらが消えることを確認する
const engineerRow = {
  id: "e1",
  tenantCompanyId: "c1",
  name: "山田 太郎",
  ageBand: 35,
  nationality: "韓国",
  nearestStation: "新宿駅",
  desiredRateYen: 750_000,
  affiliationType: "EMPLOYEE",
  residenceCity: "東京都中野区",
  availableFrom: new Date("2026-12-15T00:00:00Z"),
  availabilityRate: 100,
  remotePreference: "R2",
  maxOnsiteDaysPerWeek: 3,
  travelOk: false,
  summary: "金融系の Java 開発を中心に上流工程も担当",
  processes: ["開発", "基本設計", "詳細設計"],
  roles: ["PL"],
  industries: ["金融"],
  skills: [
    { category: "LANGUAGE", name: "Java", months: 84, lastUsedAt: new Date("2026-10-01T00:00:00Z") },
    { category: "FRAMEWORK", name: "Spring Boot", months: 48, lastUsedAt: null },
    { category: "CLOUD", name: "AWS", months: 6, lastUsedAt: null },
  ],
} satisfies EngineerForAnalysis & Record<string, unknown>;

const projectRow: ProjectForAnalysis & Record<string, unknown> = {
  name: "金融機関向け基幹システム刷新",
  anonymousSummary: "大手金融機関の勘定系刷新",
  industry: "金融",
  startDate: new Date("2027-01-01T00:00:00Z"),
  longTerm: true,
  locationCity: "東京都千代田区",
  onsiteDaysPerWeek: 3,
  remoteLevel: "R2",
  rateMaxYen: 800_000,
  contractType: "準委任",
  allowSubtier: false,
  noForeignNational: true, // 入力に含めない
  acceptedTypes: ["EMPLOYEE", "AFFILIATED"],
  processes: ["基本設計", "開発"],
  requiredSkills: [{ name: "Java", minMonths: 36 }],
  preferredSkills: [{ name: "AWS" }],
};

const matchResult = {
  passed: true,
  score: 82,
  breakdown: { 必須スキル: 30, 単価: 15 },
  matchedConditions: ["必須スキルを全て充足", "希望単価が案件上限内"],
  missingConditions: ["歓迎スキル AWS の経験が短い"],
  warnings: [],
};

describe("人材分析: 入力整形（Level 1 のみ）", () => {
  it("氏名・年代・国籍・最寄駅・実額単価を含めず、単価は帯に変換する", () => {
    const input = profileInput(engineerRow);
    const json = JSON.stringify(input);
    expect(findForbiddenKeys(input)).toEqual([]);
    for (const k of FORBIDDEN_INPUT_KEYS) expect(Object.keys(input)).not.toContain(k);
    expect(json).not.toContain("山田");
    expect(json).not.toContain("韓国");
    expect(json).not.toContain("新宿");
    expect(json).not.toContain("750000");
    expect(input.rateBand).toBe("70〜80万円");
    expect(input.affiliationType).toBe("自社社員");
    expect(input.remotePreference).toBe("週2〜3出社");
  });

  it("稼働開始日・最終使用日は年月までに丸め、スキルは経験月数の降順に並べる", () => {
    const input = profileInput(engineerRow);
    expect(input.availableFrom).toBe("2026-12");
    expect(input.skills.map((s) => s.name)).toEqual(["Java", "Spring Boot", "AWS"]);
    expect(input.skills[0].lastUsedAt).toBe("2026-10");
    expect(input.skills[0].category).toBe("言語");
  });

  it("マッチ説明の入力は案件の外国籍条件を含めず、エンジン結果をそのまま渡す", () => {
    const input = matchExplainInput(projectRow, engineerRow, matchResult);
    expect(findForbiddenKeys(input)).toEqual([]);
    expect(JSON.stringify(input)).not.toContain("noForeignNational");
    expect(input.project.startMonth).toBe("2027-01");
    expect(input.project.requiredSkills).toEqual([{ name: "Java", minMonths: 36 }]);
    expect(input.project.preferredSkills).toEqual(["AWS"]);
    expect(input.project.acceptedTypes).toEqual(["自社所属", "自社社員"]);
    expect(input.match.score).toBe(82);
  });

  it("findForbiddenKeys は入れ子の禁止キーも検出する", () => {
    expect(findForbiddenKeys({ a: { b: [{ nationality: "x" }] }, ageBand: 30 })).toEqual(expect.arrayContaining(["nationality", "ageBand"]));
  });
});

describe("人材分析: 入力ハッシュと鮮度判定", () => {
  it("キー順・配列内の順序差（スキル・工程）に依存せず同じハッシュになる", () => {
    const a = profileInput(engineerRow);
    const b = profileInput({
      ...engineerRow,
      processes: ["詳細設計", "開発", "基本設計"],
      skills: [...engineerRow.skills].reverse(),
    });
    expect(hashInput(a)).toBe(hashInput(b));
    expect(stableStringify({ y: 1, x: [2, { b: 1, a: 2 }] })).toBe('{"x":[2,{"a":2,"b":1}],"y":1}');
  });

  it("スキルの追加や稼働条件の変更でハッシュが変わる", () => {
    const base = hashInput(profileInput(engineerRow));
    expect(hashInput(profileInput({ ...engineerRow, availabilityRate: 80 }))).not.toBe(base);
    expect(
      hashInput(profileInput({ ...engineerRow, skills: [...engineerRow.skills, { category: "DATABASE", name: "Oracle", months: 24, lastUsedAt: null }] }))
    ).not.toBe(base);
    // 氏名だけの変更（入力に含まれない）ではハッシュは変わらない → 再計算しない
    const renamed = { ...engineerRow, name: "別の 名前" };
    expect(hashInput(profileInput(renamed))).toBe(base);
  });

  it("保存結果の鮮度: 入力変更は stale、スキル改訂は skillOutdated、どちらも一致すれば reusable", () => {
    expect(analysisFreshness(null, "h", "1.0")).toEqual({ stale: false, skillOutdated: false, reusable: false });
    expect(analysisFreshness({ inputHash: "h", skillVersion: "1.0" }, "h", "1.0")).toEqual({ stale: false, skillOutdated: false, reusable: true });
    expect(analysisFreshness({ inputHash: "old", skillVersion: "1.0" }, "h", "1.0").stale).toBe(true);
    expect(analysisFreshness({ inputHash: "h", skillVersion: "0.9" }, "h", "1.0")).toMatchObject({ skillOutdated: true, reusable: false });
  });
});

describe("人材分析: スキル定義（SKILL.md）", () => {
  it("frontmatter の version と本文を分離する", () => {
    const { meta, body } = parseSkillMarkdown("---\nname: x\nversion: 2.1\n---\n# 本文\n指示");
    expect(meta).toEqual({ name: "x", version: "2.1" });
    expect(body).toBe("# 本文\n指示");
  });

  it("同梱の2スキルが読み込め、禁止事項（性別・年齢・国籍）と出力形式を含む", () => {
    for (const name of ["engineer-profile", "match-explain"] as const) {
      const s = loadSkill(name);
      expect(s.version).toMatch(/^\d+\.\d+$/);
      expect(s.instructions).toContain("国籍");
      expect(s.instructions).toContain("性別");
      expect(s.instructions).toContain("出力形式");
      expect(s.instructions.startsWith("---")).toBe(false);
    }
  });
});

describe("人材分析: モック LLM の出力がスキーマに適合する", () => {
  const mock = new MockLlmGateway();
  it("engineer-profile", async () => {
    const skill = loadSkill("engineer-profile");
    const r = await mock.runSkill({ name: skill.name, version: skill.version, instructions: skill.instructions, jsonSchema: {}, input: profileInput(engineerRow) });
    const parsed = SKILL_OUTPUT["engineer-profile"].zod.parse(r.raw);
    expect(parsed.strengths.length).toBeGreaterThan(0);
    expect(parsed.strengths[0]).toContain("Java");
    expect(parsed.concerns.join()).toContain("AWS"); // 1年未満の技術を懸念に挙げる
    expect(r.model).toBe("mock");
  });
  it("match-explain", async () => {
    const skill = loadSkill("match-explain");
    const r = await mock.runSkill({
      name: skill.name,
      version: skill.version,
      instructions: skill.instructions,
      jsonSchema: {},
      input: matchExplainInput(projectRow, engineerRow, matchResult),
    });
    const parsed = SKILL_OUTPUT["match-explain"].zod.parse(r.raw);
    expect(parsed.summary).toContain("82");
    expect(parsed.matchedPoints).toEqual(matchResult.matchedConditions);
    expect(parsed.gaps[0]).toContain("AWS");
  });
  it("未知のスキル名は拒否する", async () => {
    await expect(mock.runSkill({ name: "unknown", version: "1", instructions: "", jsonSchema: {}, input: {} })).rejects.toThrow();
  });
});
