-- Phase 08B.4D.4B: Non-destructive archival fields for SalaryTemplate
-- Additive migration only. Existing templates remain active (archivedAt IS NULL).

ALTER TABLE "SalaryTemplate" ADD COLUMN "archivedAt" TIMESTAMP(3);
ALTER TABLE "SalaryTemplate" ADD COLUMN "archivedById" TEXT;

CREATE INDEX "SalaryTemplate_companyId_archivedAt_idx" ON "SalaryTemplate"("companyId", "archivedAt");
CREATE INDEX "SalaryTemplate_archivedById_idx" ON "SalaryTemplate"("archivedById");

ALTER TABLE "SalaryTemplate"
  ADD CONSTRAINT "SalaryTemplate_archivedById_fkey"
  FOREIGN KEY ("archivedById") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
