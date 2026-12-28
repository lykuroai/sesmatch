# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## リポジトリの現状

仕様書 `ses_matching_platform_complete_spec_v2_0.md`（v2.0）がすべての設計・実装の正となるドキュメント。**Phase 1〜3 をすべて実装済み**（技術スタック: Next.js 15 App Router + Hono + Prisma + PostgreSQL + Tailwind v4、TypeScript フルスタック）。

なお、git リポジトリのルートは `/home/kaku`（ホームディレクトリ全体）であり、このディレクトリ専用のリポジトリではない点に注意。

## 開発コマンド

```bash
npm run db:up             # PostgreSQL 起動（Docker、ポート5433）
npm run db:migrate        # Prisma マイグレーション
npm run db:seed           # デモデータ投入（A社/B社、owner-a@example.com / password123 等）
npm run dev               # 開発サーバー（localhost:3000）
npm test                  # vitest 単体テスト（マッチング・PII・手数料・状態遷移の純粋ロジック）
npm run test:integration  # §34 必須テストの統合テスト（専用DB sesmatch_test を自動作成）
npm run build             # 本番ビルド
```

単一テスト実行: `npx vitest run tests/matching.test.ts`

- LLM の選択（`src/server/pipeline/llm.ts` の `getLlmGateway`、優先順）: ① `LLM_BASE_URL` — OpenAI 互換 API（`llm-openai.ts`。現在 `https://api.lykuro.ai/v1` + `deepseek/deepseek-v4-flash`。**`LLM_API_KEY` の設定が必要**）② `ANTHROPIC_API_KEY` — Claude API（`llm-claude.ts`、`claude-opus-5` 構造化出力）③ どちらもなければ正規表現モック
- 運営コンソール: `/admin`（`PLATFORM_ADMIN_TOKEN` でログイン）で企業承認（CSV取込由来と、申込の入力内容チェックで確認待ちになった企業。申込フローは2026-08-22から自動審査で原則即時開通）・通報対応。API は `/api/v1/operations/*`（`X-Admin-Token` ヘッダ）
- システムエラーログ（§33.1、2026-09-06追加）: `src/server/system-error/`（`reportSystemError`。純粋ロジックは `logic.ts`、テスト `tests/system-error.test.ts`）。LLM・取込・API（`app.onError`）・画面（`src/instrumentation.ts` の `onRequestError`）・メール失敗を `system_error_logs` に記録し、`OPERATIONS_MAIL` へ通知（同一内容は30分抑制）。運営コンソール `/admin#errors` で一覧・確認済み化。書類側の取込失敗（`KIND_MISMATCH` 等）は記録しない。記録に個人情報を含めないこと
- 企業申込は2段階（2026-11-04変更）: `/apply` でメールのみ受付 → 登録用URL（トークン・24時間有効、`email_verifications`）をメール送付 → `/apply/register?token=` で残り項目を入力して `POST /companies/applications`（`emailVerificationToken`。メールはトークンから確定）。ロジックは `src/server/services/companies.ts` の `requestEmailVerificationLink` / `getEmailVerificationByToken` / `applyCompany`
- **企業申込の入力内容チェック（2026-12-26 郭指示。テスト・いたずら入力の防止）**: `applyCompany` で ①決定的チェック（`src/server/services/company-validity.ts` の `judgeCompanyValidity`、純粋関数。意味のない企業名・法人格なしの法人名・法人番号の検査用数字不一致・市区町村/番地のない所在地・意味のない代表者氏名は `VALIDATION_ERROR` で不受理）②**法人は法人番号必須**、国税庁 法人番号システム Web-API で登録情報と照合（`services/houjin-bangou.ts` の `lookupCorporateNumber` ＋ `judgeRegistryMatch`。登録なし・閉鎖済み・商号不一致は不受理、都道府県の不一致は確認待ち。**環境変数 `HOUJIN_BANGOU_APP_ID`（国税庁発行のアプリケーション ID）未設定・API 障害時は照会をスキップ**）③LLM の妥当性判定（`pipeline/llm-company-validity.ts`。企業形態・企業名・所在地のみ送信、未設定・障害時はスキップ）。疑わしい申込（名称に「テスト」等を含む／都道府県不一致／LLM 判定）は拒否せず `APPLIED`（運営の確認待ち）で作成し、申込者へ「確認中」メール・`OPERATIONS_MAIL` へ通知、運営コンソール「企業承認」の承認で開通（API 応答の `pendingReview`）。問題なければ従来どおり即時開通。テスト `tests/company-validity.test.ts`・`tests/integration/company-apply-validity.test.ts`
- **個人事業者の携帯電話番号認証（SMS。2026-12-27 郭指示）**: 新規登録画面で「個人事業者」を選ぶと携帯電話番号の SMS 認証が必須（法人は対象外）。`POST /companies/applications/phone-verification`（認証コード送信・再送）→ `…/phone-verification/confirm`（照合）→ `POST /companies/applications` の `mobilePhone`（`applyCompany` が「この代表メールで認証済みの番号」かを `isPhoneVerified` で確認し、`Company.mobilePhone`（`@unique`＝1番号1事業者）・`mobileVerifiedAt` に保存）。ロジックは `src/server/services/phone-verification.ts`（6桁・10分有効・入力5回まで・再送60秒間隔・24時間5回まで（メール単位と同じ番号宛の合計）。コードはハッシュ保存、番号は監査・ログに残さない）、番号の正規化は `src/lib/mobile-phone.ts`（純粋関数、クライアントからも import）、送信は `src/server/sms.ts`（**環境変数 `SMS_PROVIDER=sns` で Amazon SNS**（IAM `sns:Publish`、任意 `SMS_SENDER_ID`）。`mock` はログのみ。**未設定のとき本番（NODE_ENV=production）は SMS 不可＝個人事業者の登録を受け付けない**、開発・テストは mock でサーバーログに認証コードを出す）。番号は運営コンソールの企業承認・企業一覧にのみ表示。既存の個人事業者には遡って求めない。テスト `tests/mobile-phone.test.ts`・`tests/integration/phone-verification.test.ts`
- **不正アクセス対策（2026-12-27 郭指示。12-25 の外部からの大量走査・不正登録を受けて）**: ①試行回数の制限 `src/server/auth/rate-limit.ts`（`RateLimiter`。メモリ上で数えるため1プロセス前提・再起動で数え直し）: ログイン失敗は接続元 IP 単位15分20回・メールアドレス単位15分10回（2要素の失敗も IP に加算、成功でメール側を数え直し）、運営トークンの不一致は IP 単位15分60回（運営コンソールは1回の入力で API を6本呼ぶ）、登録用URLの送信依頼は IP 単位1時間10回。超過は `429 RATE_LIMITED`（正しいパスワード・トークンでも不可）。`LoginFailed`／`LoginSucceeded` の監査に接続元 `ip` を記録、運営トークンの不一致は `OperationsAuthFailed` で監査（トークンの値は残さない）②使い捨てメールアドレスの拒否 `src/lib/disposable-email.ts`（`isDisposableEmail`。一覧は代表的なもののみ、見つけたら追記）を `requestEmailVerificationLink` で判定 ③nginx のアクセスログに実際の接続元を記録（`deploy/nginx-sesmatch.conf` の `log_format sesmatch`。`xff=`＝X-Forwarded-For、`cf=`＝Cloudflare の CF-Connecting-IP。`$remote_addr` は ALB の内部 IP）。テスト `tests/rate-limit.test.ts`・`tests/integration/rate-limit.test.ts`（先頭で `resetRateLimits()`）
- **日本以外からのアクセス禁止（2026-12-28 郭指示。12-27 の海外からの不正登録・API 探索を受けて）**: `deploy/nginx-sesmatch.conf` の `map`（`$sesmatch_block`）で、Cloudflare の `CF-IPCountry` が JP 以外（T1・XX を含む）の要求を 403。例外は公開ページ・静的ファイルの GET/HEAD のみ（Google の検索・広告クローラーのため。**公開ページを増やしたら `$sesmatch_public_path` にも追記**）。ヘッダーなし（ALB ヘルスチェック・サーバー内）は対象外。アクセスログに `country=` を記録。本番への反映は conf を `/etc/nginx/sites-available/sesmatch` へ置いて `nginx -t` → reload（アプリのリリースとは別）
- **企業の無効化（2026-12-26 郭指示）**: 運営コンソール企業一覧の「無効」／「有効に戻す」（`PUT /operations/companies/:id/enabled`、`setCompanyEnabledByOperations`）。無効化は `Company.status=SUSPENDED`（ログイン・セッション・API トークン不可）＋公開中の人材・案件を停止中にする。データは削除しない。有効化しても人材・案件は自動で再公開しない。企業の削除は従来どおり業務データがあると不可。運営コンソール「メール配信」は未開通（承認待ち・無効）の企業の担当者を宛先一覧に出さず、指定されても配信しない（`listAllMembersByOperations`／`sendBroadcastMailByOperations` の `excluded`）
- 人材・案件の更新は `PUT /api/v1/engineers/:id` / `PUT /api/v1/projects/:id`（skills 全置換）。編集画面は詳細ページの「編集」から
- **営業担当（2026-11-10 郭指示）**: 人材・案件に `salesMemberId`（自社のアクティブな担当者）。スカウト・提案・メッセージの受信通知メールの第一宛先（営業担当 → 登録者 → 最終更新者 → 承認権限者全員の順に最初に有効な人）。登録時の既定は操作者（取込確定も同様）、更新で未指定なら現状維持、`null` で空。検証・選択肢は `src/server/services/sales-member.ts`。登録・編集フォームの「営業担当」セレクト、詳細画面に表示（自社のみ）。受信通知メールには相手対象の情報（提案=人材の Level 1 情報、スカウト=案件情報、`src/server/entries/notify-text.ts`）と申込者からのメッセージ（スカウト文・自由記述）を載せる。テスト `tests/integration/sales-member.test.ts`
- 取込の確定は確認フォーム（`ConfirmIngestionForm`）で抽出値を修正してから `POST /ingestions/:id/confirm` に `{name, confirmed}` を送る
- **PRO版（有料プラン。2026-11-04 段階A実装）**: 仕様は `ses_directmatch_pro_spec_v1_0.md`。プランは `Company.plan`（FREE/TRIAL/PRO）＋`planExpiresAt`、判定は `src/server/plan/features.ts` の `hasFeature(auth, key)`（期限切れは要求ごとに FREE 扱い。`AuthContext.plan` は実効プラン）。API は `requireFeature(key)` で `403 PLAN_REQUIRED`。数量上限は `src/server/plan/limits.ts`（基本版は当面無制限）。プラン変更は運営コンソール「企業一覧 > プラン」のみ（`PUT /operations/companies/:id/plan`）。段階A の機能: 相手企業名の明示（`services/partners.ts` の `visibleCompanyNames`。PRO は全他社の掲載企業名、基本版は取引先登録のみ）、一括取込（`POST /ingestions/bulk`、最大20ファイル。人材書類の複数名分割は `llmGateway.splitEngineerSheets` ＋ `split.ts` の `splitEngineerSegments`）、保存検索と新着アラート（`services/saved-searches.ts`。評価は `src/instrumentation.ts` の `register()` → `src/server/plan/scheduler.ts` が15分ごとに内部 API `POST /internal/jobs/alerts` を自プロセスへ呼ぶ。`ALERT_SCHEDULER=0` で停止。**instrumentation の import 連鎖に Node 固有 API・Prisma・OCR を入れないこと**（Edge 向けコンパイルで失敗する））、分析・エクスポート（`services/analytics.ts`、画面 `/analytics`、市場単価は母数5件未満を非表示）、PRO 請求（`src/server/billing/plan-fee.ts` 純粋関数 ＋ `services/plan-billing.ts`。運営コンソール「PRO請求」で月次一括生成・消込、企業側は会社マイページ「プラン・請求」`/company/plan`（「成約手数料」画面 `/billing` は 2026-11-05 郭指示で廃止・`/company/plan` へ転送）と `/billing/plan-invoices/:id`）、優先サポート（`Inquiry.priority`）。料金ページ `/pricing`、特商法表記 `/tokushoho`。テストは `tests/plan*.test.ts`・`tests/saved-search.test.ts`・`tests/analytics.test.ts`・`tests/integration/{plan,bulk-ingest,saved-search,analytics,plan-billing}.test.ts`
- **PRO版 段階B（2026-11-04 実装）**: 一斉スカウト（`services/scouts.ts`。20名/回・50件/日、本文は最初の `EntryMessage`、AI 下書きは `llmGateway.draftScoutMessage`、既読は `EntryMessage.readAt` を商談詳細を開いたときに `markMessagesRead` で記録。画面は人材一覧のチェック＋`BulkScoutPanel`、履歴 `/entries/scouts`）、スキルシート再生成（`services/skill-sheet.ts`。印刷用 `/engineers/:id/sheet`＋Excel `GET /engineers/:id/skill-sheet/export`。実名版は自社=PII権限／他社=Level 2 開示済みのみ。テンプレート `/company/skill-sheet-templates` 3件/社）、Slack/Teams Webhook（`services/webhooks.ts`。URL は `src/server/crypto.ts` で AES-GCM 暗号化（鍵 `DATA_ENCRYPTION_KEY` 未設定時は `SESSION_SECRET` 派生）。`dispatchWebhooks(companyId, payload)` を entries/contracts/saved-searches から呼ぶ。本文は Level 1 のみ。連続10回失敗で停止）、2要素認証（`src/server/auth/totp.ts` 純粋 TOTP ＋ `auth/mfa.ts`。基本版にも提供、必須化は PRO。`AuthContext.mfaEnabled/mfaRequired`、API 認証ミドルウェアで `403 MFA_REQUIRED`、コンソール layout は `MfaRequiredGate`。ログインは `/auth/login` → `mfaRequired` なら `/auth/login/mfa`）、API トークン上限（FREE 2本／PRO 10本、`limits.ts`）、Web 会議（`src/server/meeting/jitsi.ts` JWT（HS256）＋ `services/meetings.ts`。環境変数 `JITSI_DOMAIN`/`JITSI_APP_ID`/`JITSI_APP_SECRET` 未設定なら機能停止。参加 `/entries/:id/meeting/:interviewId`、本人ゲスト `/m/:token`（面談前後1時間）。左メニュー「Web会議」`/meetings` は自社が当事者の面談一覧（`listCompanyInterviews`。今後＋直近7日、参加ボタン付き。2026-11-05 郭指示）。面談の変更は `PUT /interviews/:id`（`rescheduleInterview`。日時のみの変更は会議室・本人 URL を維持して有効時間を移す、Web 会議以外への変更で無効化。画面は商談詳細の面談行「編集」、`InterviewEditForm`。テスト `tests/integration/interview-reschedule.test.ts`）。**Web 会議画面 `/meetings` からの面談登録・編集（2026-11-07 郭指示）**: 上部「面談を登録」（`MeetingCreateForm`、登録先は `listSchedulableEntries`＝双方承認後の商談）と各行の「編集」・会議室操作。**一般の Web 会議（2026-11-07 郭指示）**: 商談に紐づかない会議室 `meeting_rooms`（`MeetingRoom`、`services/meeting-rooms.ts`）。PRO の `interview.manage` が題名・開始予定・メモで作成し（`POST /meetings/rooms`）、社外の相手には共有 URL `/m/<token>`（開始1時間前〜3時間後、`roomGuestWindow`。AES-GCM で暗号化保存し `GET /meetings/rooms/:id/guest-url` で再表示可）を送る。担当者の参加は `/meetings/rooms/:id`。ゲスト用 API・ページは面談用と共通（`peekGuestMeeting`／`joinMeetingAsGuest` が面談→会議室の順に照合）。取消は `POST /meetings/rooms/:id/cancel`（レコードは残る）。テスト `tests/integration/meeting-rooms.test.ts`。**レコードの削除（2026-11-09 郭指示）**: 一般の Web 会議のみ `/meetings` の各行「削除」で物理削除できる（`DELETE /meetings/rooms/:id`、`deleteMeetingRoom`。取消済みも削除可、監査に題名を残さない。部品 `MeetingRoomActions`）。面談（interviews）には削除機能を付けない。**基本版の40分制限（2026-11-09 郭指示）**: Web 会議は基本版にも提供し、基本版が主催する会議（面談は商談の両社とも基本版のとき、一般会議は主催企業が基本版のとき）は最初の参加から40分で自動終了。純粋ロジックは `src/lib/meeting-limit.ts`（`meetingSession`。クライアントからも import するため Node API 禁止）、起点は `interviews.meetingStartedAt`／`meeting_rooms.startedAt`。参加 API（`joinMeeting`／`joinMeetingRoom`／ゲスト）は `limitEndsAt` を返し、終了後10分（`FREE_MEETING_COOLDOWN_MINUTES`）は担当者も `MEETING_NOT_AVAILABLE`（再開時刻入りメッセージ）、その後は担当者の参加で新しい会議室に再開、ゲストは再開不可。画面は `JitsiRoom` の `limitEndsAt` で残り時間表示と自動退出。`hasFeature("web_meeting")` は「時間無制限」の判定にのみ使う。Jitsi 本体は 2026-11-05 に暫定で lykuro-prod-data-node（18.181.207.71、`/data/jitsi`）へ構築。手順・運用は `JITSI-EC2.md`。DNS・SG 開放後に `.env.production` の `JITSI_*` を有効化して反映）
- **PRO版 段階C（2026-11-04 実装）**: IP 制限（`src/server/auth/ip.ts` 純粋ロジック＋`auth/security.ts`。接続元は `X-Forwarded-For` の右端から `TRUSTED_PROXY_HOPS`（既定1、本番 ALB+nginx は2）だけ遡る。`AuthContext.ipAllowList` は PRO のときだけ非空。API ミドルウェア・ログイン・`getAuth()` で判定し `403 IP_NOT_ALLOWED`／`/login?error=ip`。設定者の現在 IP を含まないリストは保存不可。運営の緊急解除 `PUT /operations/companies/:id/security/unlock`）、SSO（`src/server/auth/sso/`。OIDC は PKCE 自前実装で JWKS 検証、SAML は `@node-saml/node-saml`。状態は署名付き Cookie `sesmatch_sso`。`GET /auth/sso/:slug/start` → `GET|POST /auth/sso/callback`。メール一致の既存メンバーのみ、JIT 作成なし。必須化は代表以外のパスワードログインを `403 SSO_REQUIRED` で拒否。設定は `PUT /company/security/sso`、暗号化保存）、監査ログ出力（`services/audit-export.ts`。`GET /audit/export`、月次リンクは署名付きトークン＋ログイン必須。送付は `services/periodic-jobs.ts` → `POST /internal/jobs/periodic`（毎時）経由）、カード決済（`src/server/billing/stripe.ts`＋`services/card-billing.ts`。Checkout は翌月1日 JST をアンカーに日割りなし、追加担当者は月末に保留請求項目、`invoice.paid` で `plan_invoices` 同期、決済失敗は `planExpiresAt`=+14日で自動降格、受信 `POST /webhooks/stripe` は署名検証。環境変数 `STRIPE_SECRET_KEY/STRIPE_WEBHOOK_SECRET/STRIPE_PRICE_MONTHLY/STRIPE_PRICE_YEARLY`（任意 `STRIPE_TAX_RATE_ID`）が揃うまで停止。Stripe 契約中の企業は運営のプラン変更を制限）。テストは `tests/{ip,sso,card-billing}.test.ts`・`tests/integration/{ip-restriction,sso,audit-export,card-billing}.test.ts`
- デプロイ: `DEPLOY.md` 参照（`Dockerfile` は migrate / runner の2ターゲット、`docker-compose.prod.yml` + `.env.production`。Next.js は standalone 出力）。EC2 本番は `RELEASE-EC2.md`（PRO 版の初回反映は §2-1。`docker-compose.ec2.yml` は列挙した環境変数しかコンテナに渡さないため、環境変数を増やしたら compose にも追記する）
- 規約改定のお知らせ（PRO 版の提供開始 2026-12-04、郭確定）: `src/lib/revision-notice.ts` の JST 日付判定で 2026-11-04〜12-03 だけ**ホーム画面の「お知らせ」欄**に `RevisionNotice` を表示（2026-11-05 に全画面上部バナーからホームのみへ変更、郭指示）。12-04 までは企業に PRO プランを付与しない（機能は先行反映）
- **お試し PRO 版の登録時選択（2026-12-26 郭指示）**: 新規登録画面 `/apply/register` のプラン選択は 基本／お試し PRO 版／PRO 版 の3択。お試し（`POST /companies/applications` の `plan: "TRIAL"`）は運営の承認なしで登録と同時に `Company.plan=TRIAL`・30日（`services/companies.ts` の `startRegistrationTrial`。登録直後の基本版のみ＝1社1回、応答の `trialStarted`）。確認待ち（APPLIED）で作成された企業は `approveCompany` が開通時点から30日に取り直す。期限後は自動で基本版・請求なし
- **配色（2026-12-26 郭指示で秋色から AI 系へ変更）**: 基調 indigo（主ボタン `indigo-700`）、グラデーションは indigo→violet、無彩色 slate、PRO 強調と警告は amber のまま、区別用の第2色は cyan（旧 purple）。ロゴは indigo〜violet に cyan の矢印（PNG アイコンは sharp で `public/logo-mark.svg` から再生成）。orange／stone は使わない
- **PRO 申込・解約申請（2026-11-05 郭指示）**: 入口は3つ（①お問合せ ②新規登録画面 `/apply/register` のプラン選択（`POST /companies/applications` の `plan`）③会社マイページ `/company/plan`）。②③は `plan_requests`（`PlanRequest`、kind UPGRADE/CANCEL）を作るだけでプランは変わらず、運営コンソール「PRO申込」（`/admin#plan-requests`、`GET/PUT /operations/plan-requests/*`）の承認で PRO 開始（請求書払い・月払い・無期限）／解約は当月末 JST を `planExpiresAt` に設定（翌月から基本版・返金なし）。ロジックは `src/server/services/plan-requests.ts`、受付開始日の判定（2026-12-04 JST）と当月末は `src/lib/plan-signup.ts`（純粋関数、`tests/plan-signup.test.ts`）。企業側 API は `GET/POST /company/plan-requests`、`POST /company/plan-requests/:id/withdraw`（billing.read／billing.manage）。申込・承認・却下は代表へメール、申込は `OPERATIONS_MAIL` へも通知。テスト `tests/integration/plan-requests.test.ts`
- **LLM 人材分析（PRO 版 §4.16、2026-11-09 郭指示・第1段階実装）**: 「LLM + Skills」方式。分析の種類ごとに `src/server/analysis/skills/<name>/SKILL.md`（frontmatter の `version` を改訂時に上げる）＋ `schemas.ts` の出力スキーマ。`LlmGateway.runSkill` で実行（モック／OpenAI 互換／Claude）、サービスは `services/talent-analysis.ts`、純粋ロジック（Level 1 への入力整形・SHA-256 入力ハッシュ・鮮度判定）は `src/server/analysis/logic.ts`。第1段階は人材プロフィール分析（機能キー `talent_analysis`、PRO）とマッチ理由の言語化（基本版にも開放）。**要求時のみ生成**（GET は保存結果のみ、POST は同じ入力ハッシュ＋スキル版の保存結果があれば再利用、無ければ生成）、結果は `engineer_analyses` に保存し閲覧できる企業間で共有（入力・結果とも氏名・実額・年代・国籍を含めない。自社人材でも同じ）。非公開化で他社生成分を削除、論理削除・削除請求で全削除（`analysis/store.ts`）。画面は人材詳細 `TalentAnalysisPanel`・マッチング結果各行 `MatchExplain`。SKILL.md は実行時に fs で読むため `next.config.ts` の `outputFileTracingIncludes` で standalone に同梱。テスト `tests/talent-analysis.test.ts`・`tests/integration/talent-analysis.test.ts`（LLM をモックにするため先頭で `LLM_BASE_URL` 等を delete）。**第2段階（2026-11-09 郭確定・実装、すべて PRO）**: スキルギャップ（人材×案件。`analysis/gap.ts` の `fulfillmentTable` が OK/SHORT/STALE/MISSING を機械判定、LLM は補い方・近接保有技術・提案文。ハードフィルター落ちでも実行可）、市場需要とのギャップ（公開案件の必須スキル出現頻度、5件未満は根拠にしない、主軸領域＝業種・工程が重なる案件）、適正単価の助言（**自社人材のみ**、市場レンジは `analytics.ts` と同じ案件上限の集計、人材側は10万円幅の帯のみ、`rateAssessment` で位置を機械判定）。市場系は集計月を入力に含め月替わりで stale。API `GET/POST /engineers/:id/analyses/{skill-gap,market-gap,rate-advice}`。UI は `components/analysis/`（`useAnalysis`、各 View）、`TalentAnalysisPanel` はタブ、`MatchPanel` の `pro` で行内「スキルギャップを見る」。テスト `tests/talent-analysis-gap.test.ts`・`tests/integration/talent-analysis-gap.test.ts`。**第3段階（2026-11-09 郭確定・実装、PRO・自社のみ）**: スキルシート改善提案（`skills/sheet-advice`。自社人材のみ、他社は FORBIDDEN。入力に**取込原文 `maskedSourceText`（先頭6,000字）を含める**（郭決定、Level 1 の例外）ため、出力の概要案を `analysis/portfolio.ts` の `checkSummaryDraft` で氏名・自社名・連絡先検査し、含めば保存せず LLM_ERROR。反映は「コピー→編集画面」のみ、自動上書きしない。種別 SHEET_ADVICE、API `GET/POST /engineers/:id/analyses/sheet-advice`、人材詳細タブ「シート改善」（印刷画面から `?analysis=sheet`））、自社ポートフォリオ分析（`skills/portfolio`。自社人材全体を `portfolioSummary` で集計値にして渡す（年代・個人情報・実額なし）。新テーブル `company_analyses`。API `GET/POST /analytics/portfolio`、画面は `/analytics` 先頭の `PortfolioView`。0名は生成しない）。テスト `tests/talent-analysis-portfolio.test.ts`・`tests/integration/talent-analysis-stage3.test.ts`
- **新着メール（基本版にも提供。2026-12-24 郭指示）**: 新しく公開された他社の案件・人材を、平日（土日祝・年末年始 12/29〜1/3 を除く）の8時台 JST に1日1回、1通にまとめて担当者本人へ配信。**全担当者が既定で受信**（設定行なし＝ON・条件なし＝すべての新着）、会社マイページ「新着メール」`/company/alerts`（`NewArrivalMailForm`、API `GET/PUT /company/new-arrival-mail`）で OFF・案件/人材の条件（検索画面と同じ `searchCriteriaSchema`）を担当者ごとに設定。サービスは `services/new-arrival-mail.ts`（`runNewArrivalDigest` を15分ごとの `POST /internal/jobs/alerts` から呼ぶ。手動配信は `?newArrivals=force`）、配信日・時刻の純粋ロジックは `src/lib/new-arrival-mail.ts`（祝日表 `JP_HOLIDAYS` は**毎年翌年分を追記**）、本文は `src/server/alerts/mail-text.ts`（各10件まで、Level 1 のみ・年代なし。**末尾に「配信停止の方法」「免責事項」の共通フッター `alertMailFooter`**、PRO の保存検索アラートにも同じフッター）。「新着」は `new_arrival_items.firstSeenAt`（公開を初めて検知した時刻。内容の更新では新着扱いにしない。検知は配信開始前も毎回行う）が担当者の評価カーソル `new_arrival_mail_settings.lastEvaluatedAt` より後のもの。**開始日は環境変数 `NEW_ARRIVAL_MAIL_START`（YYYY-MM-DD、JST）で、未設定の間は配信しない**（本番は 2026-12-25 開始で設定済み。設定するとホーム「お知らせ」欄に `NewArrivalMailNotice` を開始14日後まで表示）。メール内のワンクリック停止は署名付きリンク `/alerts/stop?token=`（未認証、停止は POST のみ。`GET/POST /api/v1/alerts/stop`）。PRO の差分は即時通知・条件10件・掲載企業名・Slack/Teams。テスト `tests/new-arrival-mail.test.ts`・`tests/integration/new-arrival-mail.test.ts`
- **料金は月払いのみ**（年払い 398,000円は 2026-11-05 廃止、割引なし。カード決済（Stripe）は初期版では提供しない）: `plan-fee.ts` は `billingCycle` を無視して月額で計算、運営のプラン変更 API は `planBillingCycle` を受け付けず常に MONTHLY。DB の列挙値 `YEARLY` は互換のため残す。振込先・登録番号は成約手数料の請求書と同じ（確定）

## EC2 上の開発環境（2026-10-13 移設）

本番 EC2（`ses.lykuro.ai`）の `/home/ubuntu/sesmatch` に開発環境を置いている。同じホストで本番スタック（`/opt/sesmatch`、compose プロジェクト `sesmatch`、app=127.0.0.1:3000、db=127.0.0.1:5433）が稼働しているため、**開発側は必ず以下に分離する**:

- 開発 DB: `npm run db:up`（`.env` の `COMPOSE_PROJECT_NAME=sesmatch-dev` / `DEV_DB_PORT=127.0.0.1:5434` により `127.0.0.1:5434`、コンテナ名 `sesmatch-db`）。`/opt/sesmatch` で `docker compose` を実行しない
- 開発サーバー: `PORT=3002 npm run dev`（`127.0.0.1:3002`。3000 は本番 app）。手元 PC からは `ssh -L 3002:127.0.0.1:3002 ubuntu@<EC2>` のトンネルで http://localhost:3002
- 本番 DB（5433）・本番コンテナ（`sesmatch-app-1` / `sesmatch-db-1`）を開発作業で触らない。本番反映は従来どおり `scripts/release-ec2.sh`（ビルド機で実行）
- Node は nvm（`~/.nvm`、v20）。メモリ 4GB のため `next build` と本番の同時実行は避ける

## 実装構成

- `prisma/schema.prisma` — 全テーブル。業務データは必ず `tenantCompanyId` を持つ
- `src/server/api/app.ts` — Hono による REST API（`/api/v1`、§28/§29 準拠）。認証ミドルウェアで企業IDをセッションから確定
- `src/server/auth/` — セッション認証・RBAC（ロール→権限マッピング §7.2/§7.3）
- `src/server/matching/engine.ts` — ハードフィルター＋スコアリング（§19 の配点を実装、純粋関数でテスト対象）
- `src/server/pipeline/` — 取込パイプライン。`llm.ts`（`LlmGateway` interface + モック）/ `llm-claude.ts`（Claude API 実装。JSON Schema による構造化出力 + zod 検証、トークン数を監査ログへ記録 §25.4）。`pii.ts` はメッセージの連絡先検出（§21）のみ（取込時の匿名化は2026-08-19廃止）
- `src/server/services/` — 業務ロジック。RSC ページと API の両方から呼ばれる。開示レベル制御（Level 1 マスク）は serializer で実施
- `src/server/entries/logic.ts` — エントリー状態遷移の純粋ロジック（§20.2、テスト対象）。双方承認→Level 2 開示レコード作成は `services/entries.ts` の `approveEntry` が**同一トランザクション**で行う（§20.3、条件付き updateMany で並行承認を排他）
- `src/app/(console)/` — 企業コンソール UI（RSC + 一部クライアントコンポーネント）

Phase 2 の要点: エントリーは `@@unique([projectId, engineerId])` で重複応募をブロック。相互承認前のメッセージは `detectContactInfo`（全角・空白挿入の回避表現も正規化して検出）で連絡先を拒否し監査記録。一社下（SUBTIER1）人材の提案は「案件側 allowSubtier + 直接契約確認済み SUBTIER 関係 + 案件単位の承認フラグ」の3条件が必須。

Phase 3 の要点:
- `src/server/billing/fee.ts` — 手数料の純粋関数。**2026-08-22に完全無料化（請求停止方式・§23.0）**: 既定で全稼働月を FREE（0円）で記録し、業務コードは `decideCurrentFee` を使う。有料化再開は環境変数 `FEE_CHARGING_ENABLED=1`（テストはこれで有効化してエンジンを検証）。エンジン本体は維持: `floor(額×3/100)`、12稼働月上限は **(projectId, engineerId, demandCompanyId) の組合せで CHARGED 件数を数え、契約を跨いで累計**（更新でリセットしない）。返金判定は稼働開始から14日以内（境界含む）
- 契約署名は承認と同じ「条件付き updateMany + 同一トランザクション」パターン。相互締結で EXECUTED＝成約、エントリーは CONTRACTED へ。契約作成には §22 の指揮命令チェックリスト5項目が必須
- 月次確認（WorkMonth）は需要側企業のみ実行可。`@@unique([contractId, month])` で重複防止。手数料は確認と同一トランザクションで計算
- 削除請求（§26）: 受付で即時非公開 → 承認で `Engineer.deletedAt` 論理削除（全クエリで `deletedAt: null` フィルタ必須）→ `scheduledPurgeAt`（+30日）以降のみ物理削除（PII不可逆除去・同意削除）。削除ログに個人情報を含めない

## システム概要

SES企業間で流通する案件情報と人材情報を、メール・ファイル・画面入力から収集し、**LLM正規化** を経て一元管理するB2Bプラットフォーム。全契約ユーザーは企業・事業者（テナント）で、案件⇄人材の双方向マッチングからエントリー、双方承認、面談、契約、稼働、月次手数料請求までを一貫して扱う。

## アーキテクチャの要点（仕様書より）

- **テナント分離**: 1企業=1テナント。全データに `tenant_company_id` を付与し行レベル分離。企業IDは認証情報から確定し入力値を信用しない。他テナントのデータ指定は 404 を返す（存在推測防止）。
- **案件企業/人材企業の固定区分なし**: 需要側・供給側は取引ごとに決定。案件マスターと各企業の「案件ルート」(`project_routes`) を分離し、フィンガープリントで名寄せ（類似度90以上=自動集約、70〜89.9=運営審査）。
- **取込パイプライン**: `受領 → 原本保存 → ウイルス検査 → OCR → 種別分類 → LLM正規化 → JSON検証 → 人手確認 → 確定DB`（PII検出・匿名化工程は2026-08-19廃止 §25.2）。原文・LLM抽出値・人が確認した確定値は分離保存する。
- **3段階開示**: Level 1（検索・マッチング＝匿名情報のみ）→ Level 2（双方承認＝氏名・実額単価・企業名を相互同時開示）→ Level 3（契約締結）。双方承認と Level 2 開示レコード作成は同一トランザクションで原子的に行う。片側承認のみでの開示は禁止。
- **LLM への送信制約**: **2026-08-19に全面撤廃（郭指示）**。取込テキストは原文のままLLMへ送信し、氏名・国籍は取込時のLLM抽出対象（確認画面で人手確定）。前提はゼロデータ保持・学習オプトアウト契約（§25.4）。公開画面の匿名性（Level 1 で氏名・実額・企業実名を出さない、匿名要約に書かない）と段階開示は維持。採否・契約判断を LLM だけで自動決定しない。
- **エントリー状態遷移**: `DRAFT → SUBMITTED → SUPPLY_APPROVED/DEMAND_APPROVED → MUTUALLY_APPROVED → INTERVIEW → CONDITIONS → CONTRACTING → CONTRACTED`
- **商流制約**: 最大一社下（SUBTIER1）まで。二社下以降・無承認再仲介・再転載は禁止。
- **手数料**: **2026-08-22に完全無料化（基本版・請求停止方式）**。既定で請求停止し全稼働月0円。以下は有料化再開時の体系（休眠中）: 需要側企業負担、確定契約金額の3%、実稼働開始から最大12稼働月（`fee_ex_tax = floor(amount × 3 / 100)`）。12か月上限は案件マスター×人材×需要側企業の組合せで集計し、更新契約でリセットしない。稼働前キャンセル0円、開始後14日以内離脱は全額返金。
- **非同期処理**: トランザクショナルアウトボックスでイベント発行（`DocumentReceived`, `MutualApprovalCompleted`, `FeeCalculated` 等）。コンシューマは冪等実装。変更APIは `Idempotency-Key` 対応。
- **API**: ベースパス `/api/v1`、JSON/UTF-8、日時は ISO 8601 UTC、金額は円整数。

## 実装時に必ず守る制約

- 性別・顔写真・民族を検索/マッチング条件やスクリーニングに使用しない。国籍は案件の「外国籍不可」受入条件（`noForeignNational`、2026-08-04追加）の判定にのみ使用する（人材は国名明記方式・未指定は日本国籍とみなす）。
- 有効な本人同意がない人材は公開できない。所属証憑期限切れで公開停止。
- 経路計算（通勤圏）は最寄駅・市区町村代表地点から行い、住所番地を使用しない。
- 同一人物×同一案件の重複応募をブロック（応募は1ルートのみ）。
- 契約署名・高額返金・PII物理削除・オーナー変更は申請者/承認者を分離（自己承認禁止）。
- 保存期限: 氏名・連絡先・スキルシート・原本は最終更新から2年。本人削除請求は即時非公開・論理削除 → 30日後物理削除 → バックアップ90日以内失効。
- 仕様書 §34「必須テスト」がテスト設計の基準（テナント分離、片側承認時の非開示、双方承認の原子性、冪等性など）。

## 段階導入計画

- **Phase 1**: 企業コンソール、企業/担当者/ロール、案件・人材管理、取込、LLM正規化、双方向マッチング、同意管理
- **Phase 2**: 企業間公開、エントリー/スカウト、双方承認・段階開示、面談・メッセージ、一社下管理
- **Phase 3**: 電子契約、稼働確認、月次3%手数料、請求・返金、保存期限・本人請求

## 未決定事項（仕様書 §36）

技術スタック、クラウド、認証基盤、電子署名、税計算ルール、LLM API事業者（ゼロデータ保持契約）などは未決定。実装着手前にユーザーへ確認すること。
