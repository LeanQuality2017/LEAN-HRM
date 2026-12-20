-- Update future database defaults for CompanyPayRule to owner-approved policy targets:
-- payrollCutoffDay = 31 (month-end sentinel), regularisationWindowDays = 7 (calendar days).
-- Preserves existing CompanyPayRule rows and otMultiplier default (0.00).
ALTER TABLE "CompanyPayRule"
ALTER COLUMN "payrollCutoffDay" SET DEFAULT 31,
ALTER COLUMN "regularisationWindowDays" SET DEFAULT 7;
