// 企業申込の入力内容チェック（決定的・純粋ロジック。テスト対象。2026-12-26 郭指示）
// テスト入力・いたずら入力を防ぐため、企業名・法人番号・所在地・代表者氏名が実在の企業情報として妥当かを判定する。
//
// - ng     : 明らかに不正（意味のない文字列、法人格なし、法人番号の検査用数字不一致、番地のない所在地 等）→ 申込を受け付けず修正を求める
// - review : 断定できないが疑わしい（名称に「テスト」「サンプル」等を含む）→ 申込は受け付けるが即時開通せず、運営の確認待ち（APPLIED）にする
// - ok     : 問題なし（従来どおり即時開通）
//
// 誤って正しい企業を拒否しないよう、ng は機械的に断定できるものに限る

import { normalizeCompanyName, registryJurisdiction } from "@/server/services/company-duplicate";
import type { RegistryRecord } from "@/server/services/houjin-bangou";

export type CompanyValidityInput = {
  companyName: string;
  companyType: "CORPORATION" | "SOLE_PROPRIETOR";
  corporateNumber?: string | null;
  address: string;
  ownerName: string;
};

export type CompanyValidity =
  | { level: "ng"; field: "companyName" | "corporateNumber" | "address" | "ownerName"; message: string }
  | { level: "review"; reasons: string[] }
  | { level: "ok" };

const compact = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s　]+/g, "");

// 法人番号（13桁）の検査用数字を検証する（国税庁の算式）。
// 先頭1桁 = 9 − ((基礎番号12桁を右から数えて 奇数桁×1 ＋ 偶数桁×2 の合計) mod 9)
export function isValidCorporateNumber(value: string): boolean {
  if (!/^\d{13}$/.test(value)) return false;
  const base = value.slice(1);
  let sum = 0;
  for (let i = 1; i <= 12; i++) {
    const digit = Number(base[12 - i]);
    sum += digit * (i % 2 === 1 ? 1 : 2);
  }
  return Number(value[0]) === 9 - (sum % 9);
}

// それだけで名称にならない語（末尾の数字を除いて完全一致したら不正）
const PLACEHOLDER_WORDS = new Set([
  "テスト", "てすと", "test", "testtest", "テストテスト", "テスト会社", "テスト企業", "テスト太郎", "テスト花子",
  "ダミー", "dummy", "サンプル", "sample", "見本", "hoge", "hogehoge", "fuga", "piyo", "foo", "bar", "foobar",
  "ほげ", "ほげほげ", "名無し", "ななし", "なし", "無し", "不明", "未定", "匿名", "none", "null", "undefined",
  "n/a", "xxx", "abcde", "abcdefg", "あいうえお", "アイウエオ", "いたずら", "admin", "guest",
]);

// キーボードの並び（先頭一致）
const KEYBOARD_RUNS = ["qwer", "asdf", "zxcv", "qaz", "wsx", "1qaz", "poiu", "lkjh"];

// 意味のない文字列か（名称・氏名・所在地の番地より前に共通で使う）
export function looksJunk(raw: string): boolean {
  const s = compact(raw);
  if (s === "") return true;
  if (!/\p{L}/u.test(s)) return true; // 数字・記号だけ
  if (/^(.)\1{2,}$/u.test(s)) return true; // 同じ文字の連続（あああ、aaaa）
  if (/^(.{2,3})\1{2,}$/u.test(s)) return true; // 短い並びの繰り返し（あいあいあい、abcabcabc）
  if (KEYBOARD_RUNS.some((k) => s.startsWith(k))) return true;
  if (PLACEHOLDER_WORDS.has(s.replace(/\d+$/, ""))) return true;
  return false;
}

// 疑わしい語を含むか（含むだけでは断定しない。「ソフトウェアテスト」を事業とする実在企業などがあるため）
function suspiciousWord(raw: string): string | null {
  const s = compact(raw);
  for (const w of ["テスト", "てすと", "ダミー", "サンプル", "いたずら", "ほげ"]) if (s.includes(w)) return w;
  // 英単語は単語単位で見る（latest・contest などの一部一致を除く）。空白は区切りとして残す
  const m = raw.normalize("NFKC").toLowerCase().match(/(?:^|[^a-z])(test|dummy|sample|hoge)(?:$|[^a-z])/);
  return m ? m[1] : null;
}

// 法人格（株式会社・合同会社・各種法人・組合、外国法人の表記）を含むか
const LEGAL_ENTITY_PATTERN =
  /会社|法人|組合|\(株\)|\(有\)|\(合\)|\(同\)|\(資\)|\(名\)|inc\.?$|corp\.?$|corporation$|co\.?,?ltd\.?$|ltd\.?$|limited$|llc\.?$|l\.l\.c\.?$|k\.k\.?$|gmbh$|pte\.?ltd\.?$/;

export function judgeCompanyValidity(input: CompanyValidityInput): CompanyValidity {
  const reasons: string[] = [];

  // ---- 企業名 ----
  const nameKey = compact(input.companyName);
  const core = normalizeCompanyName(input.companyName); // 法人格を除いた部分
  if (input.companyType === "CORPORATION" && !LEGAL_ENTITY_PATTERN.test(nameKey))
    return {
      level: "ng",
      field: "companyName",
      message: "法人の場合は、法人格（株式会社・合同会社など）を含む登記上の正式名称を入力してください",
    };
  if (looksJunk(core))
    return {
      level: "ng",
      field: "companyName",
      message:
        input.companyType === "CORPORATION"
          ? "企業名を確認してください。登記上の正式名称を入力してください"
          : "屋号・事業者名を確認してください。実際に使用している屋号または事業者名を入力してください",
    };
  const nameWord = suspiciousWord(input.companyName);
  if (nameWord) reasons.push(`企業名に「${nameWord}」を含む`);

  // ---- 法人番号（法人は必須。検査用数字まで検証。登録情報との照合は judgeRegistryMatch）----
  if (input.corporateNumber && !isValidCorporateNumber(input.corporateNumber))
    return {
      level: "ng",
      field: "corporateNumber",
      message:
        "法人番号が正しくありません。国税庁の法人番号公表サイトで13桁の番号を確認してください",
    };

  // ---- 所在地（都道府県＋市区町村＋番地）----
  const addr = compact(input.address);
  const pref = registryJurisdiction(input.address);
  const rest = pref ? addr.slice(addr.indexOf(pref) + pref.length) : addr;
  const hasCity = /[市区町村郡]/.test(rest);
  const hasNumber = /\d|[一二三四五六七八九十]/.test(rest);
  const repeated = /(\p{L})\1{2,}/u.test(rest); // 同じ文字が3つ以上続く地名はない（あああ区 等）
  if (!hasCity || !hasNumber || repeated)
    return {
      level: "ng",
      field: "address",
      message: "所在地は市区町村・番地まで正しく入力してください（例: 東京都台東区上野1-1-1）",
    };

  const addrWord = suspiciousWord(rest);
  if (addrWord) reasons.push(`所在地に「${addrWord}」を含む`);

  // ---- 代表者氏名 ----
  const owner = compact(input.ownerName);
  if (owner.length < 2 || /\d/.test(owner) || looksJunk(owner))
    return { level: "ng", field: "ownerName", message: "代表者氏名を確認してください。実名をフルネームで入力してください" };
  const ownerWord = suspiciousWord(input.ownerName);
  if (ownerWord) reasons.push(`代表者氏名に「${ownerWord}」を含む`);

  return reasons.length > 0 ? { level: "review", reasons } : { level: "ok" };
}

// ---- 法人番号の登録情報（国税庁）との照合 ----
// record は法人番号で照会した結果（見つからなければ null）。
// - 番号が存在しない・閉鎖登記済み・商号が一致しない → ng（入力の修正を求める）
// - 本店所在地の都道府県が入力と異なる → review（登記上の本店と実際の事業所が違う企業があるため、運営の確認待ち）
export type RegistryMatch =
  | { level: "ng"; field: "corporateNumber" | "companyName"; message: string }
  | { level: "review"; reasons: string[] }
  | { level: "ok" };

// 照合用の商号: 法人格・空白・全半角に加え、異体字と長音・中黒のゆれを吸収する
function registryNameKey(name: string): string {
  return normalizeCompanyName(name)
    .replace(/[髙]/g, "高")
    .replace(/[﨑]/g, "崎")
    .replace(/[濵濱]/g, "浜")
    .replace(/[德]/g, "徳")
    .replace(/[邊邉]/g, "辺")
    .replace(/[齋齊斎]/g, "斉")
    .replace(/[澤]/g, "沢")
    .replace(/[廣]/g, "広")
    .replace(/ヴ/g, "ブ")
    .replace(/[・･.,，、\-‐‑–—―ーｰ−]/g, "");
}

export function judgeRegistryMatch(
  input: { companyName: string; address: string },
  record: RegistryRecord | null
): RegistryMatch {
  if (!record)
    return {
      level: "ng",
      field: "corporateNumber",
      message: "入力された法人番号は国税庁の法人番号公表サイトに登録がありません。番号を確認してください",
    };
  if (record.closed)
    return {
      level: "ng",
      field: "corporateNumber",
      message: "入力された法人番号の法人は閉鎖登記されているため登録できません。番号を確認してください",
    };
  if (registryNameKey(input.companyName) !== registryNameKey(record.name))
    return {
      level: "ng",
      field: "companyName",
      // 登記上の商号は公表情報のため、修正しやすいよう表示する
      message: `企業名が法人番号の登録情報と一致しません（登録されている名称: ${record.name}）。法人番号と企業名を確認してください`,
    };
  const inputPref = registryJurisdiction(input.address);
  if (record.prefecture && inputPref && record.prefecture !== inputPref)
    return {
      level: "review",
      reasons: [`所在地の都道府県（${inputPref}）が法人番号の登録情報（${record.prefecture}）と異なる`],
    };
  return { level: "ok" };
}
