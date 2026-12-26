import Link from "next/link";
import PublicHeader from "@/components/PublicHeader";
import PublicFooter from "@/components/PublicFooter";
import { SITE_NAME, SITE_URL } from "@/lib/site";

// PRO 版の機能紹介ページ（公開・未ログインで閲覧可。2026-11-09 郭指示「PRO 版機能を SEO 対策にして」）。
// 検索エンジン向けに、PRO 版の各機能を見出し付きの本文で説明し、構造化データ（SoftwareApplication＋Offer、FAQPage、BreadcrumbList）を付ける。
// 機能の内容・価格は PRO 版仕様書 §3・§4 と料金ページ（/pricing）に合わせる。配色は AI 系（indigo/amber/slate）。

const TITLE = "PRO版の機能 — SES営業を速く・多く・自動で";
const DESCRIPTION =
  "SES DirectMatch PRO版の機能一覧。AI人材分析（強み・スキルギャップ・適正単価・ポートフォリオ）、一括取込、新着アラート、一斉スカウト、スキルシート再生成、相手企業名の明示、Web会議無制限、分析・CSV、2要素認証の必須化・IP制限・SSO・監査ログ出力。月額39,800円（税別・担当者5名込み）。";

export const metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "SES",
    "SES営業",
    "案件 人材 マッチング",
    "AI 人材分析",
    "スキルシート",
    "一斉スカウト",
    "新着アラート",
    "SES 商談管理",
    "SES DirectMatch PRO",
  ],
  alternates: { canonical: "/pro" },
  openGraph: { title: TITLE, description: DESCRIPTION, url: `${SITE_URL}/pro`, type: "website" },
};

type Feature = {
  id: string;
  name: string;
  lead: string; // 1 文の要約
  body: string; // 詳細
  fit: string; // こんな企業に
  basic?: string; // 基本版との違い（省略時は「基本版では利用不可」）
};
type Group = { id: string; title: string; summary: string; features: Feature[] };

const GROUPS: Group[] = [
  {
    id: "ai",
    title: "AI 人材分析",
    summary: "人材の登録情報と市場データを AI が読み、営業担当者向けの助言を作ります。結果は保存・再利用され、入力が変わったときだけ再分析します。",
    features: [
      {
        id: "ai-profile",
        name: "人材プロフィール分析",
        lead: "強み・懸念点・向く案件像・アピール文案を AI が作成。",
        body: "登録済みのスキル・工程・役割・業種・稼働条件から、提案時にそのまま使える要約を作ります。氏名・実額単価・年代・国籍は AI に渡しません。",
        fit: "人材が多く、一人ひとりの売り込みポイントを整理する時間がない営業チーム。",
      },
      {
        id: "ai-gap",
        name: "案件とのスキルギャップ分析",
        lead: "案件の必須・尚可スキルごとに充足／不足を判定し、補い方と提案文の案を提示。",
        body: "経験月数の不足、最終使用が古い技術、未保有の技術を機械判定したうえで、AI が近接する保有技術・補い方・正直に不足を伝える提案文を書きます。マッチングで惜しくも落ちた候補の再提案に使えます。",
        fit: "必須スキルが一部足りない人材を、根拠を添えて提案したい企業。",
      },
      {
        id: "ai-market",
        name: "市場需要とのギャップ分析",
        lead: "公開案件で必須とされる技術の出現頻度と保有スキルを比較。",
        body: "母数5件以上の技術だけを根拠に、伸ばすと提案機会が増える技術と保有技術からの筋道を優先順位付きで示します。",
        fit: "人材の育成方針や研修テーマを、市場の需要から決めたい企業。",
      },
      {
        id: "ai-rate",
        name: "適正単価の助言（自社人材）",
        lead: "希望単価帯が市場レンジのどこに位置するかを判定し、交渉の論点を整理。",
        body: "公開案件の単価上限をスキル×都道府県で集計した市場レンジ（下位25%〜上位25%）に対し、人材の単価帯（10万円幅）の位置を機械判定。AI が妥当性・交渉材料・単価に効く技術を助言します。",
        fit: "単価交渉の根拠を数字で持ちたい営業担当者。",
      },
      {
        id: "ai-sheet",
        name: "スキルシート改善提案（自社人材）",
        lead: "他社に伝わりやすい匿名概要の改善案と、スキル欄の指摘を作成。",
        body: "登録内容・取込原文・市場需要から、概要文の改善案、期間不明・最終使用が古い・書き足りない・表記ゆれの指摘、未入力項目を提案します。改善案に氏名・企業名・連絡先が含まれないことをシステムが確認し、反映は担当者が行います。",
        fit: "スキルシートの質を揃えて、商談の初速を上げたい企業。",
      },
      {
        id: "ai-portfolio",
        name: "自社ポートフォリオ分析",
        lead: "自社人材全体の強み・偏り・空白領域・待機状況を AI が言語化。",
        body: "人数・稼働状態・スキル分布・単価帯分布を市場需要・市場単価・直近6か月の商談件数と照らし、育成・採用・営業ターゲット・登録整備の次の一手を提案します。個人単位の情報は使いません。",
        fit: "経営・営業企画が、人材戦略を月次で見直したい企業。",
      },
    ],
  },
  {
    id: "speed",
    title: "量と速さ",
    summary: "書類の取込、候補の発見、スカウトの送信を、まとめて・自動で進めます。",
    features: [
      {
        id: "bulk",
        name: "一括取込",
        lead: "最大20ファイルを同時にアップロードし、別々の書類として取込。",
        body: "複数名分の経歴が1つのスキルシートに含まれていても、AI が人数を判定して人ごとに分割し、人手確認に回します。",
        fit: "パートナー企業から毎日多数のスキルシート・案件票が届く企業。",
        basic: "基本版は1件ずつの取込（撮影画像の複数ページ結合は可）。",
      },
      {
        id: "alert",
        name: "保存した検索条件と新着アラート",
        lead: "検索条件を保存し、合致する案件・人材が公開されたらすぐにメールで通知。",
        body: "基本版の新着メールは平日1日1回のまとめ配信ですが、PRO 版は公開から15分以内に都度通知（1日1回のまとめも選択可）。保存した条件はワンクリックで呼び出せます（10件/社）。",
        fit: "特定のスキル・地域・単価帯の新着を見逃したくない営業担当者。",
      },
      {
        id: "scout",
        name: "一斉スカウトと AI 下書き",
        lead: "自社案件に合う他社人材を一覧でチェックし、各人材の担当企業へまとめて案件を提案。",
        body: "「この案件は貴社の人材に合うと思うが、ご興味はないか」を相手企業の担当者へ一斉に送る機能です。1回20名・1日50件まで。文面は AI が案件内容から下書きを作成。送信後は相手が開いたかどうか（既読）と反応率を確認できます。",
        fit: "急募案件に対して短時間で候補を集めたい企業。",
      },
      {
        id: "webhook",
        name: "Slack／Teams 通知",
        lead: "新着・商談・面談・契約の動きを Slack の Incoming Webhook／Teams の Workflows に通知。",
        body: "通知本文は匿名情報のみ。5件/社まで登録でき、連続失敗時は自動停止します。",
        fit: "コンソールを開かずにチームで動きを共有したい企業。",
      },
      {
        id: "api",
        name: "API トークンの拡大",
        lead: "外部連携用の API トークンを10本まで発行。",
        body: "ローカルサーバ（SES-Connector）やメール取込の自動化など、複数の連携先を使い分けられます。",
        fit: "社内システムと連携して取込を自動化したい企業。",
        basic: "基本版は2本。",
      },
    ],
  },
  {
    id: "sales",
    title: "営業力",
    summary: "相手が分かる、資料が揃う、面談がすぐ開ける。商談を前に進める機能です。",
    features: [
      {
        id: "company-name",
        name: "相手企業名の明示",
        lead: "すべての他社の公開案件・公開人材に掲載企業名を表示。",
        body: "どの企業の案件・人材かが最初から分かるため、商談の優先順位付けと社内確認が速くなります。人材本人の氏名・実額単価は従来どおり双方承認後の開示です。",
        fit: "取引実績のある企業の案件から優先して当たりたい営業チーム。",
        basic: "基本版は企業間関係に登録した取引先のみ表示。",
      },
      {
        id: "sheet",
        name: "スキルシート再生成（自社書式）",
        lead: "登録情報から自社書式のスキルシートを印刷用 PDF／Excel で出力。",
        body: "匿名版（人材ID・年代・単価帯）と実名版（氏名・実額単価。権限と開示状況に応じて）を選べ、書式テンプレートは3件まで作成できます。性別・顔写真・国籍は含みません。",
        fit: "提案のたびに経歴書の体裁を整え直している企業。",
      },
      {
        id: "meeting",
        name: "Web 会議の時間無制限",
        lead: "コンソール内の Web 会議を時間制限なしで利用。",
        body: "面談は人材本人にログイン不要の参加 URL を送るだけ。商談に紐づかない一般の Web 会議も作成できます。",
        fit: "面談・社内打合せを1つの画面で済ませたい企業。",
        basic: "基本版は1回40分で自動終了（終了後10分は再開不可）。",
      },
      {
        id: "analytics",
        name: "分析・CSV エクスポート",
        lead: "商談ファネル・反応状況・市場単価レンジを可視化し、CSV で出力。",
        body: "申込→承認→面談→契約の転換率、自社案件・人材ごとの反応、スキル×都道府県の匿名単価統計（母数5件以上）を確認できます。",
        fit: "営業活動を数字で振り返り、報告資料を作りたい企業。",
      },
    ],
  },
  {
    id: "security",
    title: "統制とサポート",
    summary: "情報システム部門の要件に応えるセキュリティ機能と、優先対応のサポートです。",
    features: [
      {
        id: "mfa",
        name: "2要素認証の必須化",
        lead: "認証アプリによる2要素認証を企業全体に必須化。",
        body: "2要素認証そのものは基本版でも利用でき、PRO 版では未設定の担当者にログイン時の設定を強制できます。",
        fit: "セキュリティポリシーで多要素認証が求められる企業。",
      },
      {
        id: "ip",
        name: "IP アドレス制限・SSO・監査ログ出力",
        lead: "接続元の制限、既存 ID 基盤でのログイン、監査ログの CSV／JSON 出力。",
        body: "IP 制限は設定者の現在 IP を含むリストのみ保存可。SSO は OIDC／SAML に対応し、既存の担当者とメールで突合します。監査ログは期間指定で出力でき、月次の送付リンクも受け取れます（順次提供）。",
        fit: "ログイン統制や監査対応が必要な中堅以上の企業。",
      },
      {
        id: "support",
        name: "優先サポートと導入オンボーディング",
        lead: "お問合せは優先対応（目安1営業日）。導入時はオンライン60分のオンボーディング。",
        body: "取込の運用設計、書式テンプレートの作成、保存検索の設定などを初回にまとめてご案内します。",
        fit: "導入を短期間で軌道に乗せたい企業。",
      },
    ],
  },
];

const FAQ: { q: string; a: string }[] = [
  {
    q: "PRO 版の料金はいくらですか。",
    a: "月額 39,800円（税別）で担当者5名まで含みます。6名以降は1名につき 4,000円/月。月払いのみで、請求書払い（月末締め・翌月末振込）です。日割りはありません。",
  },
  {
    q: "基本版のまま使い続けることはできますか。",
    a: "できます。基本版は掲載料・月額費用・成約手数料すべて0円で、登録から成約・稼働管理までの基本機能を今後も無料で提供します。PRO 版は上乗せ機能です。",
  },
  {
    q: "PRO 版はいつから申し込めますか。",
    a: "2026年12月4日から受け付けます。企業登録画面のプラン選択、または会社マイページの「プラン・請求」から申請し、運営の確認後に有効化します。利用開始当月は無料で、翌月分から請求します。",
  },
  {
    q: "AI 人材分析に個人情報は渡りますか。",
    a: "人材分析では公開画面と同じ匿名情報のみを AI に渡し、氏名・実額単価・年代・国籍・最寄駅・連絡先は含めません。スキルシート改善提案だけは自社人材の取込原文を参照しますが、作成された概要案に氏名・企業名・連絡先が含まれないことをシステムが確認してから表示します。",
  },
  {
    q: "解約するとデータはどうなりますか。",
    a: "当月末までに解約申請すると翌月から基本版に戻ります。登録した案件・人材・商談のデータは削除されず、基本版の範囲でそのまま利用できます。",
  },
  {
    q: "お試しはできますか。",
    a: "30日間のお試し期間があります。期間が終わると自動的に基本版に戻り、データは保持されます。",
  },
];

const jsonLd = [
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: `${SITE_NAME} PRO版`,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    url: `${SITE_URL}/pro`,
    description: DESCRIPTION,
    offers: {
      "@type": "Offer",
      price: "39800",
      priceCurrency: "JPY",
      url: `${SITE_URL}/pricing`,
      availabilityStarts: "2026-12-04",
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        price: "39800",
        priceCurrency: "JPY",
        billingDuration: "P1M",
        valueAddedTaxIncluded: false,
      },
    },
    featureList: GROUPS.flatMap((g) => g.features.map((f) => f.name)),
    publisher: { "@type": "Organization", name: SITE_NAME, url: SITE_URL },
  },
  {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  },
  {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${SITE_URL}/login` },
      { "@type": "ListItem", position: 2, name: "料金", item: `${SITE_URL}/pricing` },
      { "@type": "ListItem", position: 3, name: "PRO版の機能", item: `${SITE_URL}/pro` },
    ],
  },
];

export default function ProFeaturesPage() {
  return (
    <main className="min-h-screen bg-white text-slate-900">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <PublicHeader />

      <section className="relative overflow-hidden bg-gradient-to-b from-amber-50 via-white to-white">
        <div aria-hidden className="pointer-events-none absolute -left-24 -top-24 h-80 w-80 rounded-full bg-amber-200/40 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -right-20 top-40 h-96 w-96 rounded-full bg-indigo-200/50 blur-3xl" />
        <div className="relative mx-auto max-w-5xl px-4 py-10 lg:px-6 lg:py-16">
          <nav aria-label="パンくず" className="text-xs text-slate-500">
            <Link href="/login" className="hover:text-indigo-800">{SITE_NAME}</Link>
            <span className="mx-1.5">/</span>
            <Link href="/pricing" className="hover:text-indigo-800">料金</Link>
            <span className="mx-1.5">/</span>
            <span className="text-slate-700">PRO版の機能</span>
          </nav>
          <div className="mt-6 text-center">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-700">PRO Features</p>
            <h1 className="mt-2 text-2xl font-bold sm:text-3xl">PRO版の機能 — SES営業を速く・多く・自動で</h1>
            <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-slate-600">
              SES DirectMatch の基本版は、案件・人材の登録からAIマッチング、商談、契約、稼働管理まで無料で使えます。PRO版はその上に、
              <b>AI 人材分析</b>・<b>一括取込</b>・<b>新着アラート</b>・<b>一斉スカウト</b>・<b>スキルシート再生成</b>・<b>相手企業名の明示</b>・<b>分析</b>・<b>セキュリティ統制</b>
              を加え、SES営業の「探す・口説く・決める」を速くします。月額 39,800円（税別・担当者5名込み）。
            </p>
            <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link href="/apply" className="rounded-full bg-amber-600 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-amber-600/30 hover:bg-amber-700">
                企業登録して PRO 版を申し込む
              </Link>
              <Link href="/pricing" className="rounded-full border border-slate-300 px-6 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
                料金と機能比較表を見る
              </Link>
            </div>
          </div>

          {/* 目次 */}
          <nav aria-label="機能の目次" className="mt-10 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-bold text-slate-500">このページの内容</p>
            <ul className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              {GROUPS.map((g) => (
                <li key={g.id}>
                  <a href={`#${g.id}`} className="font-medium text-indigo-800 hover:underline">{g.title}</a>
                  <span className="ml-2 text-xs text-slate-500">{g.features.map((f) => f.name).join("・")}</span>
                </li>
              ))}
              <li>
                <a href="#faq" className="font-medium text-indigo-800 hover:underline">よくある質問</a>
              </li>
            </ul>
          </nav>

          {/* 機能グループ */}
          {GROUPS.map((g) => (
            <section key={g.id} id={g.id} className="mt-12 scroll-mt-20">
              <h2 className="flex items-center gap-2 text-xl font-bold">
                <span className="rounded bg-amber-600 px-1.5 py-0.5 text-[10px] font-bold text-white">PRO</span>
                {g.title}
              </h2>
              <p className="mt-2 text-sm text-slate-600">{g.summary}</p>
              <div className="mt-5 grid gap-4 md:grid-cols-2">
                {g.features.map((f) => (
                  <article key={f.id} id={f.id} className="scroll-mt-20 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <h3 className="text-base font-bold text-slate-900">{f.name}</h3>
                    <p className="mt-1 text-sm font-medium text-amber-800">{f.lead}</p>
                    <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.body}</p>
                    <dl className="mt-3 space-y-1 text-xs text-slate-500">
                      <div className="flex gap-2">
                        <dt className="shrink-0 font-bold text-slate-600">こんな企業に</dt>
                        <dd>{f.fit}</dd>
                      </div>
                      <div className="flex gap-2">
                        <dt className="shrink-0 font-bold text-slate-600">基本版では</dt>
                        <dd>{f.basic ?? "利用できません。"}</dd>
                      </div>
                    </dl>
                  </article>
                ))}
              </div>
            </section>
          ))}

          {/* 個人情報の扱い */}
          <section className="mt-12 rounded-2xl border border-slate-200 bg-slate-50 p-5 text-sm leading-relaxed text-slate-700">
            <h2 className="text-base font-bold text-slate-900">プランにかかわらず守られること</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>人材本人の氏名・実額単価・企業の実名は、双方承認（商談開始）後にのみ相互・同時に開示されます。</li>
              <li>性別・顔写真・民族は検索・マッチングに使いません。AI 分析も匿名情報のみを使います。</li>
              <li>商流は最大一社下まで。無承認の再仲介・再転載は禁止です。</li>
              <li>成約手数料は基本版・PRO版とも0円です。</li>
            </ul>
          </section>

          {/* FAQ */}
          <section id="faq" className="mt-12 scroll-mt-20">
            <h2 className="text-xl font-bold">よくある質問</h2>
            <div className="mt-4 space-y-3">
              {FAQ.map((f) => (
                <details key={f.q} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <summary className="cursor-pointer text-sm font-bold text-slate-900">{f.q}</summary>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.a}</p>
                </details>
              ))}
            </div>
          </section>

          {/* CTA */}
          <section className="mt-12 rounded-2xl border-2 border-amber-500 bg-white p-6 text-center shadow-md shadow-amber-500/10">
            <h2 className="text-lg font-bold">まずは無料の基本版から。PRO版は 2026年12月4日 受付開始</h2>
            <p className="mt-2 text-sm text-slate-600">
              企業登録は今日から使えます。PRO版は企業登録画面のプラン選択、または会社マイページの「プラン・請求」からお申込みください。
            </p>
            <div className="mt-5 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link href="/apply" className="rounded-full bg-indigo-700 px-6 py-3 text-sm font-bold text-white shadow-sm hover:bg-indigo-800">
                無料で企業登録
              </Link>
              <Link href="/about" className="rounded-full border border-slate-300 px-6 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
                サービス紹介を見る
              </Link>
            </div>
          </section>
        </div>
      </section>
      <PublicFooter />
    </main>
  );
}
