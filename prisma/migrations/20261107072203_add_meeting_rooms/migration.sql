-- CreateEnum
CREATE TYPE "MeetingRoomStatus" AS ENUM ('SCHEDULED', 'CANCELLED');

-- CreateTable
CREATE TABLE "meeting_rooms" (
    "id" TEXT NOT NULL,
    "tenantCompanyId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "status" "MeetingRoomStatus" NOT NULL DEFAULT 'SCHEDULED',
    "roomId" TEXT NOT NULL,
    "guestTokenHash" TEXT NOT NULL,
    "guestTokenEncrypted" TEXT NOT NULL,
    "guestExpiresAt" TIMESTAMP(3) NOT NULL,
    "createdByMemberId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meeting_rooms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "meeting_rooms_guestTokenHash_key" ON "meeting_rooms"("guestTokenHash");

-- CreateIndex
CREATE INDEX "meeting_rooms_tenantCompanyId_scheduledAt_idx" ON "meeting_rooms"("tenantCompanyId", "scheduledAt");
