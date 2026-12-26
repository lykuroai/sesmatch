import Link from "next/link";
import { formatStartDateJa } from "@/lib/new-arrival-mail";

// 新着メールの配信開始のお知らせ（ホーム画面の「お知らせ」欄。2026-12-24 郭指示）
export function NewArrivalMailNotice({ startDate }: { startDate: string }) {
  return (
    <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm print:hidden">
      <h2 className="text-sm font-bold text-slate-500">お知らせ</h2>
      <p className="mt-2 text-sm text-slate-800">
        <span className="font-bold">新着メールの配信について：</span>
        {formatStartDateJa(startDate)}より、新しく公開された案件・人材を平日の朝に1日1回、メールでお知らせします（基本版・PRO版とも無料）。初期設定ではすべての新着をお送りします。条件での絞り込み・配信停止は
        <Link href="/company/alerts" className="underline">
          会社マイページ「新着メール」
        </Link>
        でいつでも変更できます。
      </p>
    </section>
  );
}
