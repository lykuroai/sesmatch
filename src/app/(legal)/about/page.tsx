import Link from "next/link";

export const metadata = {
  title: "サービス紹介",
  description:
    "SES DirectMatchのサービス紹介。SES案件の探し方・SES人材の提案・スキルシート作成のAI化・SES単価の相場把握を1つの画面で。案件票・スキルシートをAIが自動整理し、案件⇄人材を双方向マッチング。商流は最大一社下まで、3段階の情報開示。基本版は完全無料。",
  alternates: { canonical: "/about" },
  openGraph: { title: "サービス紹介" },
};

// サービス紹介ドキュメント（営業資料の公開版）: SES DirectMatch + SES-Connector
// 未ログインで閲覧可能。(legal) レイアウト（白カード・max-w-3xl）で表示される

const PAINS = [
  {
    title: "商談先がいつもの取引先だけ",
    body: "案件も人材も、既存の付き合いの中でしか探せない。埋まらない案件・待機人材が発生する。",
  },
  {
    title: "書類整理がぜんぶ手作業",
    body: "日々届く案件票・スキルシートの転記と整理に時間を取られ、営業に使う時間が削られる。",
  },
  {
    title: "個人情報を出すのが怖い",
    body: "スキルシートの共有は情報漏えいと隣り合わせ。どこまで開示してよいか毎回悩む。",
  },
];

const JOURNEY = [
  { title: "取込", body: "書類をAIが自動で項目化" },
  { title: "マッチング", body: "案件⇄人材の双方向で候補を提示" },
  { title: "商談", body: "人材提案・案件紹介を申込み" },
  { title: "双方承認", body: "承認して初めて実名を相互開示" },
  { title: "成約・稼働", body: "条件確認書の締結〜月次の稼働確認まで" },
];

const FEATURES = [
  {
    tag: "AI取込",
    title: "書類を放り込むだけで登録",
    body: "案件票・スキルシートをアップロードや貼り付けで取込。AIがスキル・単価・時期を抽出し、人が確認して確定します。",
  },
  {
    tag: "双方向マッチング",
    title: "案件からも人材からも探せる",
    body: "必須スキル・単価・時期・出社条件で自動判定し、マッチ度を点数表示。候補選びの時間を大幅に短縮します。",
  },
  {
    tag: "商談管理",
    title: "申込みから成約まで記録が残る",
    body: "商談の申込み・承認・面談調整・メッセージ・条件確認書・稼働確認まで、経緯がすべて一箇所に残ります。",
  },
];

const COMPARE: [string, string, string][] = [
  ["向いている会社", "すぐに始めたい／手元にサーバを持ちたくない", "案件・人材データを自社環境に置きたい／書類の全量整理から始めたい"],
  ["データの置き場所", "プラットフォーム上で管理（テナント分離・段階開示で保護）", "全量は自社環境。商談に出す分だけを公開送信"],
  ["AI解析", "プラットフォームのAIが解析（追加費用なし）", "自社契約のAI（クラウド／社内LLM）で解析"],
  ["準備", "企業登録のみ。ブラウザだけで利用可", "企業登録＋一般的なPCにインストール（約5分）"],
  ["費用", "完全無料（基本版）", "完全無料（基本版・Connector本体も無料）"],
];

export default function AboutPage() {
  return (
    <article className="text-sm leading-relaxed text-stone-700">
      {/* ヒーロー */}
      <p className="inline-block rounded-full border border-orange-700 px-3 py-0.5 text-xs font-bold tracking-wider text-orange-800">
        AI人材・案件ダイレクトマッチングプラットフォーム
      </p>
      <p className="mt-4 text-2xl font-extrabold text-orange-800">SES DirectMatch</p>
      <h1 className="mt-1 text-2xl font-extrabold leading-snug text-stone-900 sm:text-3xl">
        案件と人材を、余計な商流なしで直接つなぐ。
      </h1>
      <p className="mt-4 max-w-2xl">
        SES DirectMatch は、SES企業同士が案件と人材を直接マッチングし、商談・面談・成約・稼働管理までを
        一つのプラットフォームで完結できるサービスです。データを自社に置いたまま使える連携ツール
        「SES-Connector」も無料で提供しています。
      </p>

      {/* お悩み */}
      <h2 className="mt-10 text-lg font-extrabold text-stone-900">SESの営業現場、こうなっていませんか</h2>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {PAINS.map((p) => (
          <div key={p.title} className="rounded-lg border border-stone-200 bg-stone-50 p-4">
            <p className="font-bold text-stone-900">{p.title}</p>
            <p className="mt-1 text-xs text-stone-500">{p.body}</p>
          </div>
        ))}
      </div>

      {/* 課題別の使い方（SES 案件の探し方／人材の提案／スキルシート作成／単価の相場。2026-11-09 郭指示） */}
      <h2 className="mt-10 text-lg font-extrabold text-stone-900">SES営業の課題別に見る、DirectMatch の使い方</h2>
      <div className="mt-4 space-y-4">
        <div>
          <h3 className="font-bold text-stone-900">SES案件の探し方: 電話・メールの聞き回りから、検索とAIマッチングへ</h3>
          <p className="mt-1">
            公開中の SES案件をスキル・単価・勤務地・開始時期で検索でき、自社人材を起点に AI マッチングを実行すると、ハードフィルターを通過した案件が適合度の点数付きで並びます。
            PRO 版では検索条件を保存して、新着案件をメールで受け取れます。
          </p>
        </div>
        <div>
          <h3 className="font-bold text-stone-900">SES人材の提案: 不足条件まで正直に、根拠を添えて</h3>
          <p className="mt-1">
            他社の公開案件に自社人材を提案するときは、適合した条件・不足している条件と、AI が文章化したマッチ理由をそのまま添えて商談を申し込めます。
            同一人材×同一案件の重複応募はブロックされ、氏名・実額単価は双方承認後にだけ開示されます。
          </p>
        </div>
        <div>
          <h3 className="font-bold text-stone-900">スキルシート作成: 貼り付けるだけで AI が項目化</h3>
          <p className="mt-1">
            受け取ったスキルシート・経歴書・紹介メールを貼り付けるかアップロードすると、AI がスキル・経験年数・工程・役割・業種を抽出し、人手確認のうえ登録されます。
            PRO 版では登録情報から自社書式のスキルシートを PDF／Excel で再生成でき、AI が匿名概要の改善案と記載漏れの指摘も出します。
          </p>
        </div>
        <div>
          <h3 className="font-bold text-stone-900">SES単価の相場: 公開案件の集計で、根拠のある単価交渉を</h3>
          <p className="mt-1">
            PRO 版の分析画面では、公開中案件の単価上限をスキル×都道府県で集計した市場単価レンジ（下位25%・中央値・上位25%、母数5件以上）を確認できます。
            自社人材の希望単価帯が相場のどこに位置するか、交渉で使える論点は何かを AI が助言します。
            <Link href="/pro" className="ml-1 text-orange-800 underline">PRO版の機能</Link>
          </p>
        </div>
      </div>

      {/* DirectMatch */}
      <h2 className="mt-10 text-lg font-extrabold text-stone-900">探す・商談する・成約する。全部ここで</h2>
      <div className="mt-4 overflow-x-auto">
        <div className="flex min-w-[640px] items-stretch gap-2">
          {JOURNEY.map((s, i) => (
            <div key={s.title} className="flex flex-1 items-center gap-2">
              <div className="flex-1 rounded-lg border border-stone-200 bg-white p-3 text-center">
                <p className="font-bold text-stone-900">{s.title}</p>
                <p className="mt-0.5 text-xs leading-snug text-stone-500">{s.body}</p>
              </div>
              {i < JOURNEY.length - 1 && <span className="shrink-0 font-extrabold text-stone-400">→</span>}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {FEATURES.map((f) => (
          <div key={f.title} className="rounded-lg border border-stone-200 bg-white p-4">
            <span className="inline-block rounded bg-orange-50 px-2 py-0.5 text-[10px] font-bold tracking-wider text-orange-800">
              {f.tag}
            </span>
            <p className="mt-2 font-bold text-stone-900">{f.title}</p>
            <p className="mt-1 text-xs text-stone-500">{f.body}</p>
          </div>
        ))}
      </div>

      {/* SES-Connector */}
      <h2 className="mt-10 text-lg font-extrabold text-stone-900">
        SES-Connector — データを自社に置いたまま使う選択肢
      </h2>
      <p className="mt-2">
        「データは預けたくない。でも商談先は広げたい」に応える無料の連携ツールです。
        案件票・スキルシートは自社のPC・サーバで管理し、商談に出したい1件だけを公開送信します。
      </p>
      <div className="mt-4 grid grid-cols-1 items-stretch gap-3 sm:grid-cols-[1fr_auto_1fr]">
        <div className="rounded-xl border-2 border-emerald-700 bg-emerald-50 p-4">
          <p className="font-extrabold text-emerald-800">自社環境（SES-Connector）</p>
          <p className="text-xs text-stone-500">お使いのPC・社内サーバで動作 — データはここに残ります</p>
          <ul className="mt-2 space-y-1.5 text-xs">
            <li className="rounded bg-white p-2">書類を取込（アップロード・貼り付け・フォルダ投入）</li>
            <li className="rounded bg-white p-2">個人情報を自動マスキングしてから自社契約のAIで整理</li>
            <li className="rounded bg-white p-2">ローカル在庫として一覧・編集・管理</li>
            <li className="rounded bg-white p-2">公開案件・公開人材の検索とマッチ度表示もローカル画面から</li>
          </ul>
        </div>
        <div className="flex items-center justify-center px-1 font-bold tracking-widest text-stone-700 sm:flex-col">
          <span className="sm:rotate-0">→</span>
          <span className="mx-1 text-xs sm:mx-0 sm:my-1 sm:[writing-mode:vertical-rl]">公開送信</span>
          <span>→</span>
        </div>
        <div className="rounded-xl border-2 border-orange-700 bg-orange-50 p-4">
          <p className="font-extrabold text-orange-800">SES DirectMatch</p>
          <p className="text-xs text-stone-500">商談に出すと決めた分だけが、ここに掲載されます</p>
          <ul className="mt-2 space-y-1.5 text-xs">
            <li className="rounded bg-white p-2">匿名で掲載・検索（氏名・単価実額は非公開）</li>
            <li className="rounded bg-white p-2">人材提案・案件紹介で商談を申込み</li>
            <li className="rounded bg-white p-2">双方承認で実名・実額を相互開示</li>
            <li className="rounded bg-white p-2">成約・稼働まで一貫管理（完全無料）</li>
          </ul>
        </div>
      </div>
      <p className="mt-3 text-xs text-stone-500">
        公開前に内容を画面で確認・修正できるので、意図しない情報が外に出ることはありません。
        無料・オープンソース（MITライセンス）で、ソースコードは{" "}
        <a
          href="https://github.com/lykuroai/lykuro-connector"
          target="_blank"
          rel="noopener noreferrer"
          className="text-orange-800 underline"
        >
          GitHub
        </a>
        で全て公開しています。
      </p>

      {/* 使い方比較 */}
      <h2 className="mt-10 text-lg font-extrabold text-stone-900">使い方は2通り</h2>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-xs">
          <thead>
            <tr>
              <th className="w-28 border border-stone-200 bg-stone-50 p-2"></th>
              <th className="border border-stone-200 bg-stone-50 p-2 text-left font-bold text-orange-800">
                Webコンソールだけで使う
              </th>
              <th className="border border-stone-200 bg-stone-50 p-2 text-left font-bold text-emerald-800">
                SES-Connector と組み合わせる
              </th>
            </tr>
          </thead>
          <tbody>
            {COMPARE.map(([label, a, b]) => (
              <tr key={label}>
                <th className="whitespace-nowrap border border-stone-200 bg-stone-50 p-2 text-left font-bold">
                  {label}
                </th>
                <td className="border border-stone-200 p-2">{a}</td>
                <td className="border border-stone-200 p-2">{b}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 安心設計 */}
      <h2 className="mt-10 text-lg font-extrabold text-stone-900">個人情報は、段階開示とテナント分離で守ります</h2>
      <ol className="mt-3 list-decimal space-y-1 pl-5">
        <li>
          <b className="text-orange-800">掲載・検索</b> —
          年代・スキル・単価帯などの匿名情報のみ。氏名・単価実額・企業名は非公開
        </li>
        <li>
          <b className="text-orange-800">双方承認</b> —
          商談をお互いが承認したときに初めて、氏名・実額・企業名を同時に相互開示
        </li>
        <li>
          <b className="text-orange-800">成約</b> — 条件確認書の締結から稼働確認までプラットフォームが記録
        </li>
      </ol>
      <p className="mt-3 text-xs text-stone-500">
        このほか、企業データの行レベル分離（他社からは見えない）、AI解析前の個人情報匿名化、参加企業の登録審査（重複・実在性の自動チェック）、
        再転載・無承認再仲介の通報窓口など、企業間取引を安全に保つ仕組みを備えています。
        商流は最大一社下までに制限し、多重下請けを防ぎます。
      </p>

      {/* 料金 */}
      <h2 className="mt-10 text-lg font-extrabold text-stone-900">基本版は完全無料です</h2>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border-2 border-orange-700 bg-white p-5">
          <p className="font-extrabold text-stone-900">SES DirectMatch 基本版</p>
          <p className="text-3xl font-extrabold text-orange-800">完全無料</p>
          <p className="text-xs text-stone-500">登録・掲載・検索・商談から成約・稼働管理まで、すべて0円</p>
          <ul className="mt-2 list-disc pl-5 text-xs text-stone-500">
            <li>掲載料・月額費用・成約手数料はすべて0円</li>
            <li>成約しても稼働が始まっても、費用は発生しません</li>
            <li>現在提供中の全機能を基本版としてご利用いただけます</li>
            <li>
              さらに AI 人材分析・一括取込・新着アラートなどを使う <Link href="/pro" className="text-orange-800 underline">PRO版</Link>（月額39,800円・税別）もあります
            </li>
          </ul>
        </div>
        <div className="rounded-xl border-2 border-emerald-700 bg-white p-5">
          <p className="font-extrabold text-stone-900">SES-Connector</p>
          <p className="text-3xl font-extrabold text-emerald-700">¥0</p>
          <p className="text-xs text-stone-500">無料・オープンソース（MITライセンス）</p>
          <ul className="mt-2 list-disc pl-5 text-xs text-stone-500">
            <li>ソースコードは GitHub で全公開</li>
            <li>利用台数・件数の制限なし</li>
            <li>AI利用料（自社契約分）のみ各社負担</li>
          </ul>
        </div>
      </div>

      {/* 導入の流れ */}
      <h2 className="mt-10 text-lg font-extrabold text-stone-900">今日申し込んで、今日から使えます</h2>
      <ol className="mt-3 space-y-2">
        {[
          ["企業登録を申込み", "企業情報を入力し、メールアドレス確認のうえ登録（審査は自動・その場で完了）", false],
          ["すぐに利用開始", "登録完了後すぐに、ブラウザで案件・人材の登録と商談を開始できます", false],
          ["（任意）SES-Connector を導入", "会社マイページの案内から約5分でインストール。データを自社に置く運用に切り替えられます", true],
        ].map(([title, body, optional], i) => (
          <li key={String(title)} className="flex gap-3">
            <span
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${optional ? "bg-emerald-700" : "bg-orange-700"}`}
            >
              {i + 1}
            </span>
            <div>
              <p className="font-bold text-stone-900">{title}</p>
              <p className="text-xs text-stone-500">{body}</p>
            </div>
          </li>
        ))}
      </ol>

      {/* CTA */}
      <div className="mt-10 rounded-xl bg-stone-900 p-6 text-stone-100">
        <p className="text-lg font-extrabold text-white">埋まらない案件と待機人材に、新しい出会いを</p>
        <p className="mt-1 text-xs text-stone-400">
          登録から商談まで無料です。まずは自社の案件・人材を掲載して、どんな商談が来るかお確かめください。
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link
            href="/apply"
            className="rounded bg-orange-700 px-5 py-2 text-sm font-bold text-white hover:bg-orange-800"
          >
            企業登録を申し込む（無料）
          </Link>
          <a
            href="https://github.com/lykuroai/lykuro-connector"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded border border-stone-500 px-5 py-2 text-sm font-bold text-stone-100 hover:bg-stone-800"
          >
            SES-Connector（GitHub）
          </a>
        </div>
      </div>

      <p className="mt-6 text-center text-xs text-stone-400">
        SES DirectMatch（ses.lykuro.ai）／ SES-Connector ｜ 運営: 株式会社ｅビジネスソリューション
      </p>
    </article>
  );
}
