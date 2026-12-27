// 携帯電話番号の純粋ロジック（個人事業者の新規登録時の SMS 認証。2026-12-27 郭指示）。
// クライアント（登録フォーム）からも import するため Node API を使わないこと

// 入力された携帯電話番号を国内表記の数字11桁（090/080/070/060 始まり）へ正規化する。携帯番号として不正なら null。
// 全角数字・ハイフン・空白・括弧、国番号付き（+81 90… / 81 90…）を受け付ける
export function normalizeJpMobile(input: string): string | null {
  const half = input.replace(/[０-９＋]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  const hasPlus = half.trim().startsWith("+");
  let digits = half.replace(/\D/g, "");
  if (hasPlus) {
    if (!digits.startsWith("81")) return null; // 国内の携帯番号のみ
    digits = digits.slice(2);
    if (!digits.startsWith("0")) digits = `0${digits}`;
  } else if (/^81[6-9]0\d{8}$/.test(digits)) {
    digits = `0${digits.slice(2)}`;
  }
  return /^0[6-9]0\d{8}$/.test(digits) ? digits : null;
}

// SMS 送信用の E.164 表記（+81…）。引数は正規化済みの番号
export function toE164Jp(normalized: string): string {
  return `+81${normalized.slice(1)}`;
}

// 表示用（090-1234-5678）。引数は正規化済みの番号
export function formatJpMobile(normalized: string): string {
  return `${normalized.slice(0, 3)}-${normalized.slice(3, 7)}-${normalized.slice(7)}`;
}

// ログ用（下4桁のみ残す）
export function maskJpMobile(normalized: string): string {
  return `${normalized.slice(0, 3)}-****-${normalized.slice(7)}`;
}
