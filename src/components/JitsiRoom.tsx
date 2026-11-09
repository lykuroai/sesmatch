"use client";

// Jitsi Meet をコンソール内に埋め込む（PRO版仕様書 §4.8）。external_api.js を自前ドメインから読み込み、JWT で入室する。
// 録画・文字起こしは行わない。離脱時に API を破棄する
// 2026-11-09 郭指示: 基本版が主催する会議は1回40分。limitEndsAt が渡されたら残り時間を表示し、終了時刻で自動退出する
// （サーバー側も終了後の参加 JWT 発行を拒否する。src/lib/meeting-limit.ts）
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { FREE_MEETING_COOLDOWN_MINUTES, FREE_MEETING_COOLDOWN_MS, FREE_MEETING_LIMIT_MINUTES } from "@/lib/meeting-limit";

type JitsiApi = { dispose: () => void; addListener: (ev: string, cb: () => void) => void; executeCommand: (cmd: string, ...args: unknown[]) => void };
type JitsiCtor = new (domain: string, opts: Record<string, unknown>) => JitsiApi;

const WARN_MS = 5 * 60 * 1000;

function fmtRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function JitsiRoom({
  domain,
  room,
  token,
  onLeave,
  limitEndsAt = null,
  pricingLink = true,
}: {
  domain: string;
  room: string;
  token: string;
  onLeave?: () => void;
  limitEndsAt?: string | null; // 基本版の終了時刻（ISO）。null なら無制限
  pricingLink?: boolean; // 終了時に料金ページへの案内を出すか（ゲストには出さない）
}) {
  const ref = useRef<HTMLDivElement>(null);
  const apiRef = useRef<JitsiApi | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(limitEndsAt ? new Date(limitEndsAt).getTime() - Date.now() : null);
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const start = () => {
      if (cancelled || !ref.current) return;
      const Ctor = (window as unknown as { JitsiMeetExternalAPI?: JitsiCtor }).JitsiMeetExternalAPI;
      if (!Ctor) return setError("会議コンポーネントを読み込めませんでした");
      const api = new Ctor(domain, {
        roomName: room,
        jwt: token,
        parentNode: ref.current,
        width: "100%",
        height: "100%",
        lang: "ja",
        configOverwrite: { prejoinConfig: { enabled: true }, disableDeepLinking: true, fileRecordingsEnabled: false, liveStreamingEnabled: false },
        interfaceConfigOverwrite: { SHOW_JITSI_WATERMARK: false, TOOLBAR_BUTTONS: ["microphone", "camera", "desktop", "chat", "participants-pane", "tileview", "hangup", "settings"] },
      });
      apiRef.current = api;
      api.addListener("videoConferenceLeft", () => onLeave?.());
    };
    const existing = document.querySelector<HTMLScriptElement>(`script[data-jitsi="${domain}"]`);
    if (existing && (window as unknown as { JitsiMeetExternalAPI?: unknown }).JitsiMeetExternalAPI) start();
    else {
      const s = existing ?? document.createElement("script");
      if (!existing) {
        s.src = `https://${domain}/external_api.js`;
        s.async = true;
        s.dataset.jitsi = domain;
        document.body.appendChild(s);
      }
      s.addEventListener("load", start);
      s.addEventListener("error", () => setError("会議サーバーに接続できません。外部の会議ツールをご利用ください"));
    }
    return () => {
      cancelled = true;
      apiRef.current?.dispose();
      apiRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [domain, room, token]);

  // 基本版の残り時間。0 になったら退出（hangup）して終了表示に切り替える
  useEffect(() => {
    if (!limitEndsAt) return;
    const endsAt = new Date(limitEndsAt).getTime();
    const tick = () => {
      const left = endsAt - Date.now();
      setRemaining(left);
      if (left <= 0) {
        setEnded(true);
        try {
          apiRef.current?.executeCommand("hangup");
        } catch {
          /* 既に離脱済み */
        }
        apiRef.current?.dispose();
        apiRef.current = null;
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [limitEndsAt]);

  if (ended) {
    const resumeAt = limitEndsAt ? new Date(new Date(limitEndsAt).getTime() + FREE_MEETING_COOLDOWN_MS) : null;
    return (
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-6 text-sm text-stone-800">
        <p className="font-bold">基本版の上限（{FREE_MEETING_LIMIT_MINUTES}分）に達したため、会議を終了しました。</p>
        <p className="mt-2 text-stone-600">
          終了から{FREE_MEETING_COOLDOWN_MINUTES}分後
          {resumeAt && <>（{resumeAt.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })} 以降）</>}
          に、主催企業の担当者が「参加」から再開できます（新しい会議室で続きます。参加用の URL はそのまま使えます）。
        </p>
        {pricingLink && (
          <p className="mt-2 text-stone-600">
            PRO 版では時間無制限で利用できます。
            <Link href="/pricing" target="_blank" className="ml-1 text-orange-800 hover:underline">料金・機能比較</Link>
          </p>
        )}
      </div>
    );
  }
  const warn = remaining != null && remaining <= WARN_MS;
  return (
    <div>
      {remaining != null && (
        <p className={`mb-2 rounded px-3 py-1.5 text-xs ${warn ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>
          基本版のため、この会議は開始から{FREE_MEETING_LIMIT_MINUTES}分で自動終了します。残り <span className="font-mono font-medium">{fmtRemaining(remaining)}</span>
          {warn && "（まもなく終了します）"}
        </p>
      )}
      <div className="h-[70vh] min-h-[480px] w-full overflow-hidden rounded-xl border border-stone-200 bg-stone-900">
        {error ? <p className="p-6 text-sm text-white">{error}</p> : <div ref={ref} className="h-full w-full" />}
      </div>
    </div>
  );
}
