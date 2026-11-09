// LLM 人材分析（PRO版仕様書 §4.16、2026-11-09 郭指示）の統合テスト。専用DB sesmatch_test に対して実行する。
// LLM はモック（LLM_BASE_URL / ANTHROPIC_API_KEY 未設定）。
// - プロフィール分析は PRO 限定（基本版は PLAN_REQUIRED）、マッチ理由の言語化は基本版でも可
// - 要求時のみ生成・同一入力は再利用（LLM を呼ばず、保存行も増えない）。入力が変わると stale → 再分析で新しい行
// - 他社人材は公開中のみ対象。Level 1 の結果は閲覧できる企業間で共有される
// - 結果・保存行に氏名・実額単価・国籍を含めない
// - 非公開化で他社生成分のみ削除、論理削除で全削除
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";

// LLM はモックに固定（.env の LLM_BASE_URL / ANTHROPIC_API_KEY を無効化）
delete process.env.LLM_BASE_URL;
delete process.env.ANTHROPIC_API_KEY;
import {
  addConsent,
  createEngineer,
  deleteEngineer,
  publishEngineer,
  unpublishEngineer,
  updateEngineer,
} from "@/server/services/engineers";
import { createProject, publishProject } from "@/server/services/projects";
import {
  getMatchExplain,
  getProfileAnalysis,
  runMatchExplain,
  runProfileAnalysis,
} from "@/server/services/talent-analysis";
import { futureDate, iso, makeCompany, setPlan, truncateAll } from "./helpers";

beforeEach(async () => {
  await truncateAll();
});

const engineerInput = {
  name: "分析 花子",
  ageBand: 30,
  affiliationType: "EMPLOYEE" as const,
  nationality: "ベトナム",
  nearestStation: "品川駅",
  desiredRateYen: 720_000,
  availableFrom: iso(futureDate(20)),
  remotePreference: "R2" as const,
  processes: ["基本設計", "開発"],
  industries: ["金融"],
  skills: [
    { category: "LANGUAGE", name: "Java", months: 72 },
    { category: "FRAMEWORK", name: "Spring Boot", months: 36 },
    { category: "CLOUD", name: "AWS", months: 6 },
  ],
};

async function publishedEngineer(owner: Awaited<ReturnType<typeof makeCompany>>) {
  const e = await createEngineer(owner, engineerInput);
  await addConsent(owner, e.id, { method: "メール", documentVersion: "v1", purposes: ["マッチング"] });
  await publishEngineer(owner, e.id);
  return e;
}

async function publishedProject(owner: Awaited<ReturnType<typeof makeCompany>>) {
  const r = await createProject(owner, {
    name: "金融基幹刷新",
    anonymousSummary: "大手金融機関の基幹システム刷新",
    startDate: iso(futureDate(40)),
    contractType: "準委任",
    rateMaxYen: 800_000,
    onsiteDaysPerWeek: 2,
    remoteLevel: "R2",
    requiredSkills: [{ name: "Java", minMonths: 36 }],
    preferredSkills: [{ name: "AWS" }],
  });
  if ("error" in r) throw new Error(String(r.error));
  await publishProject(owner, r.project.id);
  return r.project;
}

const err = (r: object) => (r as { error?: { code: string } }).error?.code;

describe("プロフィール分析（PRO）", () => {
  it("基本版は PLAN_REQUIRED。PRO は生成でき、同一入力の2回目は保存結果を再利用して行を増やさない", async () => {
    const free = await makeCompany("基本版社");
    const e = await createEngineer(free, engineerInput);
    expect(err(await runProfileAnalysis(free, e.id))).toBe("PLAN_REQUIRED");
    expect(err(await getProfileAnalysis(free, e.id))).toBe("PLAN_REQUIRED");

    const pro = await setPlan(free, "PRO");
    const before = await getProfileAnalysis(pro, e.id);
    if ("error" in before) throw new Error("unexpected");
    expect(before.analysis).toBeNull(); // GET は生成しない
    expect(await prisma.engineerAnalysis.count()).toBe(0);

    const first = await runProfileAnalysis(pro, e.id);
    if ("error" in first) throw new Error(JSON.stringify(first.error));
    expect(first.analysis?.reused).toBe(false);
    expect(first.analysis?.kind).toBe("PROFILE");
    expect(first.stale).toBe(false);
    const result = first.analysis!.result as { strengths: string[]; appealText: string };
    expect(result.strengths[0]).toContain("Java");

    const second = await runProfileAnalysis(pro, e.id);
    if ("error" in second) throw new Error("unexpected");
    expect(second.analysis?.reused).toBe(true);
    expect(second.analysis?.id).toBe(first.analysis?.id);
    expect(await prisma.engineerAnalysis.count()).toBe(1);

    // 生成は監査ログに記録され、LLM 呼び出しは1回分だけ（モックは LlmRequest を書かないため生成イベントで数える）
    const generated = await prisma.auditEvent.count({ where: { action: "EngineerAnalysisGenerated" } });
    expect(generated).toBe(1);
  });

  it("保存結果・保存行に氏名・実額単価・国籍・最寄駅が含まれない", async () => {
    const pro = await setPlan(await makeCompany("PRO社"), "PRO");
    const e = await createEngineer(pro, engineerInput);
    const r = await runProfileAnalysis(pro, e.id);
    if ("error" in r) throw new Error("unexpected");
    const row = await prisma.engineerAnalysis.findFirstOrThrow();
    const text = JSON.stringify(row) + JSON.stringify(r.analysis);
    expect(text).not.toContain("花子");
    expect(text).not.toContain("720000");
    expect(text).not.toContain("ベトナム");
    expect(text).not.toContain("品川");
    const audits = await prisma.auditEvent.findMany({ where: { action: "EngineerAnalysisGenerated" } });
    expect(JSON.stringify(audits)).not.toContain("花子");
  });

  it("人材の更新（スキル追加）で stale になり、再分析で新しい行ができる。氏名だけの変更では stale にならない", async () => {
    const pro = await setPlan(await makeCompany("PRO社"), "PRO");
    const e = await createEngineer(pro, engineerInput);
    await runProfileAnalysis(pro, e.id);

    const { name: _n, ...rest } = engineerInput;
    void _n;
    await updateEngineer(pro, e.id, { ...rest, name: "改名 花子" });
    const afterRename = await getProfileAnalysis(pro, e.id);
    if ("error" in afterRename) throw new Error("unexpected");
    expect(afterRename.stale).toBe(false);

    await updateEngineer(pro, e.id, { ...rest, skills: [...rest.skills, { category: "DATABASE", name: "Oracle", months: 24 }] });
    const afterSkill = await getProfileAnalysis(pro, e.id);
    if ("error" in afterSkill) throw new Error("unexpected");
    expect(afterSkill.stale).toBe(true);
    expect(afterSkill.analysis).not.toBeNull(); // 古い結果は参照できる

    const rerun = await runProfileAnalysis(pro, e.id);
    if ("error" in rerun) throw new Error("unexpected");
    expect(rerun.analysis?.reused).toBe(false);
    expect(await prisma.engineerAnalysis.count()).toBe(2);
  });

  it("他社人材は公開中のみ対象。Level 1 の結果は閲覧できる企業間で共有される", async () => {
    const owner = await makeCompany("掲載社");
    const viewer = await setPlan(await makeCompany("閲覧社"), "PRO");
    const draft = await createEngineer(owner, engineerInput);
    expect(err(await runProfileAnalysis(viewer, draft.id))).toBe("NOT_FOUND"); // 非公開の他社人材

    const e = await publishedEngineer(owner);
    const byViewer = await runProfileAnalysis(viewer, e.id);
    if ("error" in byViewer) throw new Error(JSON.stringify(byViewer.error));
    expect(byViewer.analysis?.reused).toBe(false);

    // 掲載企業（PRO）が開くと、同じ入力なので閲覧社の生成結果を再利用する
    const ownerPro = await setPlan(owner, "PRO");
    const byOwner = await runProfileAnalysis(ownerPro, e.id);
    if ("error" in byOwner) throw new Error("unexpected");
    expect(byOwner.analysis?.reused).toBe(true);
    expect(byOwner.analysis?.id).toBe(byViewer.analysis?.id);
    expect(await prisma.engineerAnalysis.count()).toBe(1);
  });

  it("非公開化で他社が生成した結果だけ消え、論理削除で全て消える", async () => {
    const owner = await setPlan(await makeCompany("掲載社"), "PRO");
    const viewer = await setPlan(await makeCompany("閲覧社"), "PRO");
    const e = await publishedEngineer(owner);
    await runProfileAnalysis(owner, e.id);
    // 閲覧社の行を別入力として作るため、直接 1 行追加（同一入力だと再利用されて増えない）
    await prisma.engineerAnalysis.create({
      data: { tenantCompanyId: viewer.companyId, engineerId: e.id, kind: "PROFILE", inputHash: "x", skillVersion: "0.1", result: {}, model: "mock" },
    });
    expect(await prisma.engineerAnalysis.count()).toBe(2);

    await unpublishEngineer(owner, e.id);
    const rows = await prisma.engineerAnalysis.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].tenantCompanyId).toBe(owner.companyId);

    await deleteEngineer(owner, e.id);
    expect(await prisma.engineerAnalysis.count()).toBe(0);
  });
});

describe("マッチ理由の言語化（基本版にも開放）", () => {
  it("基本版でも生成でき、エンジンの点数を返す。同じ組合せの2回目は再利用", async () => {
    const supply = await makeCompany("人材社");
    const demand = await makeCompany("案件社");
    const e = await publishedEngineer(supply);
    const p = await publishedProject(demand);

    const before = await getMatchExplain(supply, e.id, p.id);
    if ("error" in before) throw new Error("unexpected");
    expect(before.analysis).toBeNull();
    expect((before.match as { passed: boolean }).passed).toBe(true);

    const first = await runMatchExplain(supply, e.id, p.id);
    if ("error" in first) throw new Error(JSON.stringify(first.error));
    expect(first.analysis?.kind).toBe("MATCH_EXPLAIN");
    expect(first.analysis?.reused).toBe(false);
    const result = first.analysis!.result as { summary: string; matchedPoints: string[] };
    expect(result.summary).toContain(String((first.match as { score: number }).score));

    // 案件側（需要企業）が同じ組合せを開いても再利用される（Level 1 の結果を共有）
    const byDemand = await runMatchExplain(demand, e.id, p.id);
    if ("error" in byDemand) throw new Error("unexpected");
    expect(byDemand.analysis?.reused).toBe(true);
    expect(await prisma.engineerAnalysis.count()).toBe(1);
    const row = await prisma.engineerAnalysis.findFirstOrThrow();
    expect(row.projectId).toBe(p.id);
  });

  it("閲覧できない組合せ（他社の非公開案件）は NOT_FOUND", async () => {
    const supply = await makeCompany("人材社");
    const demand = await makeCompany("案件社");
    const e = await publishedEngineer(supply);
    const draft = await createProject(demand, {
      name: "非公開案件",
      anonymousSummary: "x",
      startDate: iso(futureDate(10)),
      contractType: "準委任",
      rateMaxYen: 700_000,
      requiredSkills: [{ name: "Java" }],
    });
    if ("error" in draft) throw new Error("unexpected");
    expect(err(await runMatchExplain(supply, e.id, draft.project.id))).toBe("NOT_FOUND");
    expect(err(await getMatchExplain(supply, "no-such", draft.project.id))).toBe("NOT_FOUND");
  });
});
