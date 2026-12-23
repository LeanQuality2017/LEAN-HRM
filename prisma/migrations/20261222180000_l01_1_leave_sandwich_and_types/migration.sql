-- L01.1 Leave & Holiday Management Corrections (additive-only, zero data loss)
ALTER TABLE "Company"
  ADD COLUMN "mixedLeaveSandwichPolicy" TEXT NOT NULL DEFAULT 'UNCONFIGURED';

ALTER TABLE "LeaveType"
  ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "LeaveRequest"
  ADD COLUMN "sandwichDays" DECIMAL(6, 2) NOT NULL DEFAULT 0,
  ADD COLUMN "lopSandwichDays" DECIMAL(6, 2) NOT NULL DEFAULT 0,
  ADD COLUMN "deductionBreakdown" JSONB,
  ADD COLUMN "mixedPolicySnapshot" TEXT,
  ADD COLUMN "sandwichAttributedDates" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
