import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/session-rsc";
import { getDashboard, getSkillDistribution } from "@/server/services/dashboard";
import { SkillDistributionChart } from "@/components/SkillDistributionChart";
import { RevisionNotice } from "@/components/RevisionNotice";
import { isRevisionNoticeActive } from "@/lib/revision-notice";
import { NewArrivalMailNotice } from "@/components/NewArrivalMailNotice";
import { isNewArrivalNoticeActive } from "@/lib/new-arrival-mail";

// ホームKPI（§8.3）
export default async function DashboardPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const [kpi, skills] = await Promise.all([getDashboard(auth), getSkillDistribution()]);

  const cards: { label: string; value: number | string; href?: string; warn?: boolean }[] = [
    { label: "公開中案件", value: kpi.publishedProjects, href: "/projects" },
    { label: "営業中人材", value: kpi.publishedEngineers, href: "/engineers" },
    { label: "承認待ちの商談申込み", value: kpi.pendingApprovals, href: "/entries?tab=pending", warn: kpi.pendingApprovals > 0 },
    { label: "面談予定", value: kpi.upcomingInterviews, href: "/entries" },
    { label: "稼働中人数", value: kpi.activeContracts, href: "/contracts" },
    // 今月手数料のKPIは完全無料化（2026-08-22）に伴い非表示（常に0円のため）
    { label: "人手確認待ち", value: kpi.reviewRequired, href: "/ingestions", warn: kpi.reviewRequired > 0 },
    { label: "直近7日のマッチ計算", value: kpi.recentMatches },
    { label: "下書き人材", value: kpi.draftEngineers, href: "/engineers" },
    { label: "同意期限警告（30日以内）", value: kpi.consentExpiring, href: "/engineers", warn: kpi.consentExpiring > 0 },
  ];

  return (
    <div>
      <h1 className="mb-6 text-2xl font-bold">ホーム</h1>
      {/* お知らせ: 規約改定（PRO版の提供開始 2026-12-04）の告知。ホームのみに表示し、適用開始日以降は表示されない（PRO版仕様書 §12、2026-11-05 郭指示で全画面バナーからホームのお知らせ欄へ変更） */}
      <RevisionNotice active={isRevisionNoticeActive()} />
      {/* お知らせ: 新着メールの配信開始（開始日 NEW_ARRIVAL_MAIL_START が設定されてから開始14日後まで。2026-12-24 郭指示） */}
      {isNewArrivalNoticeActive(new Date(), process.env.NEW_ARRIVAL_MAIL_START) && (
        <NewArrivalMailNotice startDate={process.env.NEW_ARRIVAL_MAIL_START!} />
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => {
          const inner = (
            <>
              <p className="text-sm text-stone-500">{c.label}</p>
              <p className={`mt-2 text-3xl font-bold ${c.warn ? "text-amber-600" : ""}`}>{c.value}</p>
            </>
          );
          const className = `block rounded-xl border bg-white p-5 shadow-sm ${c.warn ? "border-amber-300" : "border-stone-200"}`;
          return c.href ? (
            <Link key={c.label} href={c.href} className={`${className} transition hover:bg-stone-50 hover:shadow`}>
              {inner}
            </Link>
          ) : (
            <div key={c.label} className={className}>
              {inner}
            </div>
          );
        })}
      </div>
      {/* 案件と人材の主要スキル分布（プラットフォーム全体の公開分を匿名集計） */}
      <div className="mt-8">
        <SkillDistributionChart data={skills} />
      </div>
    </div>
  );
}
