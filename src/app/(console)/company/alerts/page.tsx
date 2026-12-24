import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/session-rsc";
import { prisma } from "@/server/db";
import { getNewArrivalMailSetting } from "@/server/services/new-arrival-mail";
import { NewArrivalMailForm } from "@/components/NewArrivalMailForm";
import { formatStartDateJa, isNewArrivalMailStarted } from "@/lib/new-arrival-mail";

// 新着メールの受信設定（基本版にも提供。2026-12-24 郭指示）。設定は担当者本人のもの
export default async function NewArrivalMailPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const [setting, projectCities, engineerCities] = await Promise.all([
    getNewArrivalMailSetting(auth),
    prisma.project.findMany({
      where: { status: "PUBLISHED", locationCity: { not: null } },
      distinct: ["locationCity"],
      select: { locationCity: true },
    }),
    prisma.engineer.findMany({
      where: { status: "PUBLISHED", deletedAt: null, residenceCity: { not: null } },
      distinct: ["residenceCity"],
      select: { residenceCity: true },
    }),
  ]);
  const sorted = (v: (string | null)[]) => [...new Set(v.filter((x): x is string => !!x))].sort();
  const started = isNewArrivalMailStarted(new Date(), setting.startDate);
  return (
    <div className="max-w-3xl">
      <Link href="/company" className="text-sm text-orange-800 hover:underline">← 会社マイページ</Link>
      <h1 className="mb-2 mt-2 text-2xl font-bold">新着メール</h1>
      <p className="mb-2 text-sm text-stone-600">
        新しく公開された他社の案件・人材を、平日の朝（8時台）に1日1回、1通にまとめてお送りします。新着がない日は送りません。土日祝・年末年始の分は翌営業日にまとめます。
      </p>
      <p className="mb-6 text-sm text-stone-600">
        送付先: <span className="font-bold">{setting.email}</span>（この設定はご自身の分だけに適用されます）
        {setting.startDate && !started && <span className="ml-2 text-amber-700">※ 配信は {formatStartDateJa(setting.startDate)} から始まります</span>}
        {!setting.startDate && <span className="ml-2 text-amber-700">※ 配信開始日は準備中です。設定は先に保存できます</span>}
      </p>
      <NewArrivalMailForm
        initial={{
          enabled: setting.enabled,
          projectEnabled: setting.projectEnabled,
          engineerEnabled: setting.engineerEnabled,
          projectCriteria: setting.projectCriteria,
          engineerCriteria: setting.engineerCriteria,
        }}
        projectLocations={sorted(projectCities.map((p) => p.locationCity))}
        engineerLocations={sorted(engineerCities.map((e) => e.residenceCity))}
      />
      <div className="mt-8 rounded-xl border border-stone-200 bg-stone-50 p-4 text-xs leading-relaxed text-stone-600">
        <p className="font-bold text-stone-700">ご注意</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>メールには匿名の情報（案件名・スキル・単価帯など）のみを載せます。人材の氏名・実額単価は載せません。</li>
          <li>掲載内容は各掲載企業が登録した情報で、当社は正確性・最新性・成約を保証しません。最新の内容は各詳細画面でご確認ください。</li>
          <li>案件情報・人材情報の再転載、無承認の再仲介は利用規約で禁止されています。メールを第三者へ転送・再掲載しないでください。</li>
          <li>
            新着の即時通知・条件10件の保存・掲載企業名の表示は PRO 版でご利用いただけます。
            <Link href="/pricing" className="ml-1 text-orange-800 underline">料金を見る</Link>
          </li>
        </ul>
      </div>
    </div>
  );
}
