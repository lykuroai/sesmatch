// 新着メール・保存検索アラートの本文（純粋関数、テスト対象）。
//
// - 掲載内容は Level 1 の範囲のみ（人材の氏名・実額単価・年代は載せない。2026-12-24 郭指示で年代は不要）
// - 掲載企業名は呼び出し側が渡した partnerCompanyName（基本版は取引先登録済みのみ、PRO は全他社）
// - 末尾に「配信停止の方法」と「免責事項」を必ず付ける（2026-12-24 郭指示。PRO の保存検索アラートも同じ）

export const MAX_DIGEST_ITEMS = 10; // 新着メール: 案件・人材それぞれの掲載上限
export const OPERATOR_NAME = "株式会社ｅビジネスソリューション";

export type ProjectLine = {
  id: string;
  code: string;
  name: string;
  partnerCompanyName?: string | null;
  rateMaxYen: number;
  locationCity?: string | null;
  startDate: Date | string;
  requiredSkills: { name: string }[];
};

export type EngineerLine = {
  id: string;
  code: string;
  partnerCompanyName?: string | null;
  rateBand: string;
  skills: { name: string }[];
  availableFrom?: Date | string | null;
};

const ymd = (d: Date | string) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);

export function projectLine(p: ProjectLine, baseUrl: string): string {
  return (
    `・${p.code} ${p.name}${p.partnerCompanyName ? `（${p.partnerCompanyName}）` : ""}\n` +
    `  単価上限 ${Math.floor(p.rateMaxYen / 10_000)}万円 / ${p.locationCity ?? "勤務地未定"} / 開始 ${ymd(p.startDate)}\n` +
    `  必須: ${p.requiredSkills.map((x) => x.name).join("・") || "-"}\n` +
    `  ${baseUrl}/projects/${p.id}`
  );
}

export function engineerLine(e: EngineerLine, baseUrl: string): string {
  return (
    `・${e.code}${e.partnerCompanyName ? `（${e.partnerCompanyName}）` : ""} 単価帯 ${e.rateBand}\n` +
    `  スキル: ${e.skills.slice(0, 8).map((x) => x.name).join("・") || "-"} / 稼働可能 ${e.availableFrom ? ymd(e.availableFrom) : "即日"}\n` +
    `  ${baseUrl}/engineers/${e.id}`
  );
}

// 末尾の共通フッター: 配信停止の方法 → 免責事項 → 運営者
export function alertMailFooter(input: {
  baseUrl: string;
  reason: string; // このメールが届く理由（1文）
  stopLines: string[]; // 停止・変更の方法（「・」付きの行）
  proNote?: string; // PRO 版の案内（基本版向けの新着メールのみ）
}): string {
  return [
    "──────────────────────────",
    ...(input.proNote ? [input.proNote, ""] : []),
    "■ 配信停止の方法",
    input.reason,
    ...input.stopLines,
    "このメールは送信専用です。返信いただいてもお答えできません。",
    "",
    "■ 免責事項",
    "・掲載内容は各掲載企業が登録した情報に基づくもので、当社はその正確性・最新性・成約を保証しません。",
    "・配信時点の情報のため、募集終了・条件変更となっている場合があります。最新の内容は各詳細画面でご確認ください。",
    "・本メールは条件に合う情報の機械的な抽出結果であり、採否・契約の判断は当事者間で行ってください。",
    "・案件情報・人材情報の再転載、および無承認の再仲介は利用規約で禁止されています。本メールの内容を第三者へ転送・再掲載しないでください。",
    "",
    `SES DirectMatch（運営: ${OPERATOR_NAME}）`,
    `お問合せ: ${input.baseUrl}/support`,
    "──────────────────────────",
  ].join("\n");
}

function section(kindLabel: string, total: number, lines: string[], condition: string, searchUrl: string): string {
  const more = total > lines.length ? `\n\n…ほか ${total - lines.length} 件` : "";
  return `■ 新着${kindLabel} ${total}件（条件: ${condition}）\n\n${lines.join("\n\n")}${more}\n\n検索画面で確認する: ${searchUrl}`;
}

// 新着メール（1日1回、案件と人材を1通にまとめる）
export function buildNewArrivalMail(input: {
  userName: string;
  baseUrl: string;
  stopUrl: string;
  projects?: { items: ProjectLine[]; condition: string; searchUrl: string };
  engineers?: { items: EngineerLine[]; condition: string; searchUrl: string };
}): { subject: string; body: string } {
  const p = input.projects?.items ?? [];
  const e = input.engineers?.items ?? [];
  const counts = [p.length > 0 ? `案件${p.length}件` : "", e.length > 0 ? `人材${e.length}件` : ""].filter(Boolean).join("・");
  const sections: string[] = [];
  if (input.projects && p.length > 0)
    sections.push(
      section("案件", p.length, p.slice(0, MAX_DIGEST_ITEMS).map((x) => projectLine(x, input.baseUrl)), input.projects.condition, input.projects.searchUrl)
    );
  if (input.engineers && e.length > 0)
    sections.push(
      section("人材", e.length, e.slice(0, MAX_DIGEST_ITEMS).map((x) => engineerLine(x, input.baseUrl)), input.engineers.condition, input.engineers.searchUrl)
    );
  const footer = alertMailFooter({
    baseUrl: input.baseUrl,
    reason: "このメールは、SES DirectMatch にご登録の担当者の方へ、平日1日1回お送りしています。",
    stopLines: [
      `・条件の変更・停止: ${input.baseUrl}/company/alerts`,
      "  （ログイン後、「新着メール」を OFF にすると翌配信日から届きません）",
      `・ワンクリックで停止: ${input.stopUrl}`,
    ],
    proNote: `新着の即時通知・条件10件の保存・掲載企業名の表示は PRO 版でご利用いただけます: ${input.baseUrl}/pricing`,
  });
  return {
    subject: `【SES DirectMatch】新着のお知らせ（${counts}）`,
    body: `${input.userName} 様

新しく公開された案件・人材をお知らせします。

${sections.join("\n\n\n")}

${footer}`,
  };
}
