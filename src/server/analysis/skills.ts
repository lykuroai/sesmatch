// 分析スキルの読み込み（PRO版仕様書 §4.16）。
// スキル = `skills/<name>/SKILL.md`（frontmatter に name / version、本文が LLM への指示）。
// Anthropic の Agent Skills と同じファイル形式にしておき、Claude の公式 Skills 機能へ移せるようにする。
// 本文は全呼び出しで同じ固定部としてシステムプロンプトに置き、プロンプトキャッシュが効く並びにする。
// standalone ビルドでは next.config の outputFileTracingIncludes でこのディレクトリを同梱する。
import { readFileSync } from "fs";
import path from "path";
import type { SkillName } from "./schemas";

export type LoadedSkill = {
  name: SkillName;
  version: string; // frontmatter の version。改訂したら上げる（保存結果の再計算判定に使う）
  description: string;
  instructions: string; // frontmatter を除いた本文
};

export const SKILLS_DIR = path.join(process.cwd(), "src", "server", "analysis", "skills");

// frontmatter（--- で囲まれた key: value）を分離する純粋関数
export function parseSkillMarkdown(markdown: string): { meta: Record<string, string>; body: string } {
  const m = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: markdown.trim() };
  const meta: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].trim();
  }
  return { meta, body: m[2].trim() };
}

const cache = new Map<SkillName, LoadedSkill>();

export function loadSkill(name: SkillName, dir: string = SKILLS_DIR): LoadedSkill {
  const cached = cache.get(name);
  if (cached && dir === SKILLS_DIR) return cached;
  const file = path.join(dir, name, "SKILL.md");
  let markdown: string;
  try {
    markdown = readFileSync(file, "utf8");
  } catch {
    throw new Error(`分析スキル ${name} の定義ファイルが見つかりません（${file}）`);
  }
  const { meta, body } = parseSkillMarkdown(markdown);
  if (!meta.version) throw new Error(`分析スキル ${name} の SKILL.md に version がありません`);
  if (!body) throw new Error(`分析スキル ${name} の SKILL.md に本文がありません`);
  const skill: LoadedSkill = { name, version: meta.version, description: meta.description ?? "", instructions: body };
  if (dir === SKILLS_DIR) cache.set(name, skill);
  return skill;
}
