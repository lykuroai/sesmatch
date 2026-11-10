// Claude API による LLM ゲートウェイ実装（§25）
// - 送信するのは匿名化済みテキストのみ（呼び出し側の匿名化検査を通過したもの）
// - 構造化出力（output_config.format）で JSON を強制し、zod で検証する（§9.2 JSON検証）
// - モデル・目的・トークン数を監査ログへ記録（§25.4）
// - 事業者条件（ゼロデータ保持・学習オプトアウト）は Anthropic との契約設定で担保する（§36）

import Anthropic from "@anthropic-ai/sdk";
import { ZodError } from "zod";
import { audit } from "@/server/audit";
import { summarizeZodError } from "./llm-openai";
import {
  engineerDraftSchema,
  projectDraftSchema,
  termProposalSchema,
  type ExtractionDraft,
  type LlmGateway,
  engineerSplitSchema,
  scoutDraftSchema,
  type ScoutDraftInput,
  type SkillRun,
  type SkillRunResult,
} from "./llm";

const MODEL = "claude-opus-5";

const nullable = (type: "string" | "integer" | "boolean") => ({ anyOf: [{ type }, { type: "null" }] });

const CLASSIFY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: { type: "string", enum: ["ENGINEER_SHEET", "PROJECT_DESCRIPTION", "UNKNOWN"] },
  },
  required: ["kind"],
} as unknown as Record<string, unknown>;

const ENGINEER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: { type: "string", enum: ["ENGINEER_SHEET"] },
    name: {
      ...nullable("string"),
      description: "エンジニア本人の氏名（氏名欄・宛名等の記載から。敬称・フリガナは除く）。記載がなければ null",
    },
    affiliationType: {
      anyOf: [
        { type: "string", enum: ["EMPLOYEE", "AFFILIATED", "FREELANCER", "SUBTIER1"] },
        { type: "null" },
      ],
      description:
        "所属区分: EMPLOYEE=自社社員(雇用) / AFFILIATED=自社所属(業務委託) / FREELANCER=個人事業主・フリーランス / SUBTIER1=一社下(協力会社所属)。不明は null",
    },
    ageBand: { ...nullable("integer"), description: "5歳刻み年代の下限（例: 35）" },
    nationality: {
      ...nullable("string"),
      description:
        "国籍（国名。例: 韓国、中国、ベトナム）。「外国籍」のみで国名不明なら「外国籍」。記載がなければ null（=日本国籍とみなす）",
    },
    residenceCity: {
      ...nullable("string"),
      description:
        "居住エリア。都道府県から記載（例: 神奈川県川崎市）。市区町村から都道府県が特定できる場合は必ず都道府県を付ける",
    },
    availableFrom: { ...nullable("string"), description: "稼働可能日 YYYY-MM-DD" },
    desiredRateYen: { ...nullable("integer"), description: "希望月額単価（円）" },
    maxOnsiteDaysPerWeek: { ...nullable("integer"), description: "週あたり最大出社日数 0-5" },
    skills: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          category: {
            type: "string",
            enum: ["LANGUAGE", "FRAMEWORK", "DATABASE", "CLOUD", "OS", "TOOL", "CERTIFICATION"],
          },
          name: { type: "string" },
          months: {
            ...nullable("integer"),
            description:
              "経験月数。明記があればその値。明記がなければ、そのスキルが使用技術として登場するプロジェクトの期間だけを合算して推定する（登場しないプロジェクトは含めない。業界経験や経歴全体の年数をスキルの月数として使わない。重複期間は二重に数えない）。経歴からも判断できない場合のみ null",
          },
          monthsEstimated: {
            type: "boolean",
            description: "months を経歴からの推定で算出した場合 true（明記値をそのまま使った場合 false）",
          },
        },
        required: ["category", "name", "months", "monthsEstimated"],
      },
    },
    processes: { type: "array", items: { type: "string" }, description: "経験工程" },
    roles: {
      type: "array",
      items: { type: "string" },
      description: "経験役割（PM/PMO/PL/リーダー/テックリード/SE/PG 等。経歴から判断）",
    },
    industries: {
      type: "array",
      items: { type: "string" },
      description: "業種経験（金融/製造/EC/通信/公共/医療 等。経歴のプロジェクトから判断）",
    },
    summary: { type: "string", description: "匿名要約（200字以内・自然な日本語・PIIを含めない）" },
  },
  required: [
    "kind",
    "name",
    "affiliationType",
    "ageBand",
    "nationality",
    "residenceCity",
    "availableFrom",
    "desiredRateYen",
    "maxOnsiteDaysPerWeek",
    "skills",
    "processes",
    "roles",
    "industries",
    "summary",
  ],
} as unknown as Record<string, unknown>;

const PROJECT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: { type: "string", enum: ["PROJECT_DESCRIPTION"] },
    name: { ...nullable("string"), description: "案件名" },
    startDate: { ...nullable("string"), description: "開始日 YYYY-MM-DD" },
    rateMaxYen: { ...nullable("integer"), description: "月額単価上限（円）" },
    onsiteDaysPerWeek: { ...nullable("integer"), description: "週出社日数 0-5" },
    locationCity: {
      ...nullable("string"),
      description:
        "勤務地。都道府県から記載（例: 東京都中野区）。市区町村・地名から都道府県が特定できる場合は必ず都道府県を付ける。記載がなければ null",
    },
    noForeignNational: {
      ...nullable("boolean"),
      description:
        "外国籍の受入条件。「外国籍不可」「外国人NG」「日本国籍の方のみ」等の記載があれば true、「外国籍可」「国籍不問」等なら false、記載がなければ null",
    },
    requiredSkills: {
      type: "array",
      items: { type: "string" },
      description:
        "必須スキル。技術要素（言語・フレームワーク・DB・クラウド・製品・技術領域）のみ、重要な順に最大5個。マッチングで完全一致・全充足が求められるため真に必須の技術だけに絞る。「資料作成」「顧客折衝」「関係者調整」等の職務要件・ソフトスキルは含めない（summary に書く）。応募者が既に持っているべき経験・技術のみを必須とし、案件で利用する環境・製品の紹介（「〜を使って開発」等）はそれ自体では必須にせず、「取得技術」「習得予定」「勉強期間あり」「経験がなくても可」と明記された技術は必須に含めない（preferredSkills か summary へ）。同じ技術が必須の記載と取得技術・習得予定の記載の両方に現れる場合は、習得予定を優先して必須に含めない",
    },
    preferredSkills: {
      type: "array",
      items: { type: "string" },
      description: "尚可スキル。「尚可」「歓迎」とされた技術要素と、必須から溢れた技術要素",
    },
    summary: { type: "string", description: "匿名要約（自然な日本語・エンド企業名は抽象カテゴリに置換）" },
  },
  required: [
    "kind",
    "name",
    "startDate",
    "rateMaxYen",
    "onsiteDaysPerWeek",
    "locationCity",
    "noForeignNational",
    "requiredSkills",
    "preferredSkills",
    "summary",
  ],
} as unknown as Record<string, unknown>;

const SYSTEM_PROMPT = `あなたはSES（システムエンジニアリングサービス）業界の文書を正規化する抽出エンジンです。
入力は取込書類の原文です（氏名等の個人情報を含むことがあります）。
氏名は name 項目にのみ出力し、summary 等の自由記述には個人を特定しうる情報（氏名・連絡先・企業実名）を含めてはいけません（他社に公開される匿名要約のため）。
- 日付は ISO 8601（YYYY-MM-DD）で出力する
- 単価は月額の円整数で出力する（例: 70万円 → 700000）
- スキル名は一般的な正式名称に正規化する（例: "JAVA" → "Java", "railsフレームワーク" → "Rails"）
- 経験年数は月数に換算する（例: 5年 → 60）
- 判断できない項目は null にする（推測で埋めない）
- 例外: スキルの経験月数（months）に限り、明記がなければ経歴欄のプロジェクト期間から推定してよい（推定した場合は monthsEstimated=true を付ける）`;

export class ClaudeLlmGateway implements LlmGateway {
  private client = new Anthropic(); // ANTHROPIC_API_KEY を環境変数から解決

  private async call(
    purpose: string,
    schema: Record<string, unknown>,
    prompt: string,
    maxTokens: number
  ) {
    const response = await this.client.messages.create({
      model: MODEL,
      max_tokens: maxTokens,
      system: SYSTEM_PROMPT,
      output_config: { format: { type: "json_schema", schema } },
      messages: [{ role: "user", content: prompt }],
    });
    await audit({
      action: "LlmRequest", // §25.4: モデル・目的・日時・トークン数を監査（本文は記録しない）
      metadata: {
        provider: "anthropic",
        model: MODEL,
        purpose,
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
      },
    });
    if (response.stop_reason === "refusal") throw new Error("LLMが処理を拒否しました");
    const text = response.content.find((b) => b.type === "text")?.text;
    if (!text) throw new Error("LLM出力が空です");
    return JSON.parse(text) as unknown;
  }

  // 分析スキルの実行（人材分析 §4.16）。SKILL.md 本文をシステムプロンプト（固定部）に置き、構造化出力で JSON を得る
  async runSkill(run: SkillRun): Promise<SkillRunResult> {
    const response = await this.client.messages.create({
      model: MODEL,
      max_tokens: run.maxTokens ?? 4096,
      system: run.instructions,
      output_config: { format: { type: "json_schema", schema: run.jsonSchema } },
      messages: [{ role: "user", content: `入力データ（JSON）:\n${JSON.stringify(run.input)}` }],
    });
    await audit({
      action: "LlmRequest",
      metadata: {
        provider: "anthropic",
        model: MODEL,
        purpose: `skill:${run.name}@${run.version}`,
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
      },
    });
    if (response.stop_reason === "refusal") throw new Error("LLMが処理を拒否しました");
    const text = response.content.find((b) => b.type === "text")?.text;
    if (!text) throw new Error("LLM出力が空です");
    return {
      raw: JSON.parse(text) as unknown,
      model: MODEL,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
  }

  async classify(maskedText: string) {
    try {
      const result = (await this.call(
        "classify",
        CLASSIFY_SCHEMA,
        `次の文書が技術者のスキルシート（ENGINEER_SHEET）か、案件募集情報（PROJECT_DESCRIPTION）か、どちらでもない（UNKNOWN）かを判定してください。\n\n---\n${maskedText}`,
        1024
      )) as { kind: "ENGINEER_SHEET" | "PROJECT_DESCRIPTION" | "UNKNOWN" };
      return result.kind;
    } catch {
      return "UNKNOWN" as const;
    }
  }

  async extract(
    maskedText: string,
    kind: "ENGINEER_SHEET" | "PROJECT_DESCRIPTION"
  ): Promise<ExtractionDraft> {
    const isEngineer = kind === "ENGINEER_SHEET";
    const instruction = isEngineer
      ? "次のスキルシートから構造化データを抽出してください。name にはエンジニア本人の氏名を抽出してください。summary には技術・経験の匿名要約を200字以内の自然な日本語で書いてください（氏名・企業名・連絡先を含めない）。"
      : "次の案件情報から構造化データを抽出してください。summary には業務内容の匿名要約を200字以内の自然な日本語で書いてください（エンド企業名は「大手金融機関」等の抽象カテゴリに置換する）。";
    const raw = await this.call(
      `extract:${kind}`,
      isEngineer ? ENGINEER_SCHEMA : PROJECT_SCHEMA,
      `${instruction}\n\n---\n${maskedText}`,
      16000
    );
    // JSON検証（§9.2）: スキーマ不一致は取込失敗として人手対応に回す
    try {
      return isEngineer ? engineerDraftSchema.parse(raw) : projectDraftSchema.parse(raw);
    } catch (e) {
      if (e instanceof ZodError)
        throw new Error(`LLM抽出結果のJSON検証に失敗しました（${summarizeZodError(e)}）`);
      throw e;
    }
  }
  // 用語辞書の候補提案（Phase 2 名寄せ）: 新語の正規形を提案する
  // 一斉スカウトの AI 下書き（PRO版仕様書 §4.6）
  async draftScoutMessage(input: ScoutDraftInput) {
    const schema = {
      type: "object",
      additionalProperties: false,
      properties: { body: { type: "string", description: "案件提案文（300〜500字）。変数 {人材ID} {案件名} {勤務地} {在宅} {開始時期} {単価上限} はそのまま。氏名・企業名・連絡先は書かない" } },
      required: ["body"],
    } as unknown as Record<string, unknown>;
    const raw = await this.call(
      "scout-draft",
      schema,
      `SES 営業担当として、人材を保有する他社の営業担当者に宛てて「貴社の人材（{人材ID}）は弊社案件に合うと思うが、ご興味はないか」と案件を提案する文面を日本語で作成してください（宛先は人材本人ではなく相手企業の担当者。企業間の丁寧なビジネス文体。挨拶→案件の内容と魅力→対象人材の経歴と案件の接点→商談承認のお願いの順。本文中で人材は {人材ID} と書き、複数名に送る前提で特定の1名だけに当てはまる表現は避ける。氏名・企業名・メールアドレス・電話番号・URL は書かない）。\n案件: ${JSON.stringify(input.project)}\n対象人材（匿名）: ${JSON.stringify(input.engineers.slice(0, 20))}`,
      4096
    );
    const parsed = scoutDraftSchema.safeParse(raw);
    if (!parsed.success) throw new Error("スカウト文の生成結果が不正です");
    return parsed.data.body;
  }

  // 人材書類の複数件分割（PRO版仕様書 §4.2）。失敗・不正な応答は「1名」扱い（分割しない）
  async splitEngineerSheets(text: string) {
    const schema = {
      type: "object",
      additionalProperties: false,
      properties: {
        count: { type: "integer", description: "文書に含まれる技術者（人材）の人数。1人の経歴に複数案件が並ぶのは1人" },
        boundaries: {
          type: "array",
          items: { type: "string" },
          description: "2人以上の場合、各人の記載が始まる行（氏名・イニシャル・見出し行）を文書の表記どおり1行ずつ。1人以下なら空",
        },
      },
      required: ["count", "boundaries"],
    } as unknown as Record<string, unknown>;
    try {
      const raw = await this.call(
        "split-engineers",
        schema,
        `次の文書に含まれる技術者（人材）の人数を判定し、2人以上含まれる場合は各人の記載が始まる行を原文のまま返してください。\n\n---\n${text}`,
        4096
      );
      const parsed = engineerSplitSchema.safeParse(raw);
      return parsed.success ? parsed.data : { count: 1, boundaries: [] };
    } catch {
      return { count: 1, boundaries: [] };
    }
  }

  async proposeCanonicalTerms(terms: string[], canonicals: string[]) {
    const schema = {
      type: "object",
      additionalProperties: false,
      properties: {
        proposals: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              term: { type: "string", description: "入力した用語" },
              canonical: {
                type: "string",
                description:
                  "正規形。既存の正規形リストに同義があればそれを使う。無ければ一般的な正式名称。同義と確信できなければ用語そのもの（JavaとJavaScriptのような別技術を同一視しない）",
              },
            },
            required: ["term", "canonical"],
          },
        },
      },
      required: ["proposals"],
    } as unknown as Record<string, unknown>;
    const raw = await this.call(
      "propose-terms",
      schema,
      `SES業界のスキル・工程・業種の用語について、新しく現れた各用語の正規形を提案してください。\n既存の正規形リスト: ${JSON.stringify(canonicals)}\n新しい用語: ${JSON.stringify(terms)}`,
      4096
    );
    const parsed = termProposalSchema.safeParse(raw);
    return parsed.success ? parsed.data.proposals : [];
  }
}
