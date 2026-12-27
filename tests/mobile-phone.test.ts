// 携帯電話番号の正規化（個人事業者の新規登録時の SMS 認証。2026-12-27 郭指示）
import { describe, expect, it } from "vitest";
import { formatJpMobile, maskJpMobile, normalizeJpMobile, toE164Jp } from "@/lib/mobile-phone";

describe("normalizeJpMobile", () => {
  it("ハイフン・空白・全角・国番号付きを数字11桁へ正規化する", () => {
    expect(normalizeJpMobile("09012345678")).toBe("09012345678");
    expect(normalizeJpMobile("090-1234-5678")).toBe("09012345678");
    expect(normalizeJpMobile(" 080 1234 5678 ")).toBe("08012345678");
    expect(normalizeJpMobile("０７０－１２３４－５６７８")).toBe("07012345678");
    expect(normalizeJpMobile("+81 90-1234-5678")).toBe("09012345678");
    expect(normalizeJpMobile("+81 (0)90 1234 5678")).toBe("09012345678");
    expect(normalizeJpMobile("819012345678")).toBe("09012345678");
    expect(normalizeJpMobile("＋８１９０１２３４５６７８")).toBe("09012345678");
  });

  it("携帯番号でないものは受け付けない", () => {
    for (const v of ["", "abc", "0312345678", "03-1234-5678", "0120-123-456", "050-1234-5678", "0901234567", "090123456789", "+1 202 555 0100", "+44 7911 123456"])
      expect(normalizeJpMobile(v), v).toBeNull();
  });
});

describe("表示・送信用の変換", () => {
  it("E.164・表示用・マスク", () => {
    expect(toE164Jp("09012345678")).toBe("+819012345678");
    expect(formatJpMobile("09012345678")).toBe("090-1234-5678");
    expect(maskJpMobile("09012345678")).toBe("090-****-5678");
  });
});
