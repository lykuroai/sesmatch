// 人材分析スキルの出力スキーマ（PRO版仕様書 §4.16）。
// zod は検証用、JSON Schema は Claude の構造化出力用（OpenAI 互換 API では json_object + zod 検証）
import { z } from "zod";

export const ANALYSIS_KINDS = ["PROFILE", "MATCH_EXPLAIN", "SKILL_GAP", "MARKET_GAP", "RATE_ADVICE"] as const;
export type AnalysisKind = (typeof ANALYSIS_KINDS)[number];

// 各スキルの出力。文字数上限は SKILL.md の指示より余裕を持たせる（LLM の多少の超過で失敗させない）
export const profileResultSchema = z.object({
  strengths: z.array(z.string().min(1).max(200)).min(1).max(5),
  concerns: z.array(z.string().min(1).max(200)).max(5).default([]),
  suitableProjects: z.array(z.string().min(1).max(200)).min(1).max(5),
  appealText: z.string().min(1).max(1200),
  confidence: z.enum(["high", "medium", "low"]),
});
export type ProfileResult = z.infer<typeof profileResultSchema>;

export const matchExplainResultSchema = z.object({
  summary: z.string().min(1).max(600),
  matchedPoints: z.array(z.string().min(1).max(200)).max(6).default([]),
  gaps: z.array(z.string().min(1).max(300)).max(6).default([]),
  checkpoints: z.array(z.string().min(1).max(200)).max(5).default([]),
});
export type MatchExplainResult = z.infer<typeof matchExplainResultSchema>;

const stringArray = (max: number) => ({ type: "array", maxItems: max, items: { type: "string" } });

export const PROFILE_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    strengths: stringArray(5),
    concerns: stringArray(5),
    suitableProjects: stringArray(5),
    appealText: { type: "string" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
  },
  required: ["strengths", "concerns", "suitableProjects", "appealText", "confidence"],
};

export const MATCH_EXPLAIN_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string" },
    matchedPoints: stringArray(6),
    gaps: stringArray(6),
    checkpoints: stringArray(5),
  },
  required: ["summary", "matchedPoints", "gaps", "checkpoints"],
};



// ---- 第2段階（2026-11-09 郭確定）----

const priority = z.enum(["high", "medium", "low"]);

export const skillGapResultSchema = z.object({
  summary: z.string().min(1).max(600),
  gaps: z
    .array(
      z.object({
        skill: z.string().min(1).max(100),
        advice: z.string().min(1).max(400), // 補い方（習得の見込みは一般論。断定しない）
        alternatives: z.array(z.string().min(1).max(100)).max(5).default([]), // 人材が持つ近い技術
        priority,
      })
    )
    .max(10)
    .default([]),
  proposalText: z.string().min(1).max(1200), // 不足を正直に伝えつつ強みを添えた提案文
  checkpoints: z.array(z.string().min(1).max(200)).max(5).default([]),
});
export type SkillGapResult = z.infer<typeof skillGapResultSchema>;

export const marketGapResultSchema = z.object({
  summary: z.string().min(1).max(600),
  recommendations: z
    .array(
      z.object({
        skill: z.string().min(1).max(100),
        reason: z.string().min(1).max(300),
        pathFrom: z.string().max(300).nullable().default(null), // 保有技術からの伸ばし方
        priority,
      })
    )
    .max(8)
    .default([]),
  strengthsInDemand: z.array(z.string().min(1).max(200)).max(5).default([]),
});
export type MarketGapResult = z.infer<typeof marketGapResultSchema>;

export const rateAdviceResultSchema = z.object({
  summary: z.string().min(1).max(600),
  assessment: z.enum(["BELOW", "IN_RANGE", "ABOVE", "INSUFFICIENT_DATA"]),
  reasons: z.array(z.string().min(1).max(300)).max(5).default([]),
  negotiationPoints: z.array(z.string().min(1).max(300)).max(5).default([]),
  skillsToRaiseRate: z.array(z.string().min(1).max(200)).max(5).default([]),
  caveats: z.array(z.string().min(1).max(300)).max(5).default([]),
});
export type RateAdviceResult = z.infer<typeof rateAdviceResultSchema>;

const priorityJson = { type: "string", enum: ["high", "medium", "low"] };

export const SKILL_GAP_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string" },
    gaps: {
      type: "array",
      maxItems: 10,
      items: {
        type: "object",
        additionalProperties: false,
        properties: { skill: { type: "string" }, advice: { type: "string" }, alternatives: stringArray(5), priority: priorityJson },
        required: ["skill", "advice", "alternatives", "priority"],
      },
    },
    proposalText: { type: "string" },
    checkpoints: stringArray(5),
  },
  required: ["summary", "gaps", "proposalText", "checkpoints"],
};

export const MARKET_GAP_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string" },
    recommendations: {
      type: "array",
      maxItems: 8,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          skill: { type: "string" },
          reason: { type: "string" },
          pathFrom: { anyOf: [{ type: "string" }, { type: "null" }] },
          priority: priorityJson,
        },
        required: ["skill", "reason", "pathFrom", "priority"],
      },
    },
    strengthsInDemand: stringArray(5),
  },
  required: ["summary", "recommendations", "strengthsInDemand"],
};

export const RATE_ADVICE_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string" },
    assessment: { type: "string", enum: ["BELOW", "IN_RANGE", "ABOVE", "INSUFFICIENT_DATA"] },
    reasons: stringArray(5),
    negotiationPoints: stringArray(5),
    skillsToRaiseRate: stringArray(5),
    caveats: stringArray(5),
  },
  required: ["summary", "assessment", "reasons", "negotiationPoints", "skillsToRaiseRate", "caveats"],
};

// スキル名 → 出力スキーマ
export const SKILL_OUTPUT = {
  "engineer-profile": { kind: "PROFILE" as const, zod: profileResultSchema, json: PROFILE_JSON_SCHEMA },
  "match-explain": { kind: "MATCH_EXPLAIN" as const, zod: matchExplainResultSchema, json: MATCH_EXPLAIN_JSON_SCHEMA },
  "skill-gap": { kind: "SKILL_GAP" as const, zod: skillGapResultSchema, json: SKILL_GAP_JSON_SCHEMA },
  "market-gap": { kind: "MARKET_GAP" as const, zod: marketGapResultSchema, json: MARKET_GAP_JSON_SCHEMA },
  "rate-advice": { kind: "RATE_ADVICE" as const, zod: rateAdviceResultSchema, json: RATE_ADVICE_JSON_SCHEMA },
} as const;
export type SkillName = keyof typeof SKILL_OUTPUT;
