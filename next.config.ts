import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone", // Docker デプロイ用（自己完結の server.js を生成）
  // pdf-parse / mammoth / xlsx はバンドルすると実行時エラーになるためサーバー外部依存として扱う
  // 人材分析のスキル定義（src/server/analysis/skills/**/SKILL.md）は実行時に fs で読むため standalone に同梱する
  outputFileTracingIncludes: { "/api/[[...route]]": ["./src/server/analysis/skills/**/*"] },
  serverExternalPackages: ["@prisma/client", "bcryptjs", "pdf-parse", "mammoth", "xlsx", "word-extractor", "sharp"],
  // 注: pdf-parse が DOMMatrix 等のポリフィルに使う @napi-rs/canvas はオプション依存のため
  // standalone のトレースに含まれない（"DOMMatrix is not defined"）。Dockerfile で明示的にコピーしている
};

export default nextConfig;
