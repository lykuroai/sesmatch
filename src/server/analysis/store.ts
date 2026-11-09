// 人材分析結果の無効化（PRO版仕様書 §4.16）。engineers.ts / privacy.ts から呼ぶため、循環 import を避けて prisma のみに依存する
import { prisma } from "@/server/db";
import type { Prisma } from "@prisma/client";

// 人材の非公開化: 他社が生成した結果を削除（他社はもう閲覧できないため）。自社の結果は残す
export async function dropForeignAnalyses(engineerId: string, ownerCompanyId: string) {
  await prisma.engineerAnalysis.deleteMany({ where: { engineerId, NOT: { tenantCompanyId: ownerCompanyId } } });
}

// 人材の論理削除・削除請求: すべての結果を削除
export async function dropAllAnalyses(engineerId: string, tx: Prisma.TransactionClient | typeof prisma = prisma) {
  await tx.engineerAnalysis.deleteMany({ where: { engineerId } });
}
