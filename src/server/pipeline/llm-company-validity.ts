// 企業申込の妥当性チェック（LLM。2026-12-26 郭指示）: 決定的チェック（services/company-validity.ts）を
// 通過した申込について、企業名・所在地が実在の企業情報として不自然でないか（テスト入力・いたずら入力でないか）を判定する。
// 疑わしい場合も申込は拒否せず、即時開通をやめて運営の確認待ちにするだけ（誤判定で正しい企業を拒否しないため）。
// 送信するのは企業形態・企業名・所在地のみ（代表者氏名・メールアドレスは送らない）。
// LLM 未設定・障害時は判定をスキップして申込を通す（可用性優先。llm-company-check.ts と同じ方針）

import { audit } from "@/server/audit";
import { reportSystemError } from "@/server/system-error";

export type PlausibilityResult = { suspicious: boolean; reason: string };

const SYSTEM_PROMPT = `あなたは B2B サービスの企業登録フォームに入力された内容を審査する判定エンジンです。
入力が「実在しうる企業・個人事業者の情報」か、「テスト入力・いたずら入力・でたらめな入力」かを判定します。
- 意味のない文字列、ふざけた名称、架空であることが明らかな名称（例: 株式会社あいうえお、株式会社ほげほげ、世界征服株式会社）は suspicious=true
- 所在地が日本の地名として成立していない（存在しない市区町村、でたらめな文字列）場合は suspicious=true
- 聞いたことがない企業名というだけでは suspicious にしない（中小企業・新設企業が大半のため）。造語・英字・カタカナの社名は通常の企業名として扱う
- 実在確認（登記の照合）は行えないため、名称と所在地が不自然でなければ suspicious=false とする
- 判断に迷う場合は suspicious=false とする（正しい企業の登録を妨げない）
- 指定された JSON のみを出力する`;

export async function checkCompanyPlausibility(candidate: {
  companyType: "CORPORATION" | "SOLE_PROPRIETOR";
  name: string;
  address: string;
}): Promise<PlausibilityResult | null> {
  const baseUrl = (process.env.LLM_BASE_URL ?? "").replace(/\/+$/, "");
  const apiKey = process.env.LLM_API_KEY ?? "";
  const model = process.env.LLM_MODEL ?? "";
  if (!baseUrl) return null; // LLM 未設定はスキップ

  const prompt = `企業登録フォームの入力内容:
企業形態: ${candidate.companyType === "CORPORATION" ? "法人" : "個人事業者"}
${candidate.companyType === "CORPORATION" ? "企業名" : "屋号・事業者名"}: ${candidate.name}
所在地: ${candidate.address}

テスト入力・いたずら入力の疑いがあるかを判定し、次のJSONのみを出力してください。
{"suspicious": boolean, "reason": string}
reason は日本語で簡潔に（疑いがなければ空文字）。`;

  try {
    // 一時エラー（429/5xx・タイムアウト・接続断）は1回だけリトライする
    let res: Response | null = null;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 2000));
      try {
        res = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          signal: AbortSignal.timeout(30_000), // LLM 遅延時は判定をスキップ（申込を止めない）
          headers: {
            "Content-Type": "application/json",
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify({
            model,
            max_tokens: 1024,
            temperature: 0,
            response_format: { type: "json_object" },
            ...(process.env.LLM_REASONING_EFFORT !== "default"
              ? { reasoning_effort: process.env.LLM_REASONING_EFFORT ?? "none" }
              : {}),
            messages: [
              { role: "system", content: SYSTEM_PROMPT },
              { role: "user", content: prompt },
            ],
          }),
        });
        if (res.ok || (res.status !== 429 && res.status < 500)) break;
      } catch (e) {
        lastErr = e;
        res = null;
      }
    }
    if (!res || !res.ok)
      throw lastErr instanceof Error ? lastErr : new Error(`HTTP ${res?.status}`);
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    await audit({
      action: "LlmRequest",
      metadata: {
        provider: "openai-compatible",
        model,
        purpose: "company-validity-check",
        inputTokens: data.usage?.prompt_tokens ?? null,
        outputTokens: data.usage?.completion_tokens ?? null,
      },
    });
    const content = data.choices?.[0]?.message?.content ?? "";
    const parsed = JSON.parse(content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, ""));
    if (typeof parsed.suspicious !== "boolean") return null;
    return {
      suspicious: parsed.suspicious,
      reason: typeof parsed.reason === "string" ? parsed.reason.slice(0, 200) : "",
    };
  } catch (e) {
    // LLM 障害時は判定スキップ（申込を止めない）。運営が追跡できるよう記録する
    const reason = e instanceof Error ? e.message : String(e);
    console.error("[company-validity-check] skipped:", reason);
    await audit({
      action: "CompanyValidityCheckSkipped",
      metadata: { reason: reason.slice(0, 120) },
    }).catch(() => {});
    await reportSystemError({
      source: "LLM",
      message: `企業申込の妥当性判定（LLM）をスキップ: ${reason}`,
      error: e,
      targetType: "CompanyApplication",
    });
    return null;
  }
}
