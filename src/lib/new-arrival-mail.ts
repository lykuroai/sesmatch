// 新着メール（基本版にも提供。2026-12-24 郭指示）の配信日・配信時刻の判定。純粋関数（テスト対象）。
//
// - 配信は平日（土日・祝日・年末年始 12/29〜1/3 を除く）の 8〜11時台（JST）に1日1回。
//   8時台に動けなかった場合（再起動等）も午前中なら送る
// - 休日分は翌営業日の配信にまとめる（評価カーソルで前回配信以降を拾う）
// - 開始日は環境変数 NEW_ARRIVAL_MAIL_START（YYYY-MM-DD、JST）。未設定の間は配信しない
// クライアントからも import できるよう Node 固有 API を使わない

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const DELIVERY_HOUR_FROM = 8; // JST
export const DELIVERY_HOUR_TO = 12; // この時刻より前まで

// 国民の祝日・振替休日（内閣府公表）。毎年、翌年分を追記すること
export const JP_HOLIDAYS: ReadonlySet<string> = new Set([
  // 2026
  "2026-01-01", "2026-01-12", "2026-02-11", "2026-02-23", "2026-03-20", "2026-04-29",
  "2026-05-03", "2026-05-04", "2026-05-05", "2026-05-06", "2026-07-20", "2026-08-11",
  "2026-09-21", "2026-09-22", "2026-09-23", "2026-10-12", "2026-11-03", "2026-11-23",
  // 2027
  "2027-01-01", "2027-01-11", "2027-02-11", "2027-02-23", "2027-03-21", "2027-03-22",
  "2027-04-29", "2027-05-03", "2027-05-04", "2027-05-05", "2027-07-19", "2027-08-11",
  "2027-09-20", "2027-09-23", "2027-10-11", "2027-11-03", "2027-11-23",
]);

const jst = (d: Date) => new Date(d.getTime() + JST_OFFSET_MS);
export const jstDateKey = (d: Date): string => jst(d).toISOString().slice(0, 10);
export const jstHour = (d: Date): number => jst(d).getUTCHours();

// 配信日（平日）か。土日・祝日・年末年始（12/29〜1/3）は配信しない
export function isDeliveryDay(now: Date): boolean {
  const j = jst(now);
  const dow = j.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  const key = j.toISOString().slice(0, 10);
  if (JP_HOLIDAYS.has(key)) return false;
  const md = key.slice(5);
  if (md >= "12-29" || md <= "01-03") return false;
  return true;
}

// 開始日（JST）以降か。start が空・不正なら false
export function isNewArrivalMailStarted(now: Date, start: string | undefined | null): boolean {
  if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return false;
  return jstDateKey(now) >= start;
}

// 今回の実行で配信すべきか: 配信日の配信時間帯で、その日（JST）にまだ評価していない
export function isDigestDue(now: Date, lastEvaluatedAt: Date | null): boolean {
  if (!isDeliveryDay(now)) return false;
  const h = jstHour(now);
  if (h < DELIVERY_HOUR_FROM || h >= DELIVERY_HOUR_TO) return false;
  return !lastEvaluatedAt || jstDateKey(lastEvaluatedAt) !== jstDateKey(now);
}

// 直前の配信日の配信開始時刻（JST 8:00）。評価カーソルが無い担当者の初回の基準
export function previousDeliveryStart(now: Date): Date {
  const todayStartJst = Date.parse(`${jstDateKey(now)}T00:00:00+09:00`);
  for (let i = 1; i <= 14; i++) {
    const day = new Date(todayStartJst - i * 86_400_000);
    if (isDeliveryDay(day)) return new Date(day.getTime() + DELIVERY_HOUR_FROM * 3_600_000);
  }
  return new Date(now.getTime() - 86_400_000);
}

// ホーム「お知らせ」欄の表示期間: 開始日が設定されてから、開始日の14日後まで
export function isNewArrivalNoticeActive(now: Date, start: string | undefined | null): boolean {
  if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return false;
  const end = jstDateKey(new Date(Date.parse(`${start}T00:00:00+09:00`) + 14 * 86_400_000));
  return jstDateKey(now) <= end;
}

// 表示用（例: 2027年1月12日）
export function formatStartDateJa(start: string): string {
  const [y, m, d] = start.split("-").map(Number);
  return `${y}年${m}月${d}日`;
}
