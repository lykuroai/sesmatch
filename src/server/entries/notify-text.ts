// 商談申込みの受信通知メールに載せる相手対象の情報（純粋関数。2026-11-10 郭指示）
// - 案件への提案（PROPOSAL）: 案件を持つ担当者へ「提案された人材」の Level 1 情報
// - 人材への提案（SCOUT）: 人材を持つ担当者へ「対象案件」の情報
// 双方承認前のため Level 2 情報（氏名・実額単価・企業名・国籍）は含めない（§10, §20.3）。
import { AFFILIATION_LABELS, REMOTE_LEVEL_LABELS, ageBandLabel, rateBand } from "@/lib/constants";

export type EngineerForNotify = {
  code: string;
  ageBand: number;
  affiliationType: string;
  residenceCity: string | null;
  availableFrom: Date | null;
  availabilityRate: number;
  desiredRateYen: number;
  maxOnsiteDaysPerWeek: number | null;
  remotePreference: string;
  travelOk: boolean;
  summary: string;
  processes: string[];
  roles: string[];
  industries: string[];
  skills: { name: string; months: number }[];
};

export type ProjectForNotify = {
  code: string;
  name: string;
  anonymousSummary: string;
  industry: string | null;
  headcount: number;
  startDate: Date;
  endDate: Date | null;
  longTerm: boolean;
  locationCity: string | null;
  onsiteDaysPerWeek: number;
  remoteLevel: string;
  rateMinYen: number | null;
  rateMaxYen: number;
  contractType: string;
  processes: string[];
  skills: { name: string; required: boolean; minMonths: number | null }[];
};

const MAX_SKILLS = 12;
const MAX_SUMMARY = 400;

const dateJst = (d: Date) => d.toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo" });
const man = (yen: number) => `${Math.floor(yen / 10_000).toLocaleString()}万円`;
const years = (months: number) => (months >= 12 ? `${Math.floor(months / 12)}年` : `${months}か月`);
const clip = (s: string) => (s.length > MAX_SUMMARY ? `${s.slice(0, MAX_SUMMARY)}…` : s);
const joinOr = (xs: string[], empty = "-") => (xs.length > 0 ? xs.join("、") : empty);

export function engineerNotifyText(e: EngineerForNotify): string {
  const onsite = [
    REMOTE_LEVEL_LABELS[e.remotePreference] ?? e.remotePreference,
    e.maxOnsiteDaysPerWeek != null ? `最大出社 週${e.maxOnsiteDaysPerWeek}日` : null,
    e.travelOk ? "出張可" : null,
  ]
    .filter(Boolean)
    .join("／");
  const skills = [...e.skills]
    .sort((a, b) => b.months - a.months)
    .slice(0, MAX_SKILLS)
    .map((s) => `${s.name}（${years(s.months)}）`);
  const lines = [
    "■ 提案された人材の情報（匿名・Level 1）",
    `人材ID: ${e.code}`,
    `年代: ${ageBandLabel(e.ageBand)}`,
    `所属区分: ${AFFILIATION_LABELS[e.affiliationType] ?? e.affiliationType}`,
    `希望単価帯: ${rateBand(e.desiredRateYen)}`,
    `稼働可能日: ${e.availableFrom ? dateJst(e.availableFrom) : "応相談"}（稼働率 ${e.availabilityRate}%）`,
    `居住エリア: ${e.residenceCity ?? "-"}`,
    `出社条件: ${onsite}`,
    `技術・経験: ${joinOr(skills)}${e.skills.length > MAX_SKILLS ? ` ほか${e.skills.length - MAX_SKILLS}件` : ""}`,
    `工程: ${joinOr(e.processes)}`,
    `役割: ${joinOr(e.roles)}`,
    `業種: ${joinOr(e.industries)}`,
  ];
  if (e.summary.trim()) lines.push("概要:", clip(e.summary.trim()));
  return lines.join("\n");
}

export function projectNotifyText(p: ProjectForNotify): string {
  const required = p.skills.filter((s) => s.required).map((s) => (s.minMonths ? `${s.name}（${years(s.minMonths)}以上）` : s.name));
  const preferred = p.skills.filter((s) => !s.required).map((s) => s.name);
  const period = p.longTerm ? "長期" : p.endDate ? `〜${dateJst(p.endDate)}` : "未定";
  const rate = p.rateMinYen ? `${man(p.rateMinYen)}〜${man(p.rateMaxYen)}` : `上限 ${man(p.rateMaxYen)}`;
  const lines = [
    "■ 対象案件の情報",
    `案件ID: ${p.code}`,
    `案件名: ${p.name}`,
    `業種: ${p.industry ?? "-"}`,
    `開始日: ${dateJst(p.startDate)}（期間: ${period}）`,
    `勤務地: ${p.locationCity ?? "応相談"}`,
    `出社/在宅: ${REMOTE_LEVEL_LABELS[p.remoteLevel] ?? p.remoteLevel}（出社 週${p.onsiteDaysPerWeek}日）`,
    `単価: ${rate}`,
    `契約形態: ${p.contractType}`,
    `募集人数: ${p.headcount}名`,
    `必須スキル: ${joinOr(required)}`,
    `尚可スキル: ${joinOr(preferred)}`,
    `工程: ${joinOr(p.processes)}`,
  ];
  if (p.anonymousSummary.trim()) lines.push("概要:", clip(p.anonymousSummary.trim()));
  return lines.join("\n");
}
