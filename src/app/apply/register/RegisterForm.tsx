"use client";

// 企業申込の第2段階フォーム（/apply/register）。メールアドレスは第1段階で確認済みのため表示のみ（変更不可）。
// 残りの項目（企業形態・企業名・法人番号・所在地・代表者・パスワード・規約同意）を入力して申込を確定する。
// 個人事業者は携帯電話番号の SMS 認証（6桁の認証コード）を済ませないと申込めない（2026-12-27 郭指示）
import { useEffect, useState } from "react";
import Link from "next/link";
import { reportSignupConversion } from "@/lib/gtag";
import { inputClass as input, labelClass as label } from "@/app/apply/ApplyShell";
import { formatJpMobile, normalizeJpMobile } from "@/lib/mobile-phone";

type ApplyPayload = Record<string, unknown>;

// proSignupOpen: PRO 版の自己申込の受付中か（規約の適用開始日 2026-12-04 以降。サーバー側で JST 判定）
export default function RegisterForm({ token, email, proSignupOpen }: { token: string; email: string; proSignupOpen: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [tokenInvalid, setTokenInvalid] = useState(false);
  const [done, setDone] = useState<null | { planRequested: boolean; trialStarted: boolean; pendingReview: boolean }>(null);
  const [plan, setPlan] = useState<"FREE" | "TRIAL" | "PRO">("FREE");
  const [companyType, setCompanyType] = useState("CORPORATION");
  const [loading, setLoading] = useState(false);
  // 類似企業の警告（社名 or 所在地の片方一致）。確認の上で再送すると申込が確定する
  const [warning, setWarning] = useState<{ matchedName: string; matchedField: string } | null>(null);
  const [pendingPayload, setPendingPayload] = useState<ApplyPayload | null>(null);
  // 携帯電話番号の SMS 認証（個人事業者のみ）。idle=未送信 → sent=コード入力待ち → verified=認証済み
  const [phone, setPhone] = useState("");
  const [phoneStep, setPhoneStep] = useState<"idle" | "sent" | "verified">("idle");
  const [phoneCode, setPhoneCode] = useState("");
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [resendWait, setResendWait] = useState(0); // 再送できるまでの残り秒数

  useEffect(() => {
    if (resendWait <= 0) return;
    const t = setTimeout(() => setResendWait((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendWait]);

  async function phoneApi(path: string, body: Record<string, unknown>) {
    setPhoneBusy(true);
    setPhoneError(null);
    try {
      const res = await fetch(`/api/v1/companies/applications/phone-verification${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emailVerificationToken: token, phone, ...body }),
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        const message: string = b?.error?.message ?? "携帯電話番号の認証に失敗しました";
        setTokenInvalid(message.includes("登録用URL"));
        setPhoneError(message);
        return null;
      }
      return b as { resendAfterSeconds?: number };
    } catch {
      setPhoneError("通信に失敗しました。時間をおいて再度お試しください");
      return null;
    } finally {
      setPhoneBusy(false);
    }
  }

  async function sendPhoneCode() {
    if (!normalizeJpMobile(phone)) {
      setPhoneError("携帯電話番号（090・080・070 などで始まる11桁）を入力してください");
      return;
    }
    const b = await phoneApi("", {});
    if (!b) return;
    setPhoneCode("");
    setPhoneStep("sent");
    setResendWait(b.resendAfterSeconds ?? 60);
  }

  async function confirmPhoneCode() {
    const b = await phoneApi("/confirm", { code: phoneCode });
    if (b) setPhoneStep("verified");
  }

  function resetPhone() {
    setPhoneStep("idle");
    setPhoneCode("");
    setPhoneError(null);
  }

  async function post(payload: ApplyPayload) {
    setLoading(true);
    setError(null);
    const res = await fetch("/api/v1/companies/applications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    setLoading(false);
    const b = await res.json().catch(() => null);
    if (res.ok && b?.duplicateWarning) {
      // 類似企業あり → 警告を表示し、確認の上で再送できるよう入力内容を保持する
      setWarning(b.duplicateWarning);
      setPendingPayload(payload);
    } else if (res.ok) {
      // 企業登録完了を送信（GTM 側で GA4 の sign_up と Google 広告「申し込み登録完了」コンバージョンを発火）
      reportSignupConversion();
      setDone({ planRequested: b?.planRequested === true, trialStarted: b?.trialStarted === true, pendingReview: b?.pendingReview === true });
    } else {
      const message: string = b?.error?.message ?? "申込に失敗しました";
      // 登録用URLの期限切れ・無効は再送の導線を出す
      setTokenInvalid(message.includes("登録用URL"));
      setError(message);
    }
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setWarning(null);
    setPendingPayload(null);
    const f = new FormData(e.currentTarget);
    // パスワードの打ち間違い防止: 確認欄と一致しなければ送信しない
    if (f.get("password") !== f.get("passwordConfirm")) {
      const confirmInput = e.currentTarget.elements.namedItem("passwordConfirm") as HTMLInputElement | null;
      confirmInput?.setCustomValidity("パスワードと確認用パスワードが一致しません");
      confirmInput?.reportValidity();
      setError("パスワードと確認用パスワードが一致しません");
      return;
    }
    if (f.get("companyType") === "SOLE_PROPRIETOR" && phoneStep !== "verified") {
      setError("携帯電話番号の SMS 認証を完了してください");
      return;
    }
    setError(null);
    await post({
      companyName: f.get("companyName"),
      companyType: f.get("companyType"),
      corporateNumber: f.get("corporateNumber") || undefined,
      ...(f.get("companyType") === "SOLE_PROPRIETOR" ? { mobilePhone: phone } : {}),
      address: f.get("address"),
      ownerName: f.get("ownerName"),
      password: f.get("password"),
      agreedToTerms: f.get("agreedToTerms") === "on",
      emailVerificationToken: token,
      // プラン選択（受付中のときのみ送る。PRO は登録と同時に申込を作り、運営の承認で有効化）
      ...(proSignupOpen ? { plan } : {}),
    });
  }

  // 警告を確認した上で申込を確定する
  async function confirmAndSubmit() {
    if (!pendingPayload) return;
    await post({ ...pendingPayload, duplicateWarningConfirmed: true });
  }

  // 入力内容チェックで運営の確認待ちになった場合（即時開通しない）
  if (done?.pendingReview) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xl shadow-slate-900/10">
        <h1 className="mb-3 text-xl font-bold">企業登録の申込を受け付けました</h1>
        <p className="text-sm text-slate-600">
          入力いただいた内容を運営で確認しております。確認が完了しましたら、登録したメールアドレスへご案内します（通常1〜2営業日）。
          確認が完了するまではログインいただけません。
        </p>
        {done.planRequested && (
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            PRO 版の申込もあわせて受け付けました。企業登録の確認後に運営が有効化し、メールでご案内します。
          </p>
        )}
        {done.trialStarted && (
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            お試し PRO 版（30日間・無料）は、企業登録の確認が完了した日から開始します。
          </p>
        )}
      </div>
    );
  }

  if (done) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xl shadow-slate-900/10">
        <h1 className="mb-3 text-xl font-bold">企業登録が完了しました</h1>
        <p className="text-sm text-slate-600">
          企業コンソールが開通しました。登録したメールアドレスとパスワードでログインしてご利用ください。
        </p>
        {done.planRequested && (
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            PRO 版の申込を受け付けました。運営が確認のうえ有効化し、メールでご案内します（それまでは基本版でご利用いただけます）。
          </p>
        )}
        {done.trialStarted && (
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            お試し PRO 版を開始しました。本日から30日間、PRO 版のすべての機能を無料でご利用いただけます。期間が終わると自動的に基本版に戻ります（料金は発生しません）。
          </p>
        )}
        <Link
          href="/login"
          className="mt-6 inline-block w-full rounded-full bg-slate-900 py-3 text-sm font-bold text-white transition hover:bg-slate-800"
        >
          ログインページへ
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-900/10 sm:p-8">
      <h1 className="text-xl font-bold">企業登録</h1>
      <p className="mt-1 text-sm text-slate-500">
        メールアドレスの確認が完了しました。残りの項目を入力すると登録が完了し、すぐにログインできます。
      </p>
      <p className="mb-6 mt-2 text-xs text-slate-500">
        契約主体は企業または個人事業者です（個人アカウントでの利用はできません）。
        <Link href="/apply/rules" target="_blank" className="mx-0.5 font-medium text-indigo-700 hover:underline">
          企業登録のルール・運用の流れ
        </Link>
      </p>
      {error && (
        <div className="mb-4 rounded-lg bg-red-50 p-2.5 text-sm text-red-700">
          <p>{error}</p>
          {tokenInvalid && (
            <Link href="/apply" className="mt-1 inline-block font-medium underline">
              申込画面からメールアドレスを再送信する
            </Link>
          )}
        </div>
      )}
      {warning && (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">類似する企業が既に登録されています</p>
          <p className="mt-1">
            {warning.matchedField === "address"
              ? `同じ所在地の企業（${warning.matchedName}）が登録済みです。`
              : `同名または類似名の企業（${warning.matchedName}）が登録済みです。`}
            既存企業の担当者として参加する場合は、そのまま申込まず既存企業の代表から招待を受けてください。
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={confirmAndSubmit}
              disabled={loading}
              className="rounded-full bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50"
            >
              {loading ? "送信中..." : "別企業として申込む"}
            </button>
            <button
              type="button"
              onClick={() => {
                setWarning(null);
                setPendingPayload(null);
              }}
              className="rounded-full border border-amber-400 bg-white px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
            >
              入力を修正する
            </button>
          </div>
        </div>
      )}
      <div className="space-y-4">
        <div>
          <label className={label}>メールアドレス（確認済み）</label>
          <input type="email" value={email} readOnly className={`${input} text-slate-500`} />
          <p className="mt-1 text-xs text-slate-500">
            別のアドレスで登録する場合は
            <Link href="/apply" className="mx-0.5 font-medium text-indigo-700 hover:underline">申込画面</Link>
            からやり直してください。
          </p>
        </div>
        <div>
          <label className={label}>企業形態</label>
          <select
            name="companyType"
            value={companyType}
            onChange={(e) => setCompanyType(e.target.value)}
            className={input}
          >
            <option value="CORPORATION">法人</option>
            <option value="SOLE_PROPRIETOR">個人事業者</option>
          </select>
        </div>
        <div>
          <label className={label}>{companyType === "CORPORATION" ? "企業名" : "屋号・事業者名"}</label>
          <input name="companyName" required className={input} />
          <p className="mt-1 text-xs text-slate-500">
            {companyType === "CORPORATION"
              ? "法人格（株式会社・合同会社など）を含む登記上の正式名称を入力してください。"
              : "実際に使用している屋号または事業者名を入力してください。"}
          </p>
        </div>
        {companyType === "CORPORATION" && (
          <div>
            <label className={label}>法人番号（13桁・必須）</label>
            <input name="corporateNumber" required pattern="\d{13}" inputMode="numeric" className={input} placeholder="13桁の数字" />
            <p className="mt-1 text-xs text-slate-500">
              国税庁の登録情報と照合します。番号は
              <a href="https://www.houjin-bangou.nta.go.jp/" target="_blank" rel="noopener noreferrer" className="mx-0.5 font-medium text-indigo-700 hover:underline">法人番号公表サイト</a>
              で確認できます。
            </p>
          </div>
        )}
        {companyType === "SOLE_PROPRIETOR" && (
          <div>
            <label htmlFor="mobilePhone" className={label}>携帯電話番号（必須・SMS 認証）</label>
            {phoneStep === "verified" ? (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
                <span className="font-medium">{formatJpMobile(normalizeJpMobile(phone) ?? phone)}</span>
                <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-bold text-white">認証済み</span>
                <button type="button" onClick={resetPhone} className="ml-auto text-xs font-medium text-slate-600 underline">
                  番号を変更
                </button>
              </div>
            ) : (
              <>
                <div className="flex gap-2">
                  <input
                    id="mobilePhone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      if (phoneStep === "sent") resetPhone();
                    }}
                    className={input}
                    placeholder="例: 090-1234-5678"
                  />
                  <button
                    type="button"
                    onClick={sendPhoneCode}
                    disabled={phoneBusy || !phone.trim() || (phoneStep === "sent" && resendWait > 0)}
                    className="shrink-0 rounded-lg border border-indigo-700 px-3 text-xs font-bold text-indigo-700 transition hover:bg-indigo-50 disabled:cursor-not-allowed disabled:border-slate-300 disabled:text-slate-400"
                  >
                    {phoneStep === "sent" ? (resendWait > 0 ? `再送信（${resendWait}秒）` : "再送信") : "認証コードを送信"}
                  </button>
                </div>
                {phoneStep === "sent" && (
                  <div className="mt-2 rounded-lg border border-indigo-200 bg-indigo-50 p-3">
                    <p className="text-xs text-slate-700">
                      SMS で6桁の認証コードを送信しました（10分間有効）。届いたコードを入力してください。
                    </p>
                    <div className="mt-2 flex gap-2">
                      <input
                        aria-label="認証コード（6桁）"
                        value={phoneCode}
                        onChange={(e) => setPhoneCode(e.target.value)}
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        className={`${input} tracking-widest`}
                        placeholder="6桁の数字"
                      />
                      <button
                        type="button"
                        onClick={confirmPhoneCode}
                        disabled={phoneBusy || phoneCode.trim().length < 6}
                        className="shrink-0 rounded-lg bg-indigo-700 px-4 text-xs font-bold text-white transition hover:bg-indigo-800 disabled:opacity-50"
                      >
                        認証する
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
            {phoneError && <p className="mt-1 text-xs text-red-700">{phoneError}</p>}
            <p className="mt-1 text-xs text-slate-500">
              個人事業者はご本人確認のため、携帯電話番号の SMS 認証が必要です。1つの番号で登録できるのは1事業者までです。
            </p>
          </div>
        )}
        <div>
          <label className={label}>所在地（必須・都道府県から）</label>
          <input name="address" required className={input} placeholder="例: 東京都台東区上野1-1-1" />
          <p className="mt-1 text-xs text-slate-500">市区町村・番地まで入力してください。</p>
        </div>
        <div>
          <label className={label}>代表者氏名</label>
          <input name="ownerName" required className={input} />
        </div>
        <div>
          <label className={label}>パスワード（8文字以上）</label>
          <input type="password" name="password" required minLength={8} autoComplete="new-password" className={input} />
        </div>
        <div>
          <label className={label}>パスワード（確認用）</label>
          <input
            type="password"
            name="passwordConfirm"
            required
            minLength={8}
            autoComplete="new-password"
            onChange={(ev) => ev.currentTarget.setCustomValidity("")}
            className={input}
            placeholder="同じパスワードをもう一度入力"
          />
        </div>
        <fieldset>
          <legend className={label}>プラン</legend>
          <div className="grid gap-2">
            <label className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${plan === "FREE" ? "border-indigo-600 bg-indigo-50" : "border-slate-200"}`}>
              <input type="radio" name="plan" value="FREE" checked={plan === "FREE"} onChange={() => setPlan("FREE")} className="mt-0.5" />
              <span>
                <span className="font-bold">基本プラン（無料）</span>
                <span className="mt-0.5 block text-xs text-slate-500">掲載料・月額費用・成約手数料すべて0円。基本機能をすべて利用可能</span>
              </span>
            </label>
            {proSignupOpen && (
              <label className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${plan === "TRIAL" ? "border-amber-500 bg-amber-50" : "border-slate-200"}`}>
                <input type="radio" name="plan" value="TRIAL" checked={plan === "TRIAL"} onChange={() => setPlan("TRIAL")} className="mt-0.5" />
                <span>
                  <span className="font-bold">お試し PRO 版（30日間・無料）</span>
                  <span className="mt-0.5 block text-xs text-slate-500">
                    PRO 版の全機能を30日間お試し。終了後は自動的に基本プランに戻り、料金は発生しません
                  </span>
                </span>
              </label>
            )}
            <label
              className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${
                !proSignupOpen ? "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400" : plan === "PRO" ? "cursor-pointer border-amber-500 bg-amber-50" : "cursor-pointer border-slate-200"
              }`}
            >
              <input
                type="radio"
                name="plan"
                value="PRO"
                checked={plan === "PRO"}
                disabled={!proSignupOpen}
                onChange={() => setPlan("PRO")}
                className="mt-0.5"
              />
              <span>
                <span className="font-bold">PRO 版（月額 39,800円・税別）</span>
                <span className="mt-0.5 block text-xs">
                  {proSignupOpen
                    ? "担当者5名まで含む。請求書払い・開始当月無料。登録後に運営が確認して有効化します"
                    : "2026年12月4日から受付開始。登録後に会社マイページの「プラン」からもお申込みいただけます"}
                </span>
              </span>
            </label>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            料金・機能の比較は
            <Link href="/pricing" target="_blank" className="mx-0.5 font-medium text-indigo-700 hover:underline">料金ページ</Link>
            をご覧ください。
          </p>
        </fieldset>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="agreedToTerms" required className="mt-0.5" />
          <span>
            <Link href="/terms" target="_blank" className="text-indigo-700 hover:underline">利用規約</Link>・
            <Link href="/agreement" target="_blank" className="text-indigo-700 hover:underline">基本契約</Link>・
            <Link href="/privacy-policy" target="_blank" className="text-indigo-700 hover:underline">プライバシーポリシー</Link>
            に同意します（案件・人材の再転載、無承認の再仲介、二社下以降の流通、
            直接取引の迂回は禁止されています）
          </span>
        </label>
      </div>
      <button
        type="submit"
        disabled={loading}
        className="mt-6 w-full rounded-full bg-indigo-700 py-3 text-sm font-bold text-white shadow-lg shadow-indigo-700/30 transition hover:bg-indigo-800 disabled:opacity-50"
      >
        {loading ? "送信中..." : "登録を完了する"}
      </button>
      <p className="mt-4 text-center text-xs text-slate-500">
        既にアカウントをお持ちの方は <Link href="/login" className="font-medium text-indigo-700 hover:underline">ログイン</Link>
      </p>
    </form>
  );
}
