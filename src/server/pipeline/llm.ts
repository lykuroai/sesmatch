// LLMゲートウェイ（§25）
// LLM には匿名化済みテキストのみを渡す。実装差し替え可能なインターフェースとし、
// MVP では辞書・正規表現ベースのモック実装を提供する。
// 本番実装では Claude API 等（ゼロデータ保持・学習オプトアウト契約 §25.4）に置き換える。

import { z } from "zod";

export const engineerDraftSchema = z.object({
  kind: z.literal("ENGINEER_SHEET"),
  // 氏名（2026-08-19: LLM送信禁止の全面撤廃により抽出対象。確認画面で人手確定。
  // 過去の抽出結果には存在しないため default で後方互換）
  name: z.string().nullable().default(null),
  // 所属区分（§12）: 文書から判断できない場合は null（確定時は自社所属が既定）
  affiliationType: z.enum(["EMPLOYEE", "AFFILIATED", "FREELANCER", "SUBTIER1"]).nullable(),
  ageBand: z.number().int().min(20).max(70).nullable(),
  // 国籍（国名。例: 韓国）。記載がなければ null＝日本国籍とみなす。国名不明の「外国籍」記載は "外国籍"
  // （過去の抽出結果には存在しないため default で後方互換）
  nationality: z.string().nullable().default(null),
  residenceCity: z.string().nullable(),
  availableFrom: z.string().nullable(), // ISO date
  desiredRateYen: z.number().int().nullable(),
  maxOnsiteDaysPerWeek: z.number().int().min(0).max(5).nullable(),
  skills: z.array(
    z.object({
      // PROCESS/INDUSTRY は LLM の抽出対象ではないが、確認画面での人手入力を受け付ける
      category: z.enum([
        "LANGUAGE",
        "FRAMEWORK",
        "DATABASE",
        "CLOUD",
        "OS",
        "TOOL",
        "CERTIFICATION",
        "PROCESS",
        "INDUSTRY",
      ]),
      name: z.string(),
      // 明記があればその値。明記がなければ経歴欄（プロジェクト期間×使用技術）から合算推定し
      // monthsEstimated=true とする。経歴からも判断できない場合のみ null
      months: z.number().int().min(0).nullable(),
      monthsEstimated: z.boolean().optional().default(false), // true=経歴からの推定値（人手確認で修正対象）
    })
  ),
  processes: z.array(z.string()),
  // 役割・業種経験（過去の抽出結果には存在しないため default で後方互換）
  roles: z.array(z.string()).default([]), // PM/PMO/PL/テックリード等
  industries: z.array(z.string()).default([]), // 金融/製造/EC等
  summary: z.string(),
});

export const projectDraftSchema = z.object({
  kind: z.literal("PROJECT_DESCRIPTION"),
  name: z.string().nullable(),
  startDate: z.string().nullable(),
  rateMaxYen: z.number().int().nullable(),
  onsiteDaysPerWeek: z.number().int().min(0).max(5).nullable(),
  // 勤務地（都道府県から記載。例: 東京都中野区）。.default(null) は既存の抽出結果との互換のため
  locationCity: z.string().nullable().default(null),
  // 外国籍不可の受入条件（true=不可 / false=可と明記 / null=記載なし）。
  // .default(null) は既存の抽出結果（この項目が無い保存済みJSON）を確定できるようにするため
  noForeignNational: z.boolean().nullable().default(null),
  requiredSkills: z.array(z.string()),
  preferredSkills: z.array(z.string()),
  summary: z.string(),
});

export type EngineerDraft = z.infer<typeof engineerDraftSchema>;
export type ProjectDraft = z.infer<typeof projectDraftSchema>;
export type ExtractionDraft = EngineerDraft | ProjectDraft;

// 用語辞書の候補提案（Phase 2 名寄せ）: 新語の正規形候補。判定には使わず辞書登録の材料のみ
export const termProposalSchema = z.object({
  proposals: z.array(z.object({ term: z.string(), canonical: z.string() })),
});

// 人材書類の複数件分割（PRO版仕様書 §4.2）: 文書に含まれる人数と、2人目以降の記載が始まる行（原文のまま）
export const engineerSplitSchema = z.object({
  count: z.number().int().min(0),
  boundaries: z.array(z.string()).default([]),
});
export type EngineerSplit = z.infer<typeof engineerSplitSchema>;

// スカウト文の AI 下書き（PRO版仕様書 §4.6）に渡す Level 1 情報。氏名・実額単価・企業名は渡さない
export type ScoutDraftInput = {
  project: {
    name: string;
    summary: string;
    requiredSkills: string[];
    preferredSkills: string[];
    rateMaxYen: number;
    locationCity: string | null;
    remoteLabel: string;
    startDate: string;
  };
  engineers: { code: string; ageBand: string; rateBand: string; skills: string[]; processes: string[] }[];
};
export const scoutDraftSchema = z.object({ body: z.string().min(1).max(2000) });

// 分析スキルの実行（PRO版仕様書 §4.16）。instructions（SKILL.md 本文）を固定部のシステムプロンプトに置き、
// input（Level 1 情報の JSON）を渡して構造化 JSON を得る。検証（zod）は呼び出し側で行う。
// 使用モデルとトークン数は保存結果に残すため返す（監査ログにも従来どおり記録する）
export type SkillRun = {
  name: string; // スキル名（監査の purpose に使う）
  version: string;
  instructions: string;
  jsonSchema: Record<string, unknown>; // Claude の構造化出力用
  input: unknown;
  maxTokens?: number;
};
export type SkillRunResult = {
  raw: unknown;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
};

export interface LlmGateway {
  classify(maskedText: string): Promise<"ENGINEER_SHEET" | "PROJECT_DESCRIPTION" | "UNKNOWN">;
  extract(maskedText: string, kind: "ENGINEER_SHEET" | "PROJECT_DESCRIPTION"): Promise<ExtractionDraft>;
  // 新語（terms）の正規形候補を提案する。既存の正規形（canonicals）に同義があればそれへ寄せる
  proposeCanonicalTerms(terms: string[], canonicals: string[]): Promise<{ term: string; canonical: string }[]>;
  // スキルシート等に含まれる人材の人数と、各人の記載が始まる行（原文のまま）を判定する（PRO 一括取込）。
  // 分割そのものは split.ts の splitEngineerSegments がローカルで行う
  splitEngineerSheets(text: string): Promise<EngineerSplit>;
  // 一斉スカウトの本文下書き。送信前に人手確認が必須（LLM だけで送信しない）
  draftScoutMessage(input: ScoutDraftInput): Promise<string>;
  // 分析スキルの実行（人材分析 §4.16）。結果は呼び出し側で zod 検証する
  runSkill(run: SkillRun): Promise<SkillRunResult>;
}

// ---- モック実装 ----

const SKILL_DICT: { name: string; category: EngineerDraft["skills"][number]["category"]; aliases?: string[] }[] = [
  { name: "Java", category: "LANGUAGE" },
  { name: "TypeScript", category: "LANGUAGE", aliases: ["TS"] },
  { name: "JavaScript", category: "LANGUAGE", aliases: ["JS"] },
  { name: "Python", category: "LANGUAGE" },
  { name: "Go", category: "LANGUAGE", aliases: ["Golang"] },
  { name: "C#", category: "LANGUAGE" },
  { name: "PHP", category: "LANGUAGE" },
  { name: "Ruby", category: "LANGUAGE" },
  { name: "React", category: "FRAMEWORK" },
  { name: "Next.js", category: "FRAMEWORK" },
  { name: "Vue.js", category: "FRAMEWORK", aliases: ["Vue"] },
  { name: "Spring Boot", category: "FRAMEWORK", aliases: ["Spring"] },
  { name: "Rails", category: "FRAMEWORK", aliases: ["Ruby on Rails"] },
  { name: "Laravel", category: "FRAMEWORK" },
  { name: ".NET", category: "FRAMEWORK" },
  { name: "PostgreSQL", category: "DATABASE", aliases: ["Postgres"] },
  { name: "MySQL", category: "DATABASE" },
  { name: "Oracle", category: "DATABASE" },
  { name: "SQL Server", category: "DATABASE" },
  { name: "AWS", category: "CLOUD" },
  { name: "Azure", category: "CLOUD" },
  { name: "GCP", category: "CLOUD" },
  { name: "Linux", category: "OS" },
  { name: "Docker", category: "TOOL" },
  { name: "Kubernetes", category: "TOOL", aliases: ["k8s"] },
];

const PROCESSES = ["要件定義", "基本設計", "詳細設計", "開発", "テスト", "運用", "保守"];

function findSkills(text: string) {
  const found: {
    name: string;
    category: EngineerDraft["skills"][number]["category"];
    months: number;
    monthsEstimated: boolean;
  }[] = [];
  for (const s of SKILL_DICT) {
    const names = [s.name, ...(s.aliases ?? [])];
    const hit = names.find((n) => text.toLowerCase().includes(n.toLowerCase()));
    if (!hit) continue;
    // 「Java 5年」「Java（36ヶ月）」等から経験期間を推定
    const near = new RegExp(
      `${hit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^\\n]{0,20}?(?:(\\d+)\\s*年|(\\d+)\\s*ヶ?月)`,
      "i"
    );
    const m = text.match(near);
    const months = m ? (m[1] ? parseInt(m[1]) * 12 : parseInt(m[2])) : 12;
    found.push({ name: s.name, category: s.category, months, monthsEstimated: !m });
  }
  return found;
}

export class MockLlmGateway implements LlmGateway {
  // モック: 入力の構造から定型の分析結果を組み立てる（LLM なしでテスト・開発するため）
  async runSkill(run: SkillRun): Promise<SkillRunResult> {
    const done = (raw: unknown) => ({ raw, model: "mock", inputTokens: null, outputTokens: null });
    if (run.name === "engineer-profile") {
      const e = run.input as {
        skills: { name: string; months: number; lastUsedAt: string | null }[];
        processes: string[];
        roles: string[];
        industries: string[];
        availabilityRate: number;
        remotePreference: string;
      };
      const top = e.skills.slice(0, 3);
      const strengths = top.length
        ? top.map((s) => `${s.name}（経験${s.months > 0 ? `${Math.floor(s.months / 12)}年${s.months % 12}ヶ月` : "期間不明"}）を主軸にできる`)
        : ["登録されたスキル情報が少ないため、経歴の詳細確認を推奨"];
      const concerns = [
        ...e.skills.filter((s) => s.months > 0 && s.months < 12).slice(0, 2).map((s) => `${s.name} は経験が1年未満のため、担当範囲の確認を推奨`),
        ...(e.availabilityRate < 100 ? [`稼働率が${e.availabilityRate}%のため、フル稼働を求める案件では条件確認が必要`] : []),
      ];
      const suitable = [
        `${top[0]?.name ?? "主要技術"}を用いた${e.processes.includes("要件定義") || e.processes.includes("基本設計") ? "上流〜開発" : "開発〜テスト"}工程の案件`,
        ...(e.industries.length ? [`${e.industries[0]}領域の業務システム案件`] : []),
        ...(e.roles.length ? [`${e.roles[0]}として参画する案件`] : []),
      ].slice(0, 5);
      return done({
        strengths,
        concerns,
        suitableProjects: suitable,
        appealText: `本人材は${top.map((s) => s.name).join("・") || "複数の技術"}を中心に${e.processes.join("・") || "開発"}工程の経験があります。${e.remotePreference}での稼働を希望しており、ご提案の際は経験技術と案件要件の接点をご確認ください。`,
        confidence: e.skills.length >= 5 ? "medium" : "low",
      });
    }
    if (run.name === "match-explain") {
      const m = (run.input as { match: { score: number; matchedConditions: string[]; missingConditions: string[]; warnings: string[] } }).match;
      const level = m.score >= 80 ? "高い" : m.score >= 60 ? "中程度" : "限定的";
      return done({
        summary: `総合適合度は${m.score}点で${level}水準です。${m.missingConditions[0] ? `主な不足は「${m.missingConditions[0]}」です。` : "ハードフィルター上の不足条件はありません。"}`,
        matchedPoints: m.matchedConditions.slice(0, 6),
        gaps: m.missingConditions.slice(0, 6).map((c) => `${c}。代替可能な経験の有無を確認してください`),
        checkpoints: [...m.warnings.slice(0, 3), "稼働開始時期と出社条件の最終確認"].slice(0, 5),
      });
    }
    if (run.name === "skill-gap") {
      const i = run.input as {
        fulfillment: { rows: { name: string; required: boolean; status: string; months: number | null }[]; requiredTotal: number; requiredOk: number; requiredMissing: number };
        engineer: { skills: { name: string }[] };
      };
      const gaps = i.fulfillment.rows
        .filter((r) => r.status !== "OK")
        .slice(0, 10)
        .map((r) => ({
          skill: r.name,
          advice:
            r.status === "MISSING"
              ? `${r.name} は未保有のため、近接技術の経験の有無と現場でのキャッチアップ可否の確認を推奨`
              : r.status === "SHORT"
                ? `${r.name} は経験月数が要件に満たないため、担当範囲と実務の深さの確認を推奨`
                : `${r.name} は最終使用が2年以上前のため、現在の習熟度の確認を推奨`,
          alternatives: i.engineer.skills.slice(0, 2).map((s) => s.name),
          priority: r.required ? (r.status === "MISSING" ? "high" : "medium") : "low",
        }));
      return done({
        summary: `必須スキル${i.fulfillment.requiredTotal}件中${i.fulfillment.requiredOk}件を充足しています。${i.fulfillment.requiredMissing > 0 ? `${i.fulfillment.requiredMissing}件の不足を補えれば提案の余地があります。` : "必須要件は満たしています。"}`,
        gaps,
        proposalText: `本人材は${i.engineer.skills.slice(0, 3).map((s) => s.name).join("・") || "複数の技術"}の経験を有しております。${gaps.length > 0 ? `${gaps.map((g) => g.skill).join("・")}については経験の補完が必要な点を正直にお伝えしつつ、関連する経験を活かして貢献できると考えております。` : "ご要件に沿った経験をお持ちです。"}ご検討のほどよろしくお願いいたします。`,
        checkpoints: ["稼働開始時期と出社条件の最終確認"],
      });
    }
    if (run.name === "market-gap") {
      const d = (run.input as { demand: { missing: { skill: string; count: number; scope: string }[]; overall: { skill: string; held: boolean }[]; domainProjects: number; totalProjects: number } }).demand;
      return done({
        summary: `公開案件${d.totalProjects}件（主軸領域${d.domainProjects}件）の必須スキルと比較しました。${d.missing[0] ? `需要が高く未保有の技術は${d.missing[0].skill}などです。` : "需要上位の技術は概ね保有しています。"}`,
        recommendations: d.missing.slice(0, 8).map((m) => ({
          skill: m.skill,
          reason: `${m.scope === "domain" ? "主軸領域" : "全体"}で${m.count}件の案件が必須としています`,
          pathFrom: null,
          priority: m.scope === "domain" ? "high" : "medium",
        })),
        strengthsInDemand: d.overall.filter((r) => r.held).slice(0, 5).map((r) => r.skill),
      });
    }
    if (run.name === "rate-advice") {
      const a = (run.input as { assessment: { overall: string; rateBand: string; rows: { skill: string; prefecture: string; medianYen: number; count: number; position: string }[] } }).assessment;
      const map: Record<string, string> = { BELOW_Q1: "BELOW", IN_RANGE: "IN_RANGE", ABOVE_Q3: "ABOVE", INSUFFICIENT_DATA: "INSUFFICIENT_DATA" };
      return done({
        summary:
          a.overall === "INSUFFICIENT_DATA"
            ? `希望単価帯${a.rateBand}に対応する市場データ（母数5件以上）が不足しているため、現時点では判断できません。`
            : `希望単価帯${a.rateBand}は、主要スキルの案件上限レンジに対して${a.overall === "IN_RANGE" ? "範囲内" : a.overall === "BELOW_Q1" ? "下位25%未満" : "上位25%超"}に位置します。`,
        assessment: map[a.overall] ?? "INSUFFICIENT_DATA",
        reasons: a.rows.slice(0, 5).map((r) => `${r.skill}×${r.prefecture}: 中央値${Math.round(r.medianYen / 10_000)}万円・母数${r.count}件に対し${r.position === "IN_RANGE" ? "範囲内" : r.position === "BELOW_Q1" ? "下位" : "上位"}`),
        negotiationPoints: ["経験月数の長い技術と直近の使用実績を前面に出す"],
        skillsToRaiseRate: [],
        caveats: ["市場レンジは案件側の単価上限の集計であり、成約単価ではありません"],
      });
    }
    if (run.name === "sheet-advice") {
      const i = run.input as {
        engineer: { summary: string; skills: { name: string; months: number; lastUsedAt: string | null }[]; processes: string[]; roles: string[]; industries: string[]; availableFrom: string | null; remotePreference: string };
        demand: { overall: { skill: string; held: boolean }[] };
        sourceText: string | null;
        sourceTextTruncated: boolean;
      };
      const e = i.engineer;
      const top = e.skills.slice(0, 3).map((s) => s.name);
      const skillNotes = [
        ...e.skills.filter((s) => s.months === 0).slice(0, 3).map((s) => ({ skill: s.name, issue: "MONTHS_UNKNOWN", note: `${s.name} の経験月数が未入力のため、経歴書の期間を確認して補完を推奨` })),
        ...e.skills.filter((s) => s.lastUsedAt && s.lastUsedAt < "2024-11").slice(0, 3).map((s) => ({ skill: s.name, issue: "STALE", note: `${s.name} は最終使用が2年以上前のため、直近の経験を前面に出す構成を推奨` })),
      ].slice(0, 10);
      const missingItems = [
        ...(e.processes.length === 0 ? [{ item: "工程", reason: "工程は案件の必須条件に使われるため、未入力だと上流案件の候補から外れやすい" }] : []),
        ...(e.roles.length === 0 ? [{ item: "役割", reason: "リーダー・PM 経験は単価と提案機会に直結する" }] : []),
        ...(e.industries.length === 0 ? [{ item: "業種", reason: "業種は主軸領域の判定と業務知識のアピールに使われる" }] : []),
        ...(e.availableFrom === null ? [{ item: "稼働開始日", reason: "検索条件・新着アラートの対象になる" }] : []),
      ];
      return done({
        summaryDraft: `${top.join("・") || "複数の技術"}を中心に${e.processes.join("・") || "開発"}工程の経験があります。${e.industries[0] ? `${e.industries[0]}領域の業務知識を持ち、` : ""}${e.roles[0] ? `${e.roles[0]}としての経験もあります。` : ""}${e.remotePreference}での稼働を希望しています。`,
        skillNotes,
        missingItems,
        keywordsToAdd: [],
        caveats: [
          ...(i.sourceText ? [] : ["取込原文が無いため、登録内容のみから作成しました"]),
          ...(i.sourceTextTruncated ? ["取込原文が長いため先頭部分のみを参照しました"] : []),
          "改善案は担当者が内容を確認してから反映してください",
        ],
      });
    }
    if (run.name === "portfolio") {
      const s = run.input as {
        headcount: { total: number; published: number; byWorkStatus: { name: string; count: number }[] };
        availableSoon: number;
        skills: { skill: string; holders: number; avgMonths: number; share: number }[];
        concentration: { topSkill: { skill: string; share: number } | null; topIndustry: { name: string; share: number } | null };
        demand: { totalProjects: number; uncovered: { skill: string; count: number; holders: number }[] };
        marketRates: { skill: string; ownBandMode: string | null; medianYen: number }[];
      };
      return done({
        summary: `自社人材${s.headcount.total}名（公開中${s.headcount.published}名）のポートフォリオです。${s.skills[0] ? `保有が最も多い技術は${s.skills[0].skill}（${s.skills[0].holders}名）です。` : ""}公開案件${s.demand.totalProjects}件の需要と比べ、${s.demand.uncovered[0] ? `${s.demand.uncovered[0].skill}などが手薄です。` : "需要上位の技術は概ねカバーしています。"}`,
        strengths: s.skills.slice(0, 3).map((x) => ({ area: x.skill, evidence: `${x.holders}名が保有（全体の${x.share}%）、平均経験${x.avgMonths}か月` })),
        gaps: s.demand.uncovered.slice(0, 8).map((u) => ({ skill: u.skill, evidence: `${u.count}件の案件が必須とする一方、自社の保有は${u.holders}名`, priority: u.holders === 0 ? "high" : "medium" })),
        concentrationRisks: s.concentration.topSkill && s.concentration.topSkill.share >= 50 ? [`${s.concentration.topSkill.skill}の保有者が全体の${s.concentration.topSkill.share}%を占め、特定技術への依存が大きい`] : ["大きな偏りはありません"],
        benchStatus: `3か月以内に稼働可能な人材は${s.availableSoon}名です。${s.skills[0] ? `${s.skills[0].skill}を必須とする案件を優先して探すと提案しやすい構成です。` : ""}`,
        ratePositioning: s.marketRates[0]
          ? `${s.marketRates[0].skill}の自社最頻帯は${s.marketRates[0].ownBandMode ?? "不明"}、全国の案件上限中央値は${Math.round(s.marketRates[0].medianYen / 10_000)}万円です。市場レンジは案件側の上限であり成約単価ではありません。`
          : "母数5件以上の市場単価データが無いため、単価の位置づけは判断できません。",
        recommendations: [
          ...(s.headcount.total > s.headcount.published ? [{ kind: "REGISTRATION", action: "未公開の人材の同意取得と公開を進める", rationale: `${s.headcount.total - s.headcount.published}名が未公開で、マッチング対象になっていない`, priority: "high" }] : []),
          ...(s.demand.uncovered[0] ? [{ kind: "TRAINING", action: `${s.demand.uncovered[0].skill}の育成またはパートナー開拓を検討する`, rationale: `${s.demand.uncovered[0].count}件の案件が必須としている`, priority: "medium" }] : []),
          { kind: "SALES", action: `${s.skills[0]?.skill ?? "主要技術"}を軸にした案件を優先して提案する`, rationale: "保有人数が最も多く、提案できる候補が揃っている", priority: "medium" },
        ].slice(0, 6),
        caveats: ["需要・単価は本プラットフォームの公開案件に基づく集計で、市場全体を表すものではありません"],
      });
    }
    throw new Error(`未対応の分析スキルです: ${run.name}`);
  }

  // モック: 案件情報を埋めた定型文
  async draftScoutMessage(input: ScoutDraftInput) {
    const p = input.project;
    return [
      "お世話になっております。貴社の人材（{人材ID}）のご経歴を拝見し、弊社案件「{案件名}」に合うのではないかと考え、ご提案のご連絡をいたしました。",
      `業務概要: ${p.summary}`,
      `必須スキル: ${p.requiredSkills.join("・") || "-"} / 勤務地: {勤務地} / {在宅} / 開始: {開始時期} / 単価上限: {単価上限}`,
      "ご興味をお持ちいただけましたら、本商談をご承認ください。承認後に詳細条件のご相談と面談の調整をさせていただきます。",
    ].join("\n");
  }

  // モック: 「氏名」「名前」等のラベル行を1人の開始とみなす（2行以上あれば複数名）
  async splitEngineerSheets(text: string) {
    const lines = text.split(/\r?\n/).filter((l) => /^[\s【\[（(●■◆・]*(氏名|名前|お名前|Name)\s*[：:]/i.test(l));
    return lines.length >= 2 ? { count: lines.length, boundaries: lines } : { count: Math.min(lines.length, 1), boundaries: [] };
  }

  async classify(maskedText: string) {
    const engineerHints = ["スキルシート", "経歴", "氏名", "稼働可能", "希望単価"];
    const projectHints = ["案件", "募集", "単価上限", "商流", "面談"];
    const eScore = engineerHints.filter((h) => maskedText.includes(h)).length;
    const pScore = projectHints.filter((h) => maskedText.includes(h)).length;
    if (eScore === 0 && pScore === 0) return "UNKNOWN" as const;
    return eScore >= pScore ? ("ENGINEER_SHEET" as const) : ("PROJECT_DESCRIPTION" as const);
  }

  async extract(maskedText: string, kind: "ENGINEER_SHEET" | "PROJECT_DESCRIPTION") {
    const rateM = maskedText.match(/(\d{2,3})\s*万/);
    const rateYen = rateM ? parseInt(rateM[1]) * 10_000 : null;
    const onsiteM = maskedText.match(/週\s*(\d)\s*日?\s*出社/);
    const dateM = maskedText.match(/(\d{4})[年/\-](\d{1,2})[月/\-]?(\d{1,2})?/);
    const isoDate = dateM
      ? `${dateM[1]}-${String(dateM[2]).padStart(2, "0")}-${String(dateM[3] ?? "1").padStart(2, "0")}`
      : null;
    const skills = findSkills(maskedText);
    const processes = PROCESSES.filter((p) => maskedText.includes(p));

    if (kind === "ENGINEER_SHEET") {
      const ageM = maskedText.match(/(\d{2})\s*[歳代]/);
      const age = ageM ? Math.floor(parseInt(ageM[1]) / 5) * 5 : null;
      const cityM = maskedText.match(/(?:居住|住まい|在住)[^\n]*?([^\s　、。]+?[市区町村])/);
      // 国籍: 「国籍：ベトナム」「韓国籍」等から国名を抽出。「外国籍」のみで国名不明なら "外国籍"
      const natLabeled = maskedText.match(/国籍[:：][\s　]*([一-龥ァ-ヶーA-Za-z]{1,15})/);
      const natSuffix = maskedText.match(/([一-龥]{1,3}国|[ァ-ヶーA-Za-z]{2,15})籍/);
      const nationality = natLabeled
        ? natLabeled[1]
        : natSuffix
          ? natSuffix[1] === "外国"
            ? "外国籍"
            : natSuffix[1]
          : null;
      // 氏名: ラベル付き記載（同一行・表レイアウトの単独行の両方）から抽出（§25.2 撤廃後は原文が入力）
      const nameSame = maskedText.match(
        /(?:氏[ 　]{0,2}名|名[ 　]{0,2}前)\s*[:：,，\t 　]+\s*([一-龥ぁ-んァ-ヶーA-Za-z]{1,12}(?:[ 　][一-龥ぁ-んァ-ヶーA-Za-z]{1,12})?)/
      );
      const nameLine = maskedText.match(
        /(?:^|\n)(?:氏[ 　]{0,2}名|名[ 　]{0,2}前)[ 　]*\n{1,3}[ 　]*([一-龥ぁ-んァ-ヶーA-Za-z]{1,12}(?:[ 　][一-龥ぁ-んァ-ヶーA-Za-z]{1,12})?)(?=[ 　]*(?:\n|$))/
      );
      const draft: EngineerDraft = {
        kind: "ENGINEER_SHEET",
        name: nameSame?.[1] ?? nameLine?.[1] ?? null,
        affiliationType: /個人事業主|フリーランス/.test(maskedText)
          ? "FREELANCER"
          : /正社員|自社社員/.test(maskedText)
            ? "EMPLOYEE"
            : null,
        ageBand: age,
        nationality,
        residenceCity: cityM ? cityM[1] : null,
        availableFrom: isoDate,
        desiredRateYen: rateYen,
        maxOnsiteDaysPerWeek: onsiteM ? parseInt(onsiteM[1]) : null,
        skills,
        processes,
        roles: [],
        industries: [],
        summary: maskedText.slice(0, 200),
      };
      return engineerDraftSchema.parse(draft);
    }

    const nameM = maskedText.match(/(?:案件名|件名)[:：]\s*([^\n]+)/);
    const locM = maskedText.match(/(?:勤務地|勤務場所|作業場所|場所)[:：]?[\s　]*([^\n（(]+)/);
    // 外国籍の受入条件: 「外国籍：不可」「外国人NG」「日本国籍のみ」等 → 不可。
    // 「不可」が「可」を含むため、不可の判定を先に行う
    const noForeignNational = /外国[籍人][^\n]{0,10}(不可|NG|ＮＧ|×|✕|ご遠慮)|日本国籍(の方)?のみ|日本人のみ/.test(maskedText)
      ? true
      : /外国[籍人][^\n]{0,10}(可|OK|ＯＫ|歓迎)/.test(maskedText)
        ? false
        : null;
    const draft: ProjectDraft = {
      kind: "PROJECT_DESCRIPTION",
      name: nameM ? nameM[1].trim() : null,
      startDate: isoDate,
      rateMaxYen: rateYen,
      onsiteDaysPerWeek: onsiteM ? parseInt(onsiteM[1]) : null,
      locationCity: locM ? locM[1].trim() : null,
      noForeignNational,
      requiredSkills: skills.map((s) => s.name),
      preferredSkills: [],
      summary: maskedText.slice(0, 200),
    };
    return projectDraftSchema.parse(draft);
  }

  // モックは辞書候補を提案しない（接尾辞正規化のみで運用）
  async proposeCanonicalTerms(): Promise<{ term: string; canonical: string }[]> {
    return [];
  }
}

// 実装の選択（優先順）:
// 1. LLM_BASE_URL — OpenAI 互換 API（chat/completions。LLM_MODEL / LLM_API_KEY と併用）
// 2. ANTHROPIC_API_KEY — Claude API（構造化出力）
// 3. どちらもなければ正規表現ベースのモック
// 循環参照を避けるため動的 import + 遅延初期化とする。
let gateway: LlmGateway | null = null;

export function getLlmGateway(): LlmGateway {
  if (!gateway) {
    if (process.env.LLM_BASE_URL) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { OpenAiCompatGateway } = require("./llm-openai") as typeof import("./llm-openai");
      gateway = new OpenAiCompatGateway();
    } else if (process.env.ANTHROPIC_API_KEY) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { ClaudeLlmGateway } = require("./llm-claude") as typeof import("./llm-claude");
      gateway = new ClaudeLlmGateway();
    } else {
      gateway = new MockLlmGateway();
    }
  }
  return gateway;
}

export const llmGateway: LlmGateway = {
  classify: (text) => getLlmGateway().classify(text),
  extract: (text, kind) => getLlmGateway().extract(text, kind),
  proposeCanonicalTerms: (terms, canonicals) =>
    getLlmGateway().proposeCanonicalTerms(terms, canonicals),
  splitEngineerSheets: (text) => getLlmGateway().splitEngineerSheets(text),
  draftScoutMessage: (input) => getLlmGateway().draftScoutMessage(input),
  runSkill: (run) => getLlmGateway().runSkill(run),
};
