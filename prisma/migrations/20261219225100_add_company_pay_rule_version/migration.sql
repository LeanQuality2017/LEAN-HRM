-- Create effective-dated payroll policy version history table.
-- Preserves existing CompanyPayRule compatibility without modifying existing rows.
CREATE TABLE "CompanyPayRuleVersion" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "workingDaysBasis" TEXT NOT NULL,
    "lopDeductionMode" TEXT NOT NULL,
    "lopDivisor" DECIMAL(5,2),
    "otMultiplier" DECIMAL(4,2) NOT NULL DEFAULT 0.00,
    "payrollCutoffDay" INTEGER NOT NULL,
    "regularisationWindowDays" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "changeReason" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyPayRuleVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CompanyPayRuleVersion_companyId_effectiveFrom_key"
    ON "CompanyPayRuleVersion"("companyId", "effectiveFrom");

CREATE INDEX "CompanyPayRuleVersion_companyId_effectiveFrom_idx"
    ON "CompanyPayRuleVersion"("companyId", "effectiveFrom");

CREATE INDEX "CompanyPayRuleVersion_createdById_idx"
    ON "CompanyPayRuleVersion"("createdById");

ALTER TABLE "CompanyPayRuleVersion"
    ADD CONSTRAINT "CompanyPayRuleVersion_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CompanyPayRuleVersion"
    ADD CONSTRAINT "CompanyPayRuleVersion_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
