// LLM 人材分析 第3段階（PRO版仕様書 §4.16、2026-11-09 郭確定）の統合テスト。専用DB sesmatch_test、LLM はモック。
// - スキルシート改善提案: PRO 限定・自社人材のみ（他社は FORBIDDEN）。取込原文を入力に含める。概要案に氏名が含まれれば保存しない
// - 自社ポートフォリオ分析: PRO 限定・企業単位（company_analyses）。人材 0 名は生成しない。同じ構成なら再利用、人材追加で stale
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";

delete process.env.LLM_BASE_URL;
delete process.env.ANTHROPIC_API_KEY;

import { addConsent, createEngineer, publishEngineer } from "@/server/services/engineers";
import { getPortfolio, getSheetAdvice, runPortfolio, runSheetAdvice } from "@/server/services/talent-analysis";
import { llmGateway } from "@/server/pipeline/llm";
import { futureDate, iso, makeCompany, setPlan, truncateAll } from "./helpers";

beforeEach(async () => {
  await truncateAll();
  vi.restoreAllMocks();
});

const err = (r: object) => (r as { error?: { code: string; message?: string } }).error;

async function engineerOf(owner: Awaited<ReturnType<typeof makeCompany>>, over: Partial<Parameters<typeof createEngineer>[1]> = {}, publish = true) {
  const e = await createEngineer(owner, {
    name: "段階三 花子",
    ageBand: 30,
    affiliationType: "EMPLOYEE",
    residenceCity: "東京都新宿区",
    desiredRateYen: 700_000,
    availableFrom: iso(futureDate(15)),
    remotePreference: "R0",
    processes: ["開発"],
    industries: ["金融"],
    skills: [
      { category: "LANGUAGE", name: "Java", months: 60 },
      { category: "FRAMEWORK", name: "Spring Boot", months: 0 },
    ],
    ...over,
  });
  if (publish) {
    await addConsent(owner, e.id, { method: "メール", documentVersion: "v1", purposes: ["マッチング"] });
    await publishEngineer(owner, e.id);
  }
  return e;
}

describe("スキルシート改善提案（自社人材のみ、PRO）", () => {
  it("基本版は PLAN_REQUIRED、他社人材は FORBIDDEN。自社人材は取込原文を含めて生成し、2回目は再利用、原文の更新で stale", async () => {
    const supply = await makeCompany("人材社");
    const other = await makeCompany("他社");
    const e = await engineerOf(supply);
    await prisma.engineer.update({ where: { id: e.id }, data: { maskedSourceText: "氏名: 段階三 花子\nJava 5年、Spring Boot 2年、AWS 1年" } });

    expect(err(await runSheetAdvice(supply, e.id))?.code).toBe("PLAN_REQUIRED");
    const otherPro = await setPlan(other, "PRO");
    expect(err(await runSheetAdvice(otherPro, e.id))?.code).toBe("FORBIDDEN");

    const pro = await setPlan(supply, "PRO");
    const before = await getSheetAdvice(pro, e.id);
    if ("error" in before) throw new Error(JSON.stringify(before.error));
    expect(before.analysis).toBeNull();
    expect(before.hasSourceText).toBe(true);

    const spy = vi.spyOn(llmGateway, "runSkill");
    const first = await runSheetAdvice(pro, e.id);
    if ("error" in first) throw new Error(JSON.stringify(first.error));
    expect(first.analysis?.kind).toBe("SHEET_ADVICE");
    expect(first.analysis?.reused).toBe(false);
    // LLM に渡した入力に取込原文が含まれる（郭決定）
    const input = spy.mock.calls[0][0].input as { sourceText: string | null; engineer: { rateBand: string } };
    expect(input.sourceText).toContain("AWS 1年");
    expect(input.engineer.rateBand).toBe("70〜80万円");
    // 結果に氏名が含まれない
    expect(JSON.stringify(first.analysis?.result)).not.toContain("花子");

    const second = await runSheetAdvice(pro, e.id);
    if ("error" in second) throw new Error(JSON.stringify(second.error));
    expect(second.analysis?.reused).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await prisma.engineerAnalysis.count({ where: { engineerId: e.id, kind: "SHEET_ADVICE" } })).toBe(1);

    await prisma.engineer.update({ where: { id: e.id }, data: { maskedSourceText: "氏名: 段階三 花子\nJava 6年、Kubernetes 1年" } });
    const after = await getSheetAdvice(pro, e.id);
    if ("error" in after) throw new Error(JSON.stringify(after.error));
    expect(after.stale).toBe(true);
  });

  it("概要案に氏名・自社名・連絡先が含まれていれば LLM_ERROR として保存しない", async () => {
    const supply = await setPlan(await makeCompany("人材社"), "PRO");
    const e = await engineerOf(supply);
    vi.spyOn(llmGateway, "runSkill").mockResolvedValue({
      raw: { summaryDraft: "段階三 花子は Java の経験が豊富です", skillNotes: [], missingItems: [], keywordsToAdd: [], caveats: [] },
      model: "mock",
      inputTokens: null,
      outputTokens: null,
    });
    const r = await runSheetAdvice(supply, e.id);
    expect(err(r)?.code).toBe("LLM_ERROR");
    expect(err(r)?.message).toContain("氏名");
    expect(await prisma.engineerAnalysis.count({ where: { engineerId: e.id } })).toBe(0);
  });

  it("取込原文が無い人材でも生成できる（hasSourceText=false）", async () => {
    const supply = await setPlan(await makeCompany("人材社"), "PRO");
    const e = await engineerOf(supply, {}, false);
    const r = await runSheetAdvice(supply, e.id);
    if ("error" in r) throw new Error(JSON.stringify(r.error));
    expect(r.hasSourceText).toBe(false);
    expect(r.analysis?.kind).toBe("SHEET_ADVICE");
  });
});

describe("自社ポートフォリオ分析（企業単位、PRO）", () => {
  it("基本版は PLAN_REQUIRED。人材 0 名は生成しない。生成後は同じ構成で再利用、人材追加で stale。他社の結果を参照しない", async () => {
    const a = await makeCompany("A社");
    expect(err(await runPortfolio(a))?.code).toBe("PLAN_REQUIRED");
    const aPro = await setPlan(a, "PRO");

    const empty = await getPortfolio(aPro);
    if ("error" in empty) throw new Error(JSON.stringify(empty.error));
    expect(empty.summary.headcount.total).toBe(0);
    expect(empty.analysis).toBeNull();
    expect(err(await runPortfolio(aPro))?.code).toBe("VALIDATION_ERROR");

    await engineerOf(aPro);
    await engineerOf(aPro, { name: "二人目 次郎", skills: [{ category: "CLOUD", name: "AWS", months: 24 }] }, false);
    const spy = vi.spyOn(llmGateway, "runSkill");
    const first = await runPortfolio(aPro);
    if ("error" in first) throw new Error(JSON.stringify(first.error));
    expect(first.analysis?.kind).toBe("PORTFOLIO");
    expect(first.summary.headcount).toMatchObject({ total: 2, published: 1, unpublished: 1 });
    expect(first.summary.skills.map((s) => s.skill).sort()).toEqual(["AWS", "Java", "Spring Boot"]);
    expect(first.summary.funnel?.months).toBe(6);
    // 入力に氏名・実額が含まれない
    const input = JSON.stringify(spy.mock.calls[0][0].input);
    expect(input).not.toContain("花子");
    expect(input).not.toContain("次郎");
    expect(input).not.toContain("desiredRateYen"); // 実額は帯（件数）のみ

    const second = await runPortfolio(aPro);
    if ("error" in second) throw new Error(JSON.stringify(second.error));
    expect(second.analysis?.reused).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await prisma.companyAnalysis.count({ where: { tenantCompanyId: aPro.companyId } })).toBe(1);

    await engineerOf(aPro, { name: "三人目 三郎", skills: [{ category: "LANGUAGE", name: "Go", months: 12 }] }, false);
    const after = await getPortfolio(aPro);
    if ("error" in after) throw new Error(JSON.stringify(after.error));
    expect(after.stale).toBe(true);
    expect(after.analysis?.id).toBe(first.analysis?.id);

    // 他社（PRO）は自社の集計のみ。A 社の保存結果は見えない
    const bPro = await setPlan(await makeCompany("B社"), "PRO");
    const b = await getPortfolio(bPro);
    if ("error" in b) throw new Error(JSON.stringify(b.error));
    expect(b.analysis).toBeNull();
    expect(b.summary.headcount.total).toBe(0);
  });
});
