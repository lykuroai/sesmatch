"use client";

// ログイン + LP（サービス紹介）。
// 2026-10-23 デザイン刷新: 白ベースの明るい配色に変更。上部ナビ（ログイン／無料で始める）、
// ヒーロー（大見出し＋0円バッジ＋CTA、右にログインカード）、マッチングのイメージ、流れ、選ばれる理由の順。
// モバイルではログインカードを最上部に出す（ホーム/成約系はモバイル導線に出さない方針は従来どおり）
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { reportHomeApplyClick } from "@/lib/gtag";
import PublicHeader from "@/components/PublicHeader";
import PublicFooter from "@/components/PublicFooter";

const FEATURES = [
  {
    icon: "shield",
    title: "商流は最大一社下まで",
    body: "二社下以降の流通・再転載・無承認の再仲介を禁止。多重下請けを排除し、単価と情報の透明性を守ります。",
  },
  {
    icon: "sparkles",
    title: "AIマッチング",
    body: "スキルシート・案件票を取り込むと、AIが要約・構造化して案件⇄人材を双方向にマッチング。公開画面に出るのは匿名カードだけです。",
  },
  {
    icon: "lock",
    title: "3段階の情報開示",
    body: "検索段階は匿名情報のみ。双方が承認して初めて、氏名・実額単価・企業名を相互同時に開示。片側だけに知られることはありません。",
  },
  {
    icon: "yen",
    title: "基本版は0円で利用可能",
    body: "掲載料・月額費用・成約手数料のすべてが0円。登録から成約・稼働管理まで、費用は一切かかりません。",
  },
];

// PRO 版のコア機能（LP 紹介用。詳細は /pro、料金は /pricing。2026-11-09 郭指示）
const PRO_FEATURES = [
  { title: "AI 人材分析", body: "強み・懸念点・アピール文案、案件とのスキルギャップ、市場需要との差分、適正単価、スキルシート改善提案、自社ポートフォリオ分析を AI が助言。" },
  { title: "一括取込", body: "最大20ファイルを同時に取込。複数名分のスキルシートも AI が人ごとに自動分割。" },
  { title: "新着アラート", body: "検索条件を保存すると、合致する案件・人材が公開された時点でメール通知。" },
  { title: "一斉スカウト", body: "自社案件に合う他社人材を選び、各担当企業へまとめて案件を提案。文面は AI が下書き、既読・反応率も確認。" },
  { title: "相手企業名の明示", body: "すべての他社案件・人材に掲載企業名を表示。商談の優先順位付けが速くなります。" },
  { title: "スキルシート再生成・分析", body: "自社書式の PDF／Excel 出力、商談ファネル・市場単価レンジ・CSV エクスポート。" },
];

// SES 営業の課題別の使い方（検索されやすい語句を見出し・本文に含める。2026-11-09 郭指示）
const USE_CASES = [
  {
    title: "SES案件の探し方を変える",
    body: "付き合いのある数社に電話やメールで聞いて回る代わりに、公開中の SES案件を条件で検索し、AI マッチングで自社人材に合う案件を点数付きで一覧。保存した検索条件に合う新着案件はメールで届きます（新着アラートは PRO 版）。",
    href: "/about",
    link: "サービス紹介",
  },
  {
    title: "SES人材の提案を速く、根拠つきで",
    body: "人材から案件を逆引きし、適合条件・不足条件と AI によるマッチ理由の説明を添えてそのまま商談を申込み。重複応募は自動でブロックされ、氏名・実額は双方承認後にだけ開示されます。",
    href: "/login#flow",
    link: "ご利用の流れ",
  },
  {
    title: "スキルシート作成を AI で",
    body: "届いたスキルシートや経歴書を貼り付け・アップロードするだけで、AI がスキル・経験年数・工程・業種を項目化して登録。PRO 版なら自社書式のスキルシートを PDF／Excel で再生成し、AI が概要文の改善案も出します。",
    href: "/pro#ai-sheet",
    link: "PRO 版の機能",
  },
  {
    title: "SES単価の相場を数字で把握",
    body: "公開中案件の単価上限をスキル×都道府県で集計した市場単価レンジ（下位25%・中央値・上位25%）で、SES の単価相場を確認。自社人材の希望単価が相場のどこに位置するかは AI が助言します（PRO 版）。",
    href: "/pro#ai-rate",
    link: "適正単価の助言",
  },
];

const STEPS = [
  { no: "01", title: "登録・取込", body: "案件票やスキルシートをそのままアップロード。AIが匿名カードに整えます。" },
  { no: "02", title: "マッチング・エントリー", body: "条件が合う相手に応募・スカウト。メッセージも匿名のまま安全に。" },
  { no: "03", title: "双方承認・面談", body: "お互いが承認したら企業名・実名・実額を同時開示し、面談へ。" },
  { no: "04", title: "直接契約・稼働", body: "仲介業者を挟まず、需要側と供給側の2社間で直接契約。月次の稼働確認もプラットフォームで完結。" },
];

function FeatureIcon({ name }: { name: string }) {
  const common = "h-6 w-6";
  switch (name) {
    case "shield":
      return (
        <svg className={common} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-3z" />
          <path d="M9 12l2 2 4-4" />
        </svg>
      );
    case "sparkles":
      return (
        <svg className={common} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3z" />
          <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z" />
        </svg>
      );
    case "lock":
      return (
        <svg className={common} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V8a4 4 0 118 0v3" />
        </svg>
      );
    default:
      return (
        <svg className={common} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M7 4l5 7 5-7" />
          <path d="M12 11v9M8 14h8M8 17h8" />
        </svg>
      );
  }
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // 2要素認証の第2段階（PRO版仕様書 §4.11）: コード入力
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  // SSO（§4.13）: 識別子を入力して IdP へ。IP 制限（§4.12）や SSO の失敗は ?error= で戻る
  const [ssoMode, setSsoMode] = useState(false);
  const [ssoSlug, setSsoSlug] = useState("");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const e = q.get("error");
    if (e === "ip") setError("この接続元 IP からの利用は許可されていません（貴社の IP アドレス制限）。社内ネットワークから接続するか、代表にご確認ください");
    else if (e === "sso") setError(q.get("message") || "SSO ログインに失敗しました");
    const sso = q.get("sso");
    if (sso) {
      setSsoMode(true);
      setSsoSlug(sso);
    }
  }, []);
  function startSso(e: React.FormEvent) {
    e.preventDefault();
    const slug = ssoSlug.trim().toLowerCase();
    if (!slug) return;
    window.location.href = `/api/v1/auth/sso/${encodeURIComponent(slug)}/start`;
  }

  function goConsole() {
    // モバイルはホーム（KPI）を案内しないため案件一覧を起点にする
    router.push(window.innerWidth < 768 ? "/projects" : "/");
    router.refresh();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await fetch("/api/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    setLoading(false);
    const body = await res.json().catch(() => null);
    if (res.ok && body?.mfaRequired) {
      setChallengeId(body.challengeId);
    } else if (res.ok) {
      goConsole();
    } else if (body?.error?.code === "SSO_REQUIRED" && body.error.ssoSlug) {
      // 企業が SSO を必須化している: IdP へ誘導する
      window.location.href = `/api/v1/auth/sso/${encodeURIComponent(body.error.ssoSlug)}/start?login_hint=${encodeURIComponent(email)}`;
    } else {
      setError(body?.error?.message ?? "ログインに失敗しました");
    }
  }

  async function submitMfa(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await fetch("/api/v1/auth/login/mfa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeId, code: mfaCode }),
    });
    setLoading(false);
    if (res.ok) goConsole();
    else {
      const body = await res.json().catch(() => null);
      setError(body?.error?.message ?? "コードを確認できませんでした");
      if (res.status === 401 && body?.error?.message?.includes("最初から")) {
        setChallengeId(null);
        setMfaCode("");
      }
    }
  }

  return (
    <main className="min-h-screen bg-white text-stone-900">
      <PublicHeader />

      {/* ヒーロー */}
      <section className="relative overflow-hidden bg-gradient-to-b from-orange-50 via-white to-white">
        {/* 装飾の円（参考サイトの柔らかい背景図形） */}
        <div aria-hidden className="pointer-events-none absolute -left-24 -top-24 h-80 w-80 rounded-full bg-orange-200/40 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -right-20 top-40 h-96 w-96 rounded-full bg-amber-200/40 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute bottom-0 left-1/3 h-64 w-64 rounded-full bg-orange-100/60 blur-3xl" />

        <div className="relative mx-auto grid max-w-6xl gap-10 px-4 pb-16 pt-8 lg:grid-cols-[1fr_400px] lg:items-center lg:gap-14 lg:px-6 lg:pb-24 lg:pt-16">
          {/* 訴求（モバイルではログインカードの下） */}
          <div className="order-2 lg:order-1">
            <div className="mb-5 flex flex-wrap items-center gap-2">
              <p className="inline-block rounded-full border border-orange-200 bg-white px-3 py-1 text-xs font-medium text-orange-800">
                SES企業間マッチングプラットフォーム
              </p>
            </div>
            <h1 className="text-3xl font-bold leading-[1.3] tracking-tight text-stone-900 sm:text-4xl lg:text-[2.75rem]">
              余計な商流なしで、
              <br />
              案件と人材を
              <span className="bg-gradient-to-r from-orange-700 to-amber-500 bg-clip-text text-transparent">直接つなぐ</span>。
            </h1>
            <p className="mt-5 max-w-xl text-sm leading-relaxed text-stone-600 sm:text-base">
              SES DirectMatchは、AIが人材情報と案件情報を自動で要約・構造化し、
              条件やスキルに基づいて最適な組み合わせを提案する企業間マッチングプラットフォームです。
              マッチング成立後は、需要企業と提供企業が<span className="font-bold text-stone-900">直接契約</span>します。
            </p>

            {/* 0円バッジ（掲載料・月額費用・成約手数料）は 2026-11-05 郭指示で削除 */}

            <div className="mt-5">
              <Link href="/about" className="inline-flex items-center gap-1 text-sm font-medium text-stone-600 hover:text-orange-800">
                サービス紹介を見る
                <span aria-hidden>›</span>
              </Link>
            </div>
            {/* 利用イメージ画像（郭提供 public/lp-flow.png。2026-11-05）。「サービス紹介を見る」は画像の上（郭指示）。左側の申込ボタンは外し、右のログイン欄の下の申込ボタンに集約 */}
            <figure className="mt-4 overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-lg shadow-stone-900/10">
              <picture>
                <source srcSet="/lp-flow.webp" type="image/webp" />
                <img
                  src="/lp-flow.png"
                  width={1400}
                  height={1050}
                  alt="SES DirectMatch の利用イメージ: 案件情報と人材情報を AI がマッチングし、需要企業と提供企業が直接契約を結ぶ"
                  className="h-auto w-full"
                />
              </picture>
            </figure>
          </div>

          {/* ログインカード（モバイルでは最上部） */}
          <div id="login" className="order-1 w-full scroll-mt-20 lg:order-2">
            <div className="mb-4 flex items-center gap-3 lg:hidden">
              <p className="text-sm font-medium text-stone-600">
                案件と人材を、余計な商流なしで直接つなぐ。
              </p>
            </div>
            {ssoMode ? (
            <form onSubmit={startSso} className="rounded-2xl border border-stone-200 bg-white p-6 shadow-xl shadow-stone-900/10 lg:p-8">
              <h2 className="text-xl font-bold">SSO でログイン</h2>
              <p className="mb-6 mt-1 text-sm text-stone-500">貴社の SSO 識別子を入力してください（PRO 版・管理者が設定）</p>
              {error && <p className="mb-4 rounded-lg bg-red-50 p-2.5 text-sm text-red-700">{error}</p>}
              <input
                value={ssoSlug}
                onChange={(e) => setSsoSlug(e.target.value)}
                required
                autoFocus
                placeholder="例: example-inc"
                className="mb-6 w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2.5 text-sm focus:border-orange-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-600/20"
              />
              <button type="submit" className="w-full rounded-full bg-stone-900 py-3 text-sm font-bold text-white transition hover:bg-stone-800">
                IdP へ進む
              </button>
              <button type="button" onClick={() => { setSsoMode(false); setError(null); }} className="mt-3 w-full text-xs text-stone-500 hover:underline">
                メールアドレスとパスワードでログイン
              </button>
            </form>
            ) : challengeId ? (
            <form onSubmit={submitMfa} className="rounded-2xl border border-stone-200 bg-white p-6 shadow-xl shadow-stone-900/10 lg:p-8">
              <h2 className="text-xl font-bold">2要素認証</h2>
              <p className="mb-6 mt-1 text-sm text-stone-500">認証アプリに表示された6桁のコード（またはバックアップコード）を入力してください</p>
              {error && <p className="mb-4 rounded-lg bg-red-50 p-2.5 text-sm text-red-700">{error}</p>}
              <input
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                required
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                className="mb-6 w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2.5 text-center text-lg tracking-widest focus:border-orange-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-600/20"
              />
              <button type="submit" disabled={loading} className="w-full rounded-full bg-stone-900 py-3 text-sm font-bold text-white transition hover:bg-stone-800 disabled:opacity-50">
                {loading ? "確認中..." : "ログイン"}
              </button>
              <button type="button" onClick={() => { setChallengeId(null); setMfaCode(""); setError(null); }} className="mt-3 w-full text-xs text-stone-500 hover:underline">
                最初からやり直す
              </button>
            </form>
            ) : (
            <form onSubmit={submit} className="rounded-2xl border border-stone-200 bg-white p-6 shadow-xl shadow-stone-900/10 lg:p-8">
              <h2 className="text-xl font-bold">企業コンソール</h2>
              <p className="mb-6 mt-1 text-sm text-stone-500">登録済みの企業アカウントでログイン</p>
              {error && <p className="mb-4 rounded-lg bg-red-50 p-2.5 text-sm text-red-700">{error}</p>}
              <label className="mb-1 block text-sm font-medium text-stone-700">メールアドレス</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                className="mb-4 w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2.5 text-sm focus:border-orange-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-600/20"
              />
              <label className="mb-1 block text-sm font-medium text-stone-700">パスワード</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                className="mb-6 w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2.5 text-sm focus:border-orange-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-600/20"
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-full bg-stone-900 py-3 text-sm font-bold text-white transition hover:bg-stone-800 disabled:opacity-50"
              >
                {loading ? "ログイン中..." : "ログイン"}
              </button>
              <button type="button" onClick={() => { setSsoMode(true); setError(null); }} className="mt-3 w-full text-xs text-stone-500 hover:underline">
                SSO（Google Workspace／Microsoft Entra ID 等）でログイン
              </button>
              <div className="mt-6 rounded-xl bg-gradient-to-br from-orange-50 to-amber-50 p-4 text-center">
                <p className="text-sm font-bold text-stone-800">はじめてのご利用ですか？</p>
                <p className="mt-1 text-xs text-stone-600">
                  掲載料・月額費用・成約手数料すべて0円でご利用いただけます。
                </p>
                <Link
                  href="/apply"
                  onClick={reportHomeApplyClick}
                  className="mt-3 inline-block w-full rounded-full bg-orange-700 py-2.5 text-sm font-bold text-white shadow-sm shadow-orange-700/30 hover:bg-orange-800"
                >
                  企業登録を申し込む
                </Link>
              </div>
            </form>
            )}
          </div>
        </div>
      </section>

      {/* マッチングのイメージ（匿名カード同士がつながる様子） */}
      <section className="mx-auto max-w-6xl px-4 py-14 lg:px-6 lg:py-20">
        <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-14">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-orange-700">Matching</p>
            <h2 className="mt-2 text-2xl font-bold leading-snug sm:text-3xl">
              匿名カードのまま、
              <br />
              条件の合う相手が見つかる
            </h2>
            <p className="mt-4 text-sm leading-relaxed text-stone-600 sm:text-base">
              取り込んだ案件票・スキルシートは、AIがスキル・単価・時期・勤務条件を項目化。
              検索画面に出るのは企業名も氏名も伏せた匿名カードだけなので、情報漏えいを心配せずに候補を探せます。
              マッチ度は点数で表示され、案件からも人材からも双方向に検索できます。
            </p>
          </div>
          <div className="rounded-2xl border border-stone-200 bg-stone-50 p-4 shadow-xl shadow-stone-900/5 sm:p-6" aria-label="マッチング画面のイメージ">
            <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-[1fr_auto_1fr]">
              <div className="rounded-xl border border-stone-200 bg-white p-4">
                <span className="rounded bg-orange-50 px-2 py-0.5 text-[11px] font-bold text-orange-800">案件</span>
                <p className="mt-2 text-sm font-bold">基幹システム刷新 バックエンド開発</p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {["Java", "Spring", "AWS"].map((s) => (
                    <span key={s} className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-stone-600">{s}</span>
                  ))}
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-1 text-xs text-stone-600">
                  <dt>単価</dt><dd className="text-right font-medium text-stone-800">〜80万円</dd>
                  <dt>勤務</dt><dd className="text-right font-medium text-stone-800">東京・一部リモート</dd>
                  <dt>開始</dt><dd className="text-right font-medium text-stone-800">来月〜</dd>
                </dl>
              </div>
              <div className="flex items-center justify-center sm:flex-col">
                <div className="flex h-16 w-16 flex-col items-center justify-center rounded-full bg-gradient-to-br from-orange-700 to-amber-500 text-white shadow-lg shadow-orange-700/30">
                  <span className="text-xl font-black leading-none">92</span>
                  <span className="text-[10px] font-bold">マッチ</span>
                </div>
                <span aria-hidden className="ml-2 text-2xl text-stone-400 sm:ml-0 sm:mt-1">⇄</span>
              </div>
              <div className="rounded-xl border border-stone-200 bg-white p-4">
                <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">人材</span>
                <p className="mt-2 text-sm font-bold">Javaエンジニア（経験8年）</p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {["Java", "Spring", "AWS", "PostgreSQL"].map((s) => (
                    <span key={s} className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-stone-600">{s}</span>
                  ))}
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-1 text-xs text-stone-600">
                  <dt>希望単価</dt><dd className="text-right font-medium text-stone-800">75万円〜</dd>
                  <dt>最寄</dt><dd className="text-right font-medium text-stone-800">東京都内</dd>
                  <dt>稼働</dt><dd className="text-right font-medium text-stone-800">来月〜</dd>
                </dl>
              </div>
            </div>
            <p className="mt-3 text-center text-[11px] text-stone-400">※ 画面はイメージです。企業名・氏名は双方承認後に開示されます。</p>
          </div>
        </div>
      </section>

      {/* 課題別の使い方（SES 案件の探し方／人材の提案／スキルシート作成／単価の相場。2026-11-09 郭指示） */}
      <section id="usecases" className="scroll-mt-16 bg-white py-14 lg:py-20">
        <div className="mx-auto max-w-6xl px-4 lg:px-6">
          <div className="text-center">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-orange-700">Use cases</p>
            <h2 className="mt-2 text-2xl font-bold sm:text-3xl">SES営業の「よくある課題」に、こう応えます</h2>
            <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-stone-600">
              SES案件の探し方、SES人材の提案、スキルシートの作成、SES単価の相場把握。日々の営業で時間を取られる4つの場面を、1つの画面で片づけます。
            </p>
          </div>
          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            {USE_CASES.map((u) => (
              <div key={u.title} className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
                <h3 className="text-base font-bold text-stone-900">{u.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-stone-600">{u.body}</p>
                <Link href={u.href} className="mt-3 inline-block text-sm font-medium text-orange-800 hover:underline">
                  {u.link} →
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ご利用の流れ */}
      <section id="flow" className="scroll-mt-16 bg-stone-50 py-14 lg:py-20">
        <div className="mx-auto max-w-6xl px-4 lg:px-6">
          <div className="text-center">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-orange-700">Flow</p>
            <h2 className="mt-2 text-2xl font-bold sm:text-3xl">直接契約までの流れ</h2>
          </div>
          <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s) => (
              <li key={s.no} className="relative rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
                <span className="text-3xl font-black text-orange-700/80">{s.no}</span>
                <p className="mt-2 text-base font-bold text-stone-900">{s.title}</p>
                <p className="mt-2 text-sm leading-relaxed text-stone-600">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* 選ばれる理由 */}
      <section id="features" className="scroll-mt-16 py-14 lg:py-20">
        <div className="mx-auto max-w-6xl px-4 lg:px-6">
          <div className="text-center">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-orange-700">Feature</p>
            <h2 className="mt-2 text-2xl font-bold sm:text-3xl">選ばれる理由</h2>
          </div>
          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            {FEATURES.map((f) => (
              <div key={f.title} className="flex gap-4 rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-orange-50 to-amber-50 text-orange-800">
                  <FeatureIcon name={f.icon} />
                </div>
                <div>
                  <p className="text-base font-bold text-stone-900">{f.title}</p>
                  <p className="mt-1.5 text-sm leading-relaxed text-stone-600">{f.body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* PRO 版のコア機能（2026-11-09 郭指示）。詳細ページ /pro と料金ページへの導線 */}
      <section id="pro" className="scroll-mt-16 bg-gradient-to-b from-amber-50/70 to-white py-14 lg:py-20">
        <div className="mx-auto max-w-6xl px-4 lg:px-6">
          <div className="text-center">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-700">PRO</p>
            <h2 className="mt-2 text-2xl font-bold sm:text-3xl">もっと速く・多く・自動で動かすなら PRO 版</h2>
            <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-stone-600">
              基本版のすべてに、AI 人材分析・一括取込・新着アラート・一斉スカウトなどの上乗せ機能。月額 39,800円（税別・担当者5名込み）、成約手数料は変わらず0円です。
            </p>
          </div>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {PRO_FEATURES.map((f) => (
              <div key={f.title} className="rounded-2xl border border-amber-200 bg-white p-6 shadow-sm">
                <p className="flex items-center gap-2 text-base font-bold text-stone-900">
                  <span className="rounded bg-amber-600 px-1.5 py-0.5 text-[10px] font-bold text-white">PRO</span>
                  {f.title}
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-stone-600">{f.body}</p>
              </div>
            ))}
          </div>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link href="/pro" className="rounded-full bg-amber-600 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-amber-600/30 hover:bg-amber-700">
              PRO 版の機能をくわしく見る
            </Link>
            <Link href="/pricing" className="rounded-full border border-stone-300 px-6 py-3 text-sm font-medium text-stone-700 hover:bg-stone-50">
              料金と機能比較表
            </Link>
          </div>
          <p className="mt-3 text-center text-xs text-stone-500">PRO 版のお申込は 2026年12月4日 から受け付けます。</p>
        </div>
      </section>

      {/* CTA帯 */}
      <section className="mx-auto max-w-6xl px-4 pb-14 lg:px-6 lg:pb-20">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-orange-800 to-amber-600 px-6 py-10 text-center text-white sm:px-10 lg:py-14">
          <div aria-hidden className="pointer-events-none absolute -right-10 -top-10 h-48 w-48 rounded-full bg-white/10" />
          <div aria-hidden className="pointer-events-none absolute -bottom-16 -left-10 h-56 w-56 rounded-full bg-white/10" />
          <p className="relative text-sm font-bold tracking-wide text-amber-100">掲載料・月額費用・成約手数料 すべて0円</p>
          <h2 className="relative mt-2 text-2xl font-bold sm:text-3xl">まずは無料で企業登録</h2>
          <p className="relative mx-auto mt-3 max-w-xl text-sm text-orange-50">
            登録から成約・稼働管理まで、費用は一切かかりません。申込みは即時開通です。
          </p>
          <Link
            href="/apply"
            onClick={reportHomeApplyClick}
            className="relative mt-6 inline-flex items-center gap-2 rounded-full bg-white px-8 py-3.5 text-base font-bold text-orange-800 shadow-lg transition hover:bg-orange-50"
          >
            企業登録を申し込む
            <span aria-hidden>→</span>
          </Link>
        </div>
      </section>

      <PublicFooter />
    </main>
  );
}
