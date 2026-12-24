import { peekStopToken } from "@/server/services/new-arrival-mail";
import { StopNewArrivalMail } from "@/components/StopNewArrivalMail";

// 新着メールのワンクリック停止ページ（メール末尾のリンクから。ログイン不要）
export const metadata = { title: "新着メールの配信停止", robots: { index: false, follow: false } };

export default async function StopNewArrivalMailPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const info = await peekStopToken(token);
  return (
    <main className="min-h-screen bg-stone-50 px-4 py-8">
      <div className="mx-auto max-w-xl">
        <h1 className="text-xl font-bold text-stone-900">SES DirectMatch — 新着メールの配信停止</h1>
        {!info || !token ? (
          <p className="mt-4 rounded bg-white p-5 text-sm text-stone-700 shadow-sm">
            このリンクは無効です。ログイン後の会社マイページ「新着メール」から停止できます。
          </p>
        ) : (
          <StopNewArrivalMail token={token} emailHint={info.emailHint} enabled={info.enabled} />
        )}
      </div>
    </main>
  );
}
