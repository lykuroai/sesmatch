// 国税庁 法人番号システム Web-API による法人番号の照会（企業申込の入力内容チェック用。2026-12-26 郭指示）。
// 法人番号から登記上の商号・本店所在地を取得し、申込の入力内容と照合する（照合の判定は company-validity.ts の純粋関数）。
// 利用には国税庁が発行するアプリケーション ID が必要（環境変数 HOUJIN_BANGOU_APP_ID）。
// 未設定・API 障害時は照会をスキップする（"unavailable"。申込は止めず、検査用数字の検証までで通す）

import { reportSystemError } from "@/server/system-error";

export type RegistryRecord = {
  name: string; // 商号又は名称
  prefecture: string;
  city: string;
  street: string;
  closed: boolean; // 閉鎖登記済み
};

export type RegistryLookup =
  | { status: "found"; record: RegistryRecord }
  | { status: "not_found" }
  | { status: "unavailable" };

const unescapeXml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

const tag = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? unescapeXml(m[1].trim()) : "";
};

// Web-API の応答（XML）から法人情報を取り出す（純粋関数。テスト対象）
export function parseRegistryXml(xml: string): RegistryRecord | null {
  const m = xml.match(/<corporation>([\s\S]*?)<\/corporation>/);
  if (!m) return null;
  const c = m[1];
  const name = tag(c, "name");
  if (!name) return null;
  return {
    name,
    prefecture: tag(c, "prefectureName"),
    city: tag(c, "cityName"),
    street: tag(c, "streetNumber"),
    closed: tag(c, "closeDate") !== "",
  };
}

export async function lookupCorporateNumber(corporateNumber: string): Promise<RegistryLookup> {
  const appId = process.env.HOUJIN_BANGOU_APP_ID ?? "";
  if (!appId) return { status: "unavailable" };
  const base = (process.env.HOUJIN_BANGOU_API_URL ?? "https://api.houjin-bangou.nta.go.jp/4").replace(/\/+$/, "");
  // type=12: XML（Unicode）、history=0: 変更履歴なし（最新情報のみ）
  const url = `${base}/num?id=${encodeURIComponent(appId)}&number=${corporateNumber}&type=12&history=0`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    if (!/<corporations[\s>]/.test(xml)) throw new Error("想定外の応答形式");
    const record = parseRegistryXml(xml);
    return record ? { status: "found", record } : { status: "not_found" };
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    console.error("[houjin-bangou] lookup skipped:", reason);
    await reportSystemError({
      source: "OTHER",
      message: `法人番号の照会（国税庁 Web-API）をスキップ: ${reason}`,
      error: e,
      targetType: "CompanyApplication",
    });
    return { status: "unavailable" };
  }
}
