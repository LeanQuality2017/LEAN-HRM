-- L01 - Leave & Holiday Management
-- LeaveRequest.days (double precision) becomes LeaveRequest.deductibleDays (Decimal(6,2)).
--
-- Owner-approved 3-step plan (add -> backfill -> drop):
--   1. ADD    : create the new Prisma Decimal column.
--   2. BACKFILL: copy every legacy Float day count into the new column.
--   3. DROP   : enforce NOT NULL/DEFAULT on the new column and remove the legacy column.
--
-- No data is lost: every legacy row keeps its day count in deductibleDays.

-- Step 1 (add)
ALTER TABLE "LeaveRequest" ADD COLUMN "deductibleDays" DECIMAL(6, 2);

-- Step 2 (backfill)
UPDATE "LeaveRequest" SET "deductibleDays" = ROUND(("days")::numeric, 2);

-- Step 3 (drop)
ALTER TABLE "LeaveRequest" ALTER COLUMN "deductibleDays" SET NOT NULL;
ALTER TABLE "LeaveRequest" ALTER COLUMN "deductibleDays" SET DEFAULT 0;
ALTER TABLE "LeaveRequest" DROP COLUMN "days";
