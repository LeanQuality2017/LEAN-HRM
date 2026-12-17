-- Read-only audit of seeded, demo, and E2E test accounts split by severity.
--
-- Safe to run against production: every executable statement below is a
-- read-only SELECT. Review each section independently before taking action.

-- ===========================================================================
-- QUERY 1 - CRITICAL (READ-ONLY)
--
-- What a non-empty result MEANS:
--   A seeded SUPER_ADMIN account from prisma/seed.ts (@unihr.com, shared
--   Password@123) or scripts/seed-role-accounts.ts (@unihr.test) exists in
--   this database. Any active row here is an immediate production compromise
--   risk and a release blocker.
--
-- What the operator should do:
--   Halt release/go-live immediately if any row is returned. Disable the
--   account(s) using the commented manual UPDATE at the bottom of this file
--   and rotate/verify real administrator credentials.
-- ===========================================================================
SELECT
    email,
    role,
    "isActive",
    "createdAt"
FROM "User"
WHERE role = 'SUPER_ADMIN'
  AND (
      email LIKE '%@unihr.com'
      OR email LIKE '%@unihr.test'
  )
ORDER BY email;

-- ===========================================================================
-- QUERY 2 - DEMO SEED (READ-ONLY)
--
-- What a non-empty result MEANS:
--   Non-SUPER_ADMIN demo/role seed accounts (@unihr.com or @unihr.test,
--   excluding E2E prefixes) are present in this database. active_demo_count
--   reports how many of these rows currently have "isActive" = true.
--
-- What the operator should do:
--   Verify whether this is a local/dev database. On staging or production,
--   disable all active rows using the commented manual UPDATE at the bottom
--   of this file before opening traffic.
-- ===========================================================================
SELECT
    email,
    role,
    "isActive",
    "createdAt",
    COUNT(*) FILTER (WHERE "isActive" = true) OVER () AS active_demo_count
FROM "User"
WHERE (
      email LIKE '%@unihr.com'
      OR email LIKE '%@unihr.test'
  )
  AND role <> 'SUPER_ADMIN'
  AND email NOT LIKE 'acct.e2e.%'
  AND email NOT LIKE 'e2e.ff.%'
ORDER BY email;

-- ===========================================================================
-- QUERY 3 - E2E ARTIFACTS (INFORMATIONAL, READ-ONLY)
--
-- What a non-zero result MEANS:
--   Playwright E2E test user artifacts ('acct.e2e.*' or 'e2e.ff.*') were
--   created in this database between first_created_at and last_created_at.
--
-- What the operator should do:
--   Confirm Playwright was intentionally run against this environment (dev).
--   On production, a non-zero count means test traffic touched production
--   and must be investigated before proceeding.
-- ===========================================================================
SELECT
    COUNT(*) AS e2e_artifact_count,
    MIN("createdAt") AS first_created_at,
    MAX("createdAt") AS last_created_at
FROM "User"
WHERE email LIKE 'acct.e2e.%'
   OR email LIKE 'e2e.ff.%';

-- ===========================================================================
-- MANUAL ACTION - NOT PART OF THE READ-ONLY QUERIES ABOVE.
--
-- Disable-only remediation for QUERY 1 and QUERY 2 accounts (never removes
-- rows, so audit-log and historical references remain intact). Scoped to
-- @unihr.com and @unihr.test demo/seed patterns (excluding E2E prefixes) so
-- it cannot touch any real employee account.
--
-- Run only after confirming every row from QUERY 1 and QUERY 2 is demo data.
-- ===========================================================================
-- BEGIN;
-- UPDATE "User"
-- SET "isActive" = false
-- WHERE (
--       email LIKE '%@unihr.com'
--       OR email LIKE '%@unihr.test'
--   )
--   AND email NOT LIKE 'acct.e2e.%'
--   AND email NOT LIKE 'e2e.ff.%';
-- COMMIT;

-- ===========================================================================
-- PRODUCTION GATE EXPECTATION:
--   On a production database, QUERY 1 and QUERY 2 must return zero rows and
--   QUERY 3 must return e2e_artifact_count = 0. A non-zero QUERY 1 is a
--   release blocker.
-- ===========================================================================
