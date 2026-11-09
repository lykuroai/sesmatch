// LLM 人材分析 第2段階（PRO版仕様書 §4.16、2026-11-09 郭確定）の統合テスト。専用DB sesmatch_test、LLM はモック。
// - スキルギャップ: PRO 限定。ハードフィルターで落ちる組合せでも実行できる。他社の非公開案件は 404
// - 市場需要: 出現5件未満の技術は根拠にしない。月が同じで入力が同じなら再利用
// - 適正単価: 自社人材のみ（他社は FORBIDDEN）。市場データが無ければ INSUFFICIENT_DATA、5件以上あれば位置を返す
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";

delete process.env.LLM_BASE_URL;
delete process.env.ANTHROPIC_API_KEY;

import { addConsent, createEngineer, publishEngineer } from "@/server/services/engineers";
import { createProject, publishProject } from "@/server/services/projects";
import { getMarketGap, getRateAdvice, getSkillGap, runMarketGap, runRateAdvice, runSkillGap } from "@/server/services/talent-analysis";
import { futureDate, iso, makeCompany, setPlan, truncateAll } from "./helpers";

beforeEach(async () => {
  await truncateAll();
});

const err = (r: object) => (r as { error?: { code: string } }).error?.code;

async function engineerOf(owner: Awaited<ReturnType<typeof makeCompany>>, publish = true) {
  const e = await createEngineer(owner, {
    name: "段階二 太郎",
    ageBand: 35,
    affiliationType: "EMPLOYEE",
    residenceCity: "東京都新宿区",
    desiredRateYen: 750_000,
    availableFrom: iso(futureDate(15)),
    remotePreference: "R0",
    processes: ["基本設計", "開発"],
    industries: ["金融"],
    skills: [
      { category: "LANGUAGE", name: "Java", months: 84 },
      { category: "FRAMEWORK", name: "Spring Boot", months: 48 },
      { category: "CLOUD", name: "AWS", months: 6 },
    ],
  });
  if (publish) {
    await addConsent(owner, e.id, { method: "メール", documentVersion: "v1", purposes: ["マッチング"] });
    await publishEngineer(owner, e.id);
  }
  return e;
}

async function projectOf(owner: Awaited<ReturnType<typeof makeCompany>>, opts: { required: { name: string; minMonths?: number }[]; preferred?: string[]; rateMaxYen?: number; locationCity?: string; publish?: boolean; industry?: string }) {
  const r = await createProject(owner, {
    name: "案件",
    anonymousSummary: "x",
    startDate: iso(futureDate(30)),
    contractType: "準委任",
    rateMaxYen: opts.rateMaxYen ?? 800_000,
    locationCity: opts.locationCity ?? "東京都千代田区",
    industry: opts.industry ?? "金融",
    processes: ["基本設計"],
    requiredSkills: opts.required,
    preferredSkills: (opts.preferred ?? []).map((name) => ({ name })),
  });
  if ("error" in r) throw new Error(String(r.error));
  if (opts.publish !== false) await publishProject(owner, r.project.id);
  return r.project;
}

describe("スキルギャップ（人材×案件、PRO）", () => {
  it("基本版は PLAN_REQUIRED。PRO はハードフィルターで落ちる組合せでも充足表と助言を返し、2回目は再利用", async () => {
    const supply = await makeCompany("人材社");
    const demand = await makeCompany("案件社");
    const e = await engineerOf(supply);
    // Kubernetes 未保有＋AWS 12ヶ月要件 → 必須不足でハードフィルター落ち
    const p = await projectOf(demand, { required: [{ name: "Java", minMonths: 36 }, { name: "Kubernetes" }, { name: "AWS", minMonths: 12 }], preferred: ["Docker"] });

    expect(err(await runSkillGap(supply, e.id, p.id))).toBe("PLAN_REQUIRED");
    const pro = await setPlan(supply, "PRO");
    const first = await runSkillGap(pro, e.id, p.id);
    if ("error" in first) throw new Error(JSON.stringify(first.error));
    const f = first.fulfillment as { rows: { name: string; status: string }[]; requiredTotal: number; requiredOk: number; requiredMissing: number };
    expect(f).toMatchObject({ requiredTotal: 3, requiredOk: 1, requiredMissing: 2 });
    expect(f.rows.find((r) => r.name === "Kubernetes")?.status).toBe("MISSING");
    expect(f.rows.find((r) => r.name === "AWS")?.status).toBe("SHORT");
    expect(first.analysis?.kind).toBe("SKILL_GAP");
    const result = first.analysis!.result as { gaps: { skill: string }[] };
    expect(result.gaps.map((g) => g.skill).sort()).toEqual(["AWS", "Docker", "Kubernetes"]);

    const second = await runSkillGap(pro, e.id, p.id);
    if ("error" in second) throw new Error("unexpected");
    expect(second.analysis?.reused).toBe(true);
    expect(await prisma.engineerAnalysis.count({ where: { kind: "SKILL_GAP" } })).toBe(1);
    // 保存行に氏名・実額を含まない
    expect(JSON.stringify(await prisma.engineerAnalysis.findMany())).not.toMatch(/段階二|750000/);
  });

  it("他社の非公開案件・存在しない人材は NOT_FOUND。GET は生成しない", async () => {
    const supply = await setPlan(await makeCompany("人材社"), "PRO");
    const demand = await makeCompany("案件社");
    const e = await engineerOf(supply);
    const draft = await projectOf(demand, { required: [{ name: "Java" }], publish: false });
    expect(err(await getSkillGap(supply, e.id, draft.id))).toBe("NOT_FOUND");
    const pub = await projectOf(demand, { required: [{ name: "Java" }] });
    const g = await getSkillGap(supply, e.id, pub.id);
    if ("error" in g) throw new Error("unexpected");
    expect(g.analysis).toBeNull();
    expect(g.fulfillment).toBeTruthy();
    expect(await prisma.engineerAnalysis.count()).toBe(0);
  });
});

describe("市場需要とのギャップ（PRO）", () => {
  it("出現5件未満の技術は根拠にせず、5件以上の未保有技術を推奨に挙げる。同じ月・同じ入力は再利用", async () => {
    const owner = await setPlan(await makeCompany("自社"), "PRO");
    const other = await makeCompany("他社");
    const e = await engineerOf(owner, false); // 自社人材は非公開でも分析できる
    for (let i = 0; i < 5; i++) await projectOf(other, { required: [{ name: "Kubernetes" }, { name: "Java" }] });
    for (let i = 0; i < 4; i++) await projectOf(other, { required: [{ name: "Rust" }] });

    const r = await runMarketGap(owner, e.id);
    if ("error" in r) throw new Error(JSON.stringify(r.error));
    const d = r.demand as { overall: { skill: string; count: number; held: boolean }[]; missing: { skill: string }[]; totalProjects: number };
    expect(d.totalProjects).toBe(9);
    expect(d.overall.map((x) => x.skill).sort()).toEqual(["Java", "Kubernetes"]);
    expect(d.missing.map((x) => x.skill)).toEqual(["Kubernetes"]);
    const result = r.analysis!.result as { recommendations: { skill: string }[]; strengthsInDemand: string[] };
    expect(result.recommendations[0].skill).toBe("Kubernetes");
    expect(result.strengthsInDemand).toContain("Java");

    const again = await getMarketGap(owner, e.id);
    if ("error" in again) throw new Error("unexpected");
    expect(again.stale).toBe(false);
    expect(again.analysis?.id).toBe(r.analysis?.id);

    // 案件が増えて需要が変われば stale
    await projectOf(other, { required: [{ name: "Rust" }] }); // Rust が5件に
    const changed = await getMarketGap(owner, e.id);
    if ("error" in changed) throw new Error("unexpected");
    expect(changed.stale).toBe(true);
  });

  it("基本版は PLAN_REQUIRED", async () => {
    const free = await makeCompany("基本版");
    const e = await engineerOf(free, false);
    expect(err(await runMarketGap(free, e.id))).toBe("PLAN_REQUIRED");
  });
});

describe("適正単価の助言（PRO・自社人材のみ）", () => {
  it("他社人材は FORBIDDEN。市場データが無ければ INSUFFICIENT_DATA、5件以上あれば位置を返す", async () => {
    const owner = await setPlan(await makeCompany("自社"), "PRO");
    const viewer = await setPlan(await makeCompany("他社PRO"), "PRO");
    const e = await engineerOf(owner);
    expect(err(await runRateAdvice(viewer, e.id))).toBe("FORBIDDEN");
    expect(err(await getRateAdvice(viewer, e.id))).toBe("FORBIDDEN");

    const none = await runRateAdvice(owner, e.id);
    if ("error" in none) throw new Error(JSON.stringify(none.error));
    expect((none.assessment as { overall: string }).overall).toBe("INSUFFICIENT_DATA");
    expect((none.analysis!.result as { assessment: string }).assessment).toBe("INSUFFICIENT_DATA");

    // Java 必須・東京都・上限 80〜90万円の公開案件を6件 → 帯 70〜80万円は Q1 以下 → BELOW_Q1
    const other = await makeCompany("案件社");
    for (const rate of [800_000, 820_000, 850_000, 860_000, 880_000, 900_000]) await projectOf(other, { required: [{ name: "Java" }], rateMaxYen: rate, locationCity: "東京都港区" });
    const status = await getRateAdvice(owner, e.id);
    if ("error" in status) throw new Error("unexpected");
    expect(status.stale).toBe(true); // 市場データが変わった
    const r = await runRateAdvice(owner, e.id);
    if ("error" in r) throw new Error(JSON.stringify(r.error));
    const a = r.assessment as { overall: string; rateBand: string; rows: { skill: string; prefecture: string; count: number; position: string }[] };
    expect(a.rateBand).toBe("70〜80万円");
    expect(a.rows.map((x) => `${x.skill}/${x.prefecture}/${x.position}`)).toEqual(["Java/東京都/BELOW_Q1", "Java/全国/BELOW_Q1"]);
    expect(a.rows[0].count).toBe(6);
    expect(a.overall).toBe("BELOW_Q1");
    expect((r.analysis!.result as { assessment: string }).assessment).toBe("BELOW");
    expect(JSON.stringify(r)).not.toContain("750000"); // 実額は入力にも結果にも出さない
    expect(await prisma.engineerAnalysis.count({ where: { kind: "RATE_ADVICE" } })).toBe(2);
  });
});
