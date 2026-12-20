-- Change future database default for CompanyPayRule.otMultiplier from 1.50 to 0.00.
-- Does not modify existing CompanyPayRule rows or historical payroll.
ALTER TABLE "CompanyPayRule"
ALTER COLUMN "otMultiplier" SET DEFAULT 0.00;
