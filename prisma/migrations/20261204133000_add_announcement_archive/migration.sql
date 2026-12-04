-- AlterTable
ALTER TABLE "Announcement" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "archivedById" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "Announcement_archivedAt_createdAt_idx" ON "Announcement"("archivedAt", "createdAt");
