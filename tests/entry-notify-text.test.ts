// 商談申込み受信通知に載せる相手対象の情報（Level 1 のみ）のテスト
import { describe, expect, it } from "vitest";
import { engineerNotifyText, projectNotifyText } from "@/server/entries/notify-text";

const engineer = {
  code: "E000123",
  ageBand: 30,
  affiliationType: "EMPLOYEE",
  residenceCity: "東京都新宿区",
  availableFrom: new Date("2026-09-01T00:00:00+09:00"),
  availabilityRate: 100,
  desiredRateYen: 650_000,
  maxOnsiteDaysPerWeek: 2,
  remotePreference: "R2",
  travelOk: false,
  summary: "金融系 Web システムの設計・開発を 8 年。",
  processes: ["基本設計", "開発"],
  roles: ["PL"],
  industries: ["金融"],
  skills: [
    { name: "Java", months: 96 },
    { name: "Spring", months: 60 },
    { name: "AWS", months: 8 },
  ],
};

const project = {
  code: "P000045",
  name: "保険会社向け 契約管理システム刷新",
  anonymousSummary: "大手保険会社の契約管理システムの刷新。",
  industry: "保険",
  headcount: 2,
  startDate: new Date("2026-10-01T00:00:00+09:00"),
  endDate: null,
  longTerm: true,
  locationCity: "東京都港区",
  onsiteDaysPerWeek: 3,
  remoteLevel: "R2",
  rateMinYen: 600_000,
  rateMaxYen: 750_000,
  contractType: "準委任",
  processes: ["詳細設計", "開発", "テスト"],
  skills: [
    { name: "Java", required: true, minMonths: 36 },
    { name: "Spring Boot", required: true, minMonths: null },
    { name: "Oracle", required: false, minMonths: null },
  ],
};

describe("engineerNotifyText（案件への提案: 提案人材の Level 1 情報）", () => {
  it("人材ID・年代・単価帯・技術（年数）・工程を含む", () => {
    const t = engineerNotifyText(engineer);
    expect(t).toContain("人材ID: E000123");
    expect(t).toContain("年代: 30〜34歳");
    expect(t).toContain("所属区分: 自社社員");
    expect(t).toContain("希望単価帯: 60〜70万円");
    expect(t).toContain("稼働可能日: 2026/9/1（稼働率 100%）");
    expect(t).toContain("Java（8年）");
    expect(t).toContain("AWS（8か月）");
    expect(t).toContain("出社条件: 週2〜3出社／最大出社 週2日");
    expect(t).toContain("工程: 基本設計、開発");
    expect(t).toContain("金融系 Web システム");
  });
  it("実額単価は含めない（10万円幅の帯のみ）", () => {
    const t = engineerNotifyText(engineer);
    expect(t).not.toContain("650");
    expect(t).not.toContain("65万");
  });
  it("技術は経験の長い順に最大12件、超過分は件数で示す", () => {
    const many = { ...engineer, skills: Array.from({ length: 15 }, (_, i) => ({ name: `S${i}`, months: 12 * (i + 1) })) };
    const t = engineerNotifyText(many);
    expect(t).toContain("S14（15年）");
    expect(t).not.toContain("S0（1年）");
    expect(t).toContain("ほか3件");
  });
  it("稼働日未設定は応相談、概要が空なら概要行を出さない", () => {
    const t = engineerNotifyText({ ...engineer, availableFrom: null, summary: " " });
    expect(t).toContain("稼働可能日: 応相談");
    expect(t).not.toContain("概要:");
  });
});

describe("projectNotifyText（人材への提案: 対象案件の情報）", () => {
  it("案件ID・案件名・開始日・勤務地・単価・必須/尚可スキルを含む", () => {
    const t = projectNotifyText(project);
    expect(t).toContain("案件ID: P000045");
    expect(t).toContain("案件名: 保険会社向け 契約管理システム刷新");
    expect(t).toContain("開始日: 2026/10/1（期間: 長期）");
    expect(t).toContain("勤務地: 東京都港区");
    expect(t).toContain("出社/在宅: 週2〜3出社（出社 週3日）");
    expect(t).toContain("単価: 60万円〜75万円");
    expect(t).toContain("必須スキル: Java（3年以上）、Spring Boot");
    expect(t).toContain("尚可スキル: Oracle");
    expect(t).toContain("募集人数: 2名");
    expect(t).toContain("大手保険会社の契約管理システム");
  });
  it("下限なしは上限のみ、終了日ありは終了日、どちらもなければ未定", () => {
    expect(projectNotifyText({ ...project, rateMinYen: null })).toContain("単価: 上限 75万円");
    expect(projectNotifyText({ ...project, longTerm: false, endDate: new Date("2027-03-31T00:00:00+09:00") })).toContain("期間: 〜2027/3/31");
    expect(projectNotifyText({ ...project, longTerm: false })).toContain("期間: 未定");
  });
});
