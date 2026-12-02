-- Company code rename (collision-safe) + Sunday-only week-off policy.
-- Renames are skipped when the target code already exists, so this migration is
-- safe on databases that already carry LQS / LKE / YBW rows.

-- ALPHA -> LQS (LeanQuality Solutions India Pvt. Ltd.)
UPDATE "Company"
SET "code" = 'LQS', "name" = 'LeanQuality Solutions India Pvt. Ltd.'
WHERE "code" = 'ALPHA'
  AND NOT EXISTS (SELECT 1 FROM "Company" WHERE "code" = 'LQS');

-- BETA -> LKE (Lean K (KEI) Services (I) Pvt. Ltd.)
UPDATE "Company"
SET "code" = 'LKE', "name" = 'Lean K (KEI) Services (I) Pvt. Ltd.'
WHERE "code" = 'BETA'
  AND NOT EXISTS (SELECT 1 FROM "Company" WHERE "code" = 'LKE');

-- LKEI -> LKE (legacy alternate code for the same company)
UPDATE "Company"
SET "code" = 'LKE'
WHERE "code" = 'LKEI'
  AND NOT EXISTS (SELECT 1 FROM "Company" WHERE "code" = 'LKE');

-- SKILL -> YBW (Ybroworlld Placement Institute)
UPDATE "Company"
SET "code" = 'YBW', "name" = 'Ybroworlld Placement Institute'
WHERE "code" = 'SKILL'
  AND NOT EXISTS (SELECT 1 FROM "Company" WHERE "code" = 'YBW');

-- Week-off policy: Sunday only for the three group companies.
-- Also backfills any NULL or empty arrays before enforcing NOT NULL.
UPDATE "Company"
SET "weeklyOffDays" = ARRAY[0]::INTEGER[]
WHERE "code" IN ('LQS', 'LKE', 'YBW')
   OR "weeklyOffDays" IS NULL
   OR cardinality("weeklyOffDays") = 0;

ALTER TABLE "Company"
ALTER COLUMN "weeklyOffDays" SET DEFAULT ARRAY[0]::INTEGER[],
ALTER COLUMN "weeklyOffDays" SET NOT NULL;
