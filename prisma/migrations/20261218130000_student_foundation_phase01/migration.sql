-- Phase 01: Student Management Foundation
-- Remove legacy Student.userId auth link and add soft-archive tracking fields.

ALTER TABLE "Student" DROP CONSTRAINT IF EXISTS "Student_userId_fkey";

DROP INDEX IF EXISTS "Student_userId_key";

ALTER TABLE "Student"
  DROP COLUMN IF EXISTS "userId",
  ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "archivedById" TEXT,
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX IF NOT EXISTS "Student_companyId_archivedAt_createdAt_idx"
  ON "Student"("companyId", "archivedAt", "createdAt");

ALTER TABLE "Student"
  ADD CONSTRAINT "Student_archivedById_fkey"
  FOREIGN KEY ("archivedById") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
