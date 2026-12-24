// 新着メール（基本版にも提供。2026-12-24 郭指示）の純粋ロジック: 配信日・配信時刻の判定とメール本文
import { describe, expect, it } from "vitest";
import {
  isDeliveryDay,
  isDigestDue,
  isNewArrivalMailStarted,
  isNewArrivalNoticeActive,
  previousDeliveryStart,
  formatStartDateJa,
} from "@/lib/new-arrival-mail";
import { alertMailFooter, buildNewArrivalMail, MAX_DIGEST_ITEMS, type ProjectLine } from "@/server/alerts/mail-text";

const jst = (s: string) => new Date(`${s}+09:00`);

describe("配信日の判定", () => {
  it("平日は配信日、土日・祝日・年末年始は配信しない", () => {
    expect(isDeliveryDay(jst("2027-01-13T08:30:00"))).toBe(true); // 水
    expect(isDeliveryDay(jst("2027-01-16T08:30:00"))).toBe(false); // 土
    expect(isDeliveryDay(jst("2027-01-17T08:30:00"))).toBe(false); // 日
    expect(isDeliveryDay(jst("2027-01-11T08:30:00"))).toBe(false); // 成人の日
    expect(isDeliveryDay(jst("2027-03-22T08:30:00"))).toBe(false); // 振替休日
    expect(isDeliveryDay(jst("2026-12-29T08:30:00"))).toBe(false); // 年末
    expect(isDeliveryDay(jst("2027-01-01T08:30:00"))).toBe(false);
    expect(isDeliveryDay(jst("2026-12-28T08:30:00"))).toBe(true);
    expect(isDeliveryDay(jst("2027-01-04T08:30:00"))).toBe(true);
  });

  it("JST の日付で判定する（UTC では前日でも JST の平日なら配信日）", () => {
    // 2027-01-17(日) 23:30 UTC = 2027-01-18(月) 08:30 JST
    expect(isDeliveryDay(new Date("2027-01-17T23:30:00Z"))).toBe(true);
  });
});

describe("配信時刻の判定", () => {
  it("配信日の 8〜11時台（JST）で、その日まだ評価していなければ配信する", () => {
    expect(isDigestDue(jst("2027-01-13T07:59:00"), null)).toBe(false);
    expect(isDigestDue(jst("2027-01-13T08:00:00"), null)).toBe(true);
    expect(isDigestDue(jst("2027-01-13T11:59:00"), null)).toBe(true);
    expect(isDigestDue(jst("2027-01-13T12:00:00"), null)).toBe(false);
    expect(isDigestDue(jst("2027-01-16T08:30:00"), null)).toBe(false); // 土
  });

  it("同じ日（JST）に評価済みなら配信しない。前日の評価なら配信する", () => {
    expect(isDigestDue(jst("2027-01-13T08:15:00"), jst("2027-01-13T08:00:00"))).toBe(false);
    expect(isDigestDue(jst("2027-01-13T08:15:00"), jst("2027-01-12T08:00:00"))).toBe(true);
  });

  it("直前の配信日の 8:00（JST）を返す。月曜は金曜、年始は年末の最終配信日", () => {
    expect(previousDeliveryStart(jst("2027-01-13T08:30:00")).toISOString()).toBe(jst("2027-01-12T08:00:00").toISOString());
    expect(previousDeliveryStart(jst("2027-01-18T08:30:00")).toISOString()).toBe(jst("2027-01-15T08:00:00").toISOString());
    expect(previousDeliveryStart(jst("2027-01-04T08:30:00")).toISOString()).toBe(jst("2026-12-28T08:00:00").toISOString());
  });
});

describe("開始日とお知らせ", () => {
  it("開始日（JST）以降だけ配信する。未設定・不正な値は配信しない", () => {
    expect(isNewArrivalMailStarted(jst("2027-01-11T23:59:00"), "2027-01-12")).toBe(false);
    expect(isNewArrivalMailStarted(jst("2027-01-12T00:00:00"), "2027-01-12")).toBe(true);
    expect(isNewArrivalMailStarted(jst("2027-01-12T00:00:00"), undefined)).toBe(false);
    expect(isNewArrivalMailStarted(jst("2027-01-12T00:00:00"), "")).toBe(false);
    expect(isNewArrivalMailStarted(jst("2027-01-12T00:00:00"), "1")).toBe(false);
  });

  it("お知らせは開始日の設定後から開始14日後まで表示する", () => {
    expect(isNewArrivalNoticeActive(jst("2026-12-25T10:00:00"), "2027-01-12")).toBe(true);
    expect(isNewArrivalNoticeActive(jst("2027-01-26T10:00:00"), "2027-01-12")).toBe(true);
    expect(isNewArrivalNoticeActive(jst("2027-01-27T10:00:00"), "2027-01-12")).toBe(false);
    expect(isNewArrivalNoticeActive(jst("2026-12-25T10:00:00"), undefined)).toBe(false);
    expect(formatStartDateJa("2027-01-12")).toBe("2027年1月12日");
  });
});

const project = (i: number): ProjectLine => ({
  id: `p${i}`,
  code: `P00000${i}`,
  name: `案件${i}`,
  rateMaxYen: 850_000,
  locationCity: "港区",
  startDate: "2027-02-01T00:00:00.000Z",
  requiredSkills: [{ name: "Java" }],
});

describe("メール本文", () => {
  it("フッターに配信停止の方法と免責事項を、この順で入れる", () => {
    const f = alertMailFooter({ baseUrl: "https://x.test", reason: "理由", stopLines: ["・停止: https://x.test/stop"] });
    expect(f.indexOf("■ 配信停止の方法")).toBeGreaterThan(-1);
    expect(f.indexOf("■ 免責事項")).toBeGreaterThan(f.indexOf("■ 配信停止の方法"));
    expect(f).toContain("・停止: https://x.test/stop");
    expect(f).toContain("正確性・最新性・成約を保証しません");
    expect(f).toContain("募集終了・条件変更");
    expect(f).toContain("採否・契約の判断は当事者間");
    expect(f).toContain("再転載");
    expect(f).toContain("https://x.test/support");
  });

  it("案件と人材を1通にまとめ、各10件を超えた分は件数だけ示す", () => {
    const mail = buildNewArrivalMail({
      userName: "山田",
      baseUrl: "https://x.test",
      stopUrl: "https://x.test/alerts/stop?token=t",
      projects: { items: Array.from({ length: 12 }, (_, i) => project(i)), condition: "条件なし（すべて）", searchUrl: "https://x.test/projects" },
      engineers: {
        items: [{ id: "e1", code: "E000001", rateBand: "70〜80万円", skills: [{ name: "React" }], availableFrom: null }],
        condition: "スキル: React",
        searchUrl: "https://x.test/engineers?skills=React",
      },
    });
    expect(mail.subject).toBe("【SES DirectMatch】新着のお知らせ（案件12件・人材1件）");
    expect(mail.body).toContain("山田 様");
    expect(mail.body).toContain("■ 新着案件 12件（条件: 条件なし（すべて））");
    expect(mail.body).toContain(`…ほか ${12 - MAX_DIGEST_ITEMS} 件`);
    expect(mail.body).toContain("案件9");
    expect(mail.body).not.toContain("案件10");
    expect(mail.body).toContain("■ 新着人材 1件（条件: スキル: React）");
    expect(mail.body).toContain("E000001 単価帯 70〜80万円");
    expect(mail.body).toContain("稼働可能 即日");
    expect(mail.body).toContain("https://x.test/projects/p0");
    expect(mail.body).toContain("https://x.test/company/alerts");
    expect(mail.body).toContain("ワンクリックで停止: https://x.test/alerts/stop?token=t");
    expect(mail.body).toContain("■ 免責事項");
  });

  it("新着がない種別の見出しは出さない", () => {
    const mail = buildNewArrivalMail({
      userName: "山田",
      baseUrl: "https://x.test",
      stopUrl: "s",
      projects: { items: [project(1)], condition: "c", searchUrl: "u" },
      engineers: { items: [], condition: "c", searchUrl: "u" },
    });
    expect(mail.subject).toBe("【SES DirectMatch】新着のお知らせ（案件1件）");
    expect(mail.body).not.toContain("新着人材");
  });
});
