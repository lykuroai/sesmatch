// Web 会議の利用時間制限（2026-11-09 郭指示）: 基本版は1回40分、PRO は無制限。純粋ロジック
import { describe, expect, it } from "vitest";
import { FREE_MEETING_LIMIT_MINUTES, FREE_MEETING_LIMIT_MS, cooldownMessage, limitedJwtTtlSec, meetingSession } from "@/lib/meeting-limit";

describe("meeting-limit", () => {
  const now = new Date("2026-11-09T05:00:00Z");
  it("PRO は常に無制限", () => {
    expect(meetingSession(null, true, now)).toEqual({ kind: "UNLIMITED" });
    expect(meetingSession(new Date("2026-11-09T01:00:00Z"), true, now)).toEqual({ kind: "UNLIMITED" });
  });
  it("基本版: 未開始なら今から40分、開始済みなら開始から40分、40分を過ぎたら10分の再開待ちを経て再開可能", () => {
    expect(FREE_MEETING_LIMIT_MINUTES).toBe(40);
    expect(meetingSession(null, false, now)).toEqual({ kind: "NEW", endsAt: new Date(now.getTime() + FREE_MEETING_LIMIT_MS) });
    const started = new Date(now.getTime() - 39 * 60_000);
    expect(meetingSession(started, false, now)).toEqual({ kind: "ACTIVE", endsAt: new Date(started.getTime() + FREE_MEETING_LIMIT_MS) });
    // 境界: ちょうど40分で終了 → 10分間は再開待ち → 50分以降は再開可能
    const at40 = new Date(now.getTime() - 40 * 60_000);
    expect(meetingSession(at40, false, now)).toEqual({ kind: "COOLDOWN", resumeAt: new Date(at40.getTime() + 50 * 60_000) });
    expect(meetingSession(new Date(now.getTime() - 49 * 60_000), false, now).kind).toBe("COOLDOWN");
    expect(meetingSession(new Date(now.getTime() - 50 * 60_000), false, now)).toEqual({ kind: "ENDED" });
    expect(meetingSession(new Date(now.getTime() - 3 * 3600_000), false, now)).toEqual({ kind: "ENDED" });
    expect(cooldownMessage(new Date(now.getTime() + 7 * 60_000 + 1), now)).toContain("あと約8分");
  });
  it("制限付き JWT の有効秒数は終了時刻＋60秒、最低60秒", () => {
    expect(limitedJwtTtlSec(new Date(now.getTime() + 10 * 60_000), now)).toBe(660);
    expect(limitedJwtTtlSec(new Date(now.getTime() - 60_000), now)).toBe(60);
  });
});
