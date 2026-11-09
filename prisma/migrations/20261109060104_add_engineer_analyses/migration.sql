-- CreateTable
CREATE TABLE "engineer_analyses" (
    "id" TEXT NOT NULL,
    "tenantCompanyId" TEXT NOT NULL,
    "engineerId" TEXT NOT NULL,
    "projectId" TEXT,
    "kind" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "skillVersion" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "engineer_analyses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "engineer_analyses_engineerId_kind_idx" ON "engineer_analyses"("engineerId", "kind");

-- CreateIndex
CREATE INDEX "engineer_analyses_projectId_idx" ON "engineer_analyses"("projectId");

-- AddForeignKey
ALTER TABLE "engineer_analyses" ADD CONSTRAINT "engineer_analyses_engineerId_fkey" FOREIGN KEY ("engineerId") REFERENCES "engineers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
