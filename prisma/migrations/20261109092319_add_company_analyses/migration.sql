-- CreateTable
CREATE TABLE "company_analyses" (
    "id" TEXT NOT NULL,
    "tenantCompanyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "skillVersion" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_analyses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "company_analyses_tenantCompanyId_kind_idx" ON "company_analyses"("tenantCompanyId", "kind");
