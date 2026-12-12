-- Read-only audit of seeded/demo-looking accounts.
--
-- Safe to run against production: the only executable statement is the SELECT
-- below. Review its output before taking any action.
--
-- The UPDATE at the bottom is commented out and must be run separately. It
-- disables matching accounts rather than removing rows, so audit-log and
-- historical references remain intact.

SELECT
    email,
    role,
    "isActive",
    "createdAt"
FROM "User"
WHERE email LIKE '%@unihr.com'
   OR email LIKE '%@unihr.test'
   OR name ILIKE 'demo%'
ORDER BY email;

-- ---------------------------------------------------------------------------
-- MANUAL ACTION - NOT PART OF THE SELECT ABOVE.
--
-- Run only after confirming every row from the SELECT is demo data. Uncomment
-- the block below and execute it as a separate statement. Setting
-- "isActive" to false disables the accounts without removing any history.
-- ---------------------------------------------------------------------------
-- BEGIN;
-- UPDATE "User"
-- SET "isActive" = false
-- WHERE email LIKE '%@unihr.com'
--    OR email LIKE '%@unihr.test'
--    OR name ILIKE 'demo%';
-- COMMIT;
