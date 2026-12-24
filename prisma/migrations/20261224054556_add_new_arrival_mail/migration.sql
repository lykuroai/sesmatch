-- CreateTable
CREATE TABLE "new_arrival_mail_settings" (
    "memberId" TEXT NOT NULL,
    "tenantCompanyId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "projectEnabled" BOOLEAN NOT NULL DEFAULT true,
    "engineerEnabled" BOOLEAN NOT NULL DEFAULT true,
    "projectCriteria" JSONB,
    "engineerCriteria" JSONB,
    "lastEvaluatedAt" TIMESTAMP(3),
    "lastSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "new_arrival_mail_settings_pkey" PRIMARY KEY ("memberId")
);

-- CreateTable
CREATE TABLE "new_arrival_items" (
    "kind" "SavedSearchKind" NOT NULL,
    "targetId" TEXT NOT NULL,
    "tenantCompanyId" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "new_arrival_items_pkey" PRIMARY KEY ("kind","targetId")
);

-- CreateIndex
CREATE INDEX "new_arrival_mail_settings_tenantCompanyId_idx" ON "new_arrival_mail_settings"("tenantCompanyId");

-- CreateIndex
CREATE INDEX "new_arrival_items_firstSeenAt_idx" ON "new_arrival_items"("firstSeenAt");

-- 既に公開中の案件・人材は「検知済み」として登録する（配信開始時に過去の掲載を新着として送らないため）
INSERT INTO "new_arrival_items" ("kind", "targetId", "tenantCompanyId", "firstSeenAt")
SELECT 'PROJECT'::"SavedSearchKind", "id", "tenantCompanyId", "updatedAt" FROM "projects" WHERE "status" = 'PUBLISHED'
ON CONFLICT DO NOTHING;

INSERT INTO "new_arrival_items" ("kind", "targetId", "tenantCompanyId", "firstSeenAt")
SELECT 'ENGINEER'::"SavedSearchKind", "id", "tenantCompanyId", "updatedAt" FROM "engineers" WHERE "status" = 'PUBLISHED' AND "deletedAt" IS NULL
ON CONFLICT DO NOTHING;
