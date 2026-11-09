// 人材分析スキルの出力スキーマ（PRO版仕様書 §4.16）。
// zod は検証用、JSON Schema は Claude の構造化出力用（OpenAI 互換 API では json_object + zod 検証）
import { z } from "zod";

export const ANALYSIS_KINDS = ["PROFILE", "MATCH_EXPLAIN"] as const;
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

// スキル名 → 出力スキーマ
export const SKILL_OUTPUT = {
  "engineer-profile": { kind: "PROFILE" as const, zod: profileResultSchema, json: PROFILE_JSON_SCHEMA },
  "match-explain": { kind: "MATCH_EXPLAIN" as const, zod: matchExplainResultSchema, json: MATCH_EXPLAIN_JSON_SCHEMA },
} as const;
export type SkillName = keyof typeof SKILL_OUTPUT;
