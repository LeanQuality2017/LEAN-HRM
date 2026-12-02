-- AlterTable
ALTER TABLE "Employee" ADD COLUMN "exitDate" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "CompanyPayRule" ADD COLUMN "lopDeductionMode" TEXT NOT NULL DEFAULT 'GROSS';

-- AlterTable
ALTER TABLE "PayrollLine" ADD COLUMN "isManual" BOOLEAN NOT NULL DEFAULT false;

-- Backfill isManual
UPDATE "PayrollLine"
SET "isManual" = true
WHERE "componentBreakdown" IS NOT NULL
  AND ("componentBreakdown" LIKE '%"isManual":true%' OR "componentBreakdown" LIKE '%"isManual": true%');
