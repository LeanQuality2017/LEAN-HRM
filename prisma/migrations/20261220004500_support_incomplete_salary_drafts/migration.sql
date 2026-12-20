-- Option A: Support incomplete salary drafts without fabricating dates, component codes, or zero totals.
-- Non-destructive migration; existing completed rows remain untouched with isDraftComplete = true.

ALTER TABLE "SalaryStructureProposal"
  ALTER COLUMN "effectiveFrom" DROP NOT NULL,
  ALTER COLUMN "monthlyBasic" DROP NOT NULL,
  ALTER COLUMN "monthlyBasic" DROP DEFAULT,
  ALTER COLUMN "monthlyGross" DROP NOT NULL,
  ALTER COLUMN "monthlyGross" DROP DEFAULT,
  ALTER COLUMN "monthlyFixedDeductions" DROP NOT NULL,
  ALTER COLUMN "monthlyFixedDeductions" DROP DEFAULT,
  ALTER COLUMN "annualizedGross" DROP NOT NULL,
  ALTER COLUMN "annualizedGross" DROP DEFAULT,
  ALTER COLUMN "preStatutoryBalance" DROP NOT NULL,
  ALTER COLUMN "preStatutoryBalance" DROP DEFAULT;

ALTER TABLE "SalaryStructureProposal"
  ADD COLUMN "isDraftComplete" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "draftPayloadJson" TEXT;
