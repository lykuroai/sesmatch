-- AlterTable
ALTER TABLE "engineers" ADD COLUMN     "salesMemberId" TEXT;

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "salesMemberId" TEXT;

-- AddForeignKey
ALTER TABLE "engineers" ADD CONSTRAINT "engineers_salesMemberId_fkey" FOREIGN KEY ("salesMemberId") REFERENCES "company_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_salesMemberId_fkey" FOREIGN KEY ("salesMemberId") REFERENCES "company_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;
