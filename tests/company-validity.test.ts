import { describe, expect, it } from "vitest";
import {
  isValidCorporateNumber,
  judgeCompanyValidity,
  looksJunk,
} from "../src/server/services/company-validity";

const base = {
  companyName: "株式会社ライクロ",
  companyType: "CORPORATION" as const,
  address: "東京都江東区塩浜2-1-1",
  ownerName: "郭 太郎",
};

describe("isValidCorporateNumber", () => {
  it("検査用数字が一致する番号だけ通す", () => {
    expect(isValidCorporateNumber("7000012050002")).toBe(true); // 国税庁
    expect(isValidCorporateNumber("1000012050002")).toBe(false);
    expect(isValidCorporateNumber("1234567890123")).toBe(false);
    expect(isValidCorporateNumber("0000000000000")).toBe(false);
    expect(isValidCorporateNumber("700001205000")).toBe(false);
  });
});

describe("looksJunk", () => {
  it("意味のない文字列を検出する", () => {
    for (const s of ["", "あああ", "aaaa", "ａａａ", "1234", "---", "asdfgh", "qwerty", "テスト", "test01", "ＴＥＳＴ", "hoge", "あいあいあい", "abcabcabc", "サンプル", "不明"])
      expect(looksJunk(s), s).toBe(true);
  });
  it("通常の名称は検出しない", () => {
    for (const s of ["ライクロ", "山田 太郎", "ABC", "ナナ", "日本テスト技研", "王", "イーストビジネスソリューション"])
      expect(looksJunk(s), s).toBe(false);
  });
});

describe("judgeCompanyValidity", () => {
  it("正しい企業情報は ok", () => {
    expect(judgeCompanyValidity(base)).toEqual({ level: "ok" });
    expect(judgeCompanyValidity({ ...base, corporateNumber: "7000012050002" })).toEqual({ level: "ok" });
    expect(judgeCompanyValidity({ ...base, companyName: "㈱ＡＢＣ", address: "大阪府大阪市北区梅田一丁目1番1号" }).level).toBe("ok");
    expect(judgeCompanyValidity({ ...base, companyName: "Lykuro Inc." }).level).toBe("ok");
    expect(judgeCompanyValidity({ ...base, companyName: "一般社団法人IT推進協会" }).level).toBe("ok");
  });

  it("個人事業者は法人格なしの屋号でよい", () => {
    expect(judgeCompanyValidity({ ...base, companyType: "SOLE_PROPRIETOR", companyName: "山田システム開発" }).level).toBe("ok");
  });

  it("法人格のない法人名・意味のない企業名は ng", () => {
    for (const companyName of ["ライクロ", "株式会社あああ", "株式会社テスト", "test株式会社", "株式会社", "株式会社123", "合同会社asdf"]) {
      const r = judgeCompanyValidity({ ...base, companyName });
      expect(r.level, companyName).toBe("ng");
      if (r.level === "ng") expect(r.field).toBe("companyName");
    }
    const sole = judgeCompanyValidity({ ...base, companyType: "SOLE_PROPRIETOR", companyName: "てすと" });
    expect(sole.level).toBe("ng");
  });

  it("法人番号の検査用数字が合わなければ ng", () => {
    const r = judgeCompanyValidity({ ...base, corporateNumber: "1234567890123" });
    expect(r.level === "ng" && r.field).toBe("corporateNumber");
  });

  it("市区町村・番地のない所在地は ng", () => {
    for (const address of ["東京都", "東京都あああ", "東京都江東区", "東京都111", "東京都あああ区1-1"]) {
      const r = judgeCompanyValidity({ ...base, address });
      expect(r.level === "ng" && r.field, address).toBe("address");
    }
  });

  it("意味のない代表者氏名は ng", () => {
    for (const ownerName of ["あ", "あああ", "テスト", "test", "山田1", "テスト太郎", "名無し"]) {
      const r = judgeCompanyValidity({ ...base, ownerName });
      expect(r.level === "ng" && r.field, ownerName).toBe("ownerName");
    }
  });

  it("疑わしい語を含むだけの場合は review（運営の確認待ち）", () => {
    const r = judgeCompanyValidity({ ...base, companyName: "株式会社日本テスト技研" });
    expect(r.level).toBe("review");
    if (r.level === "review") expect(r.reasons[0]).toContain("テスト");
    expect(judgeCompanyValidity({ ...base, companyName: "Test Lab株式会社" }).level).toBe("review");
    expect(judgeCompanyValidity({ ...base, address: "東京都テスト区1-1" }).level).toBe("review");
    // 単語の一部（latest / contest）は対象外
    expect(judgeCompanyValidity({ ...base, companyName: "株式会社Latest" }).level).toBe("ok");
  });
});

import { judgeRegistryMatch } from "../src/server/services/company-validity";
import { parseRegistryXml } from "../src/server/services/houjin-bangou";

const registryXml = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><corporations><lastUpdateDate>2026-12-25</lastUpdateDate><count>${body ? 1 : 0}</count>${body}</corporations>`;
const corpXml = (o: { name: string; pref: string; closeDate?: string }) =>
  `<corporation><sequenceNumber>1</sequenceNumber><corporateNumber>7000012050002</corporateNumber><name>${o.name}</name><prefectureName>${o.pref}</prefectureName><cityName>江東区</cityName><streetNumber>塩浜２丁目１－１</streetNumber><closeDate>${o.closeDate ?? ""}</closeDate></corporation>`;

describe("parseRegistryXml", () => {
  it("法人情報を取り出し、該当なしは null", () => {
    expect(parseRegistryXml(registryXml(corpXml({ name: "株式会社A&amp;B", pref: "東京都" })))).toEqual({
      name: "株式会社A&B",
      prefecture: "東京都",
      city: "江東区",
      street: "塩浜２丁目１－１",
      closed: false,
    });
    expect(parseRegistryXml(registryXml(corpXml({ name: "株式会社A", pref: "東京都", closeDate: "2020-01-01" })))?.closed).toBe(true);
    expect(parseRegistryXml(registryXml(""))).toBeNull();
  });
});

describe("judgeRegistryMatch", () => {
  const rec = { name: "株式会社ライクロ", prefecture: "東京都", city: "江東区", street: "塩浜２丁目１－１", closed: false };
  const input = { companyName: "株式会社ライクロ", address: "東京都江東区塩浜2-1-1" };

  it("商号と都道府県が一致すれば ok（法人格の略記・全半角・異体字のゆれは同一視）", () => {
    expect(judgeRegistryMatch(input, rec)).toEqual({ level: "ok" });
    expect(judgeRegistryMatch({ ...input, companyName: "（株）ライクロ" }, rec).level).toBe("ok");
    expect(judgeRegistryMatch({ ...input, companyName: "ライクロ 株式会社" }, rec).level).toBe("ok");
    expect(judgeRegistryMatch({ ...input, companyName: "高橋システム株式会社" }, { ...rec, name: "髙橋システム株式会社" }).level).toBe("ok");
  });

  it("登録のない番号・閉鎖済みは ng（法人番号）", () => {
    const none = judgeRegistryMatch(input, null);
    expect(none.level === "ng" && none.field).toBe("corporateNumber");
    const closed = judgeRegistryMatch(input, { ...rec, closed: true });
    expect(closed.level === "ng" && closed.field).toBe("corporateNumber");
  });

  it("商号が一致しなければ ng（登録名称を案内）", () => {
    const r = judgeRegistryMatch({ ...input, companyName: "株式会社別会社" }, rec);
    expect(r.level === "ng" && r.field).toBe("companyName");
    if (r.level === "ng") expect(r.message).toContain("株式会社ライクロ");
  });

  it("都道府県が異なる場合は review（運営の確認待ち）", () => {
    const r = judgeRegistryMatch({ ...input, address: "大阪府大阪市北区梅田1-1-1" }, rec);
    expect(r.level).toBe("review");
  });
});
