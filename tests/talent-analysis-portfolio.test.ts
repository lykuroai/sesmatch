// LLM 人材分析 第3段階（PRO版仕様書 §4.16、2026-11-09 郭確定）の純粋ロジック:
// スキルシート改善提案の入力整形（取込原文の切り詰め）・概要案の氏名/自社名/連絡先検査、ポートフォリオ集計、モック出力のスキーマ適合
import { describe, expect, it } from "vitest";
import {
  AVAILABLE_SOON_MONTHS,
  PORTFOLIO_SKILL_TOP_N,
  SOURCE_TEXT_MAX_CHARS,
  checkSummaryDraft,
  portfolioSummary,
  sheetAdviceInput,
  type PortfolioEngineer,
} from "@/server/analysis/portfolio";
import { marketDemand } from "@/server/analysis/gap";
import { loadSkill } from "@/server/analysis/skills";
import { SKILL_OUTPUT } from "@/server/analysis/schemas";
import { findForbiddenKeys, hashInput } from "@/server/analysis/logic";
import { MockLlmGateway } from "@/server/pipeline/llm";

const now = new Date("2026-11-09T00:00:00Z");

const engineer = {
  affiliationType: "EMPLOYEE",
  residenceCity: "東京都新宿区",
  availableFrom: new Date("2026-12-01"),
  availabilityRate: 100,
  desiredRateYen: 750_000,
  remotePreference: "R2",
  maxOnsiteDaysPerWeek: 3,
  travelOk: false,
  summary: "Java を中心に金融系の開発経験",
  processes: ["基本設計", "開発"],
  roles: ["PL"],
  industries: ["金融"],
  skills: [
    { category: "LANGUAGE", name: "Java", months: 84, lastUsedAt: new Date("2026-10-01") },
    { category: "FRAMEWORK", name: "Spring Boot", months: 0, lastUsedAt: null },
    { category: "DATABASE", name: "Oracle", months: 60, lastUsedAt: new Date("2024-03-01") },
  ],
};
const projects = Array.from({ length: 6 }, () => ({ requiredSkills: ["Java", "AWS"], industry: "金融", processes: ["基本設計"] }));

describe("スキルシート改善提案: 入力整形", () => {
  it("取込原文を含め、長い原文は先頭 6,000 文字に切り詰めて truncated を立てる。原文なしは null", () => {
    const demand = marketDemand(projects, engineer, undefined, now);
    const long = "あ".repeat(SOURCE_TEXT_MAX_CHARS + 100);
    const i = sheetAdviceInput(engineer, demand, long);
    expect(i.sourceText?.length).toBe(SOURCE_TEXT_MAX_CHARS);
    expect(i.sourceTextTruncated).toBe(true);
    expect(i.engineer.rateBand).toBe("70〜80万円");
    expect(findForbiddenKeys(i)).toEqual([]);
    const none = sheetAdviceInput(engineer, demand, null);
    expect(none.sourceText).toBeNull();
    expect(none.sourceTextTruncated).toBe(false);
    // 原文の有無でハッシュが変わる（原文を更新すれば stale になる）
    expect(hashInput(i)).not.toBe(hashInput(none));
  });
});

describe("スキルシート改善提案: 概要案の検査", () => {
  const ctx = { engineerName: "山田 太郎", companyName: "株式会社テストシステム" };
  it("氏名（全体・空白除去・姓または名）、自社名（法人格を除いた名称）、連絡先を検出する", () => {
    expect(checkSummaryDraft("山田 太郎は Java の経験が豊富", ctx)).toEqual(["NAME"]);
    expect(checkSummaryDraft("山田太郎は Java の経験が豊富", ctx)).toEqual(["NAME"]);
    expect(checkSummaryDraft("太郎さんは金融系の開発に従事", ctx)).toEqual(["NAME"]);
    expect(checkSummaryDraft("株式会社テストシステムに在籍", ctx)).toEqual(["COMPANY_NAME"]);
    expect(checkSummaryDraft("テストシステムに在籍", ctx)).toEqual(["COMPANY_NAME"]);
    expect(checkSummaryDraft("連絡は taro@example.com まで", ctx)).toEqual(["CONTACT"]);
    expect(checkSummaryDraft("山田 太郎（テストシステム、090-1234-5678）", ctx)).toEqual(["NAME", "COMPANY_NAME", "CONTACT"]);
  });
  it("問題のない概要案は空配列。1文字の姓名部分は照合しない（誤検出防止）", () => {
    expect(checkSummaryDraft("Java を主軸に金融機関の基幹システム開発を 7 年経験。基本設計から担当。", ctx)).toEqual([]);
    expect(checkSummaryDraft("金融系の開発経験", { engineerName: "金 融", companyName: null })).toEqual([]);
  });
});

describe("自社ポートフォリオ集計", () => {
  const e = (over: Partial<PortfolioEngineer>): PortfolioEngineer => ({
    status: "PUBLISHED",
    workStatus: "PROPOSING",
    affiliationType: "EMPLOYEE",
    desiredRateYen: 700_000,
    availableFrom: null,
    skills: [],
    processes: [],
    roles: [],
    industries: [],
    ...over,
  });
  const own: PortfolioEngineer[] = [
    e({ skills: [{ name: "Java", months: 84, lastUsedAt: new Date("2026-10-01") }, { name: "Spring Boot", months: 48, lastUsedAt: null }], industries: ["金融"], processes: ["基本設計", "開発"], desiredRateYen: 720_000 }),
    e({ skills: [{ name: "java", months: 36, lastUsedAt: new Date("2023-01-01") }], industries: ["金融"], desiredRateYen: 650_000, workStatus: "WORKING" }),
    e({ skills: [{ name: "Python", months: 0, lastUsedAt: null }], industries: ["製造"], status: "DRAFT", affiliationType: "FREELANCER", availableFrom: new Date("2027-06-01") }),
    e({ skills: [{ name: "AWS", months: 24, lastUsedAt: null }], workStatus: "NEGOTIATING", availableFrom: new Date("2027-01-15"), desiredRateYen: 800_000 }),
  ];
  const market = Array.from({ length: 7 }, (_, i) => ({ requiredSkills: ["Java", "Kubernetes", i < 5 ? "AWS" : "Go"], industry: "金融", processes: ["開発"] }));
  const nationwide = [{ skill: "Java", prefecture: "全国・未指定", count: 7, excluded: 0, q1Yen: 650_000, medianYen: 750_000, q3Yen: 850_000 }];
  const funnel = { months: 6, submitted: 10, approved: 4, interviewed: 2, contracted: 1, sentSubmitted: 6, receivedSubmitted: 4 };

  it("人数・稼働状態・所属・単価帯・スキル分布（名寄せ・平均月数は期間既知のみ・最終使用2年超）・偏り・需要との差分・市場レンジ・ファネルを集計する", () => {
    const s = portfolioSummary(own, market, nationwide, funnel, undefined, now);
    expect(s.month).toBe("2026-11");
    expect(s.headcount).toMatchObject({ total: 4, published: 3, unpublished: 1 });
    expect([...s.headcount.byWorkStatus].sort((a, b) => a.name.localeCompare(b.name))).toEqual(
      [
        { name: "紹介中", count: 2 },
        { name: "商談中", count: 1 },
        { name: "稼働中", count: 1 },
      ].sort((a, b) => a.name.localeCompare(b.name))
    );
    expect(s.headcount.byAffiliation.find((x) => x.name === "個人事業主")?.count).toBe(1);
    // 紹介中2名（開始日なし／2027-06 は3か月超なので除外）＋商談中1名（2027-01 は3か月以内）= 2名
    expect(AVAILABLE_SOON_MONTHS).toBe(3);
    expect(s.availableSoon).toBe(2);
    const java = s.skills.find((x) => x.skill === "Java")!;
    expect(java).toMatchObject({ holders: 2, avgMonths: 60, staleHolders: 1, share: 50 });
    expect(s.skills.find((x) => x.skill === "Python")?.avgMonths).toBe(0);
    expect(s.skills.length).toBeLessThanOrEqual(PORTFOLIO_SKILL_TOP_N);
    expect(s.rateBands).toEqual([
      { band: "60〜70万円", lowerYen: 600_000, count: 1 },
      { band: "70〜80万円", lowerYen: 700_000, count: 2 },
      { band: "80〜90万円", lowerYen: 800_000, count: 1 },
    ]);
    expect(s.concentration.topSkill).toEqual({ skill: "Java", share: 50 });
    expect(s.concentration.topIndustry).toEqual({ name: "金融", share: 50 });
    expect(s.concentration.topRateBand).toEqual({ band: "70〜80万円", share: 50 });
    // 需要: Java 7・Kubernetes 7・AWS 5（Go 2 は5件未満で除外）。保有1名以下は Kubernetes(0)・AWS(1)
    expect(s.demand.overall.map((x) => [x.skill, x.count, x.holders])).toEqual([
      ["Java", 7, 2],
      ["Kubernetes", 7, 0],
      ["AWS", 5, 1],
    ]);
    expect(s.demand.uncovered.map((x) => x.skill)).toEqual(["Kubernetes", "AWS"]);
    // 市場レンジ: Java 保有者の最頻帯（70〜80 と 60〜70 が1名ずつ → 件数同数は名称順で 60〜70）。表記は "Java"/"java" のうち名称順
    expect(s.marketRates).toEqual([{ skill: "Java", holders: 2, ownBandMode: "60〜70万円", count: 7, q1Yen: 650_000, medianYen: 750_000, q3Yen: 850_000 }]);
    expect(s.funnel).toEqual(funnel);
  });

  it("入力に個人単位の情報・年代・氏名・実額を含まない（集計キーのみ）", () => {
    const s = portfolioSummary(own, market, nationwide, funnel, undefined, now);
    expect(findForbiddenKeys(s)).toEqual([]);
    const json = JSON.stringify(s);
    expect(json).not.toContain("desiredRateYen");
    expect(json).not.toContain("ageBand");
    expect(json).not.toContain("720000"); // 個人の希望単価の実額は帯（下限 700000）に丸める
  });

  it("人材 0 名でも例外にならず、空の集計を返す", () => {
    const s = portfolioSummary([], market, nationwide, null, undefined, now);
    expect(s.headcount.total).toBe(0);
    expect(s.skills).toEqual([]);
    expect(s.concentration).toEqual({ topSkill: null, topIndustry: null, topRateBand: null });
    expect(s.demand.uncovered.length).toBe(3);
    expect(s.funnel).toBeNull();
  });

  it("同じ構成なら順序が違ってもハッシュが一致し、人材の追加で変わる", () => {
    const a = hashInput(portfolioSummary(own, market, nationwide, funnel, undefined, now));
    const b = hashInput(portfolioSummary([...own].reverse(), market, nationwide, funnel, undefined, now));
    const c = hashInput(portfolioSummary([...own, e({ skills: [{ name: "Go", months: 12, lastUsedAt: null }] })], market, nationwide, funnel, undefined, now));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe("第3段階スキルと モック出力", () => {
  it("SKILL.md が読め、モック出力が両スキルの zod スキーマに適合する", async () => {
    const mock = new MockLlmGateway();
    const demand = marketDemand(projects, engineer, undefined, now);
    for (const name of ["sheet-advice", "portfolio"] as const) {
      const skill = loadSkill(name);
      expect(skill.version).toMatch(/^\d+\.\d+$/);
      const input =
        name === "sheet-advice"
          ? sheetAdviceInput(engineer, demand, "氏名: 山田 太郎\nJava 7年")
          : portfolioSummary(
              [{ status: "DRAFT", workStatus: "PROPOSING", affiliationType: "EMPLOYEE", desiredRateYen: 700_000, availableFrom: null, skills: [{ name: "Java", months: 84, lastUsedAt: null }], processes: [], roles: [], industries: [] }],
              projects,
              [],
              null,
              undefined,
              now
            );
      const out = await mock.runSkill({ name, version: skill.version, instructions: skill.instructions, jsonSchema: SKILL_OUTPUT[name].json, input });
      const parsed = SKILL_OUTPUT[name].zod.safeParse(out.raw);
      expect(parsed.success, JSON.stringify(parsed.success ? null : parsed.error.issues)).toBe(true);
    }
  });
  it("モックの概要案は氏名を転記しない（検査を通る）", async () => {
    const mock = new MockLlmGateway();
    const demand = marketDemand(projects, engineer, undefined, now);
    const skill = loadSkill("sheet-advice");
    const out = await mock.runSkill({ name: "sheet-advice", version: skill.version, instructions: skill.instructions, jsonSchema: SKILL_OUTPUT["sheet-advice"].json, input: sheetAdviceInput(engineer, demand, "氏名: 山田 太郎") });
    const draft = (out.raw as { summaryDraft: string }).summaryDraft;
    expect(checkSummaryDraft(draft, { engineerName: "山田 太郎", companyName: "株式会社テスト" })).toEqual([]);
  });
});
