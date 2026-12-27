# UniHR — Production Migration Plan

**Created:** 2026-12-26 (DEP-01A, read-only audit; updated 2026-12-27 in **DEP-02** with isolated rehearsal evidence)
**Status:** Rehearsed against isolated synthetic PostgreSQL `16.15` containers (**PASS** — see [`DEP-02-MIGRATION-REHEARSAL.md`](DEP-02-MIGRATION-REHEARSAL.md)). **No migration was run against dev, demo, or any production database.** For first-time empty production install, use [`PRODUCTION-FIRST-INSTALL.md`](PRODUCTION-FIRST-INSTALL.md).

> **Hard rules (from `AGENTS.md` / `docs/RELEASE-READINESS-CHECKLIST.md`):**
> - Never run `prisma db push`, `prisma migrate reset`, or `--accept-data-loss` on dev/prod.
> - Never run `prisma/seed.ts` or `scripts/seed-demo.ts` in production.
> - Schema changes only through `prisma/migrations/` via `prisma migrate deploy` with owner approval.
> - Take and verify a backup before any pending migration is applied to a populated database.
> - Any destructive migration requires an explicit add → backfill → drop review and owner approval.

---

## 1. Migration Inventory

- Migrations in `prisma/migrations/`: **56** (verified 2026-12-27 at `a060fca`).
- Latest migration: `20261226180000_dep01c_super_admin_mfa` (`#56`).
- Last documented dev baseline: **36** migrations applied (`20261220150000_optimize_payroll_salary_indexes`, `docs/HRMS-TRACKER.md`, `docs/RELEASE-READINESS-CHECKLIST.md:8-9`).
- Therefore **20 migrations are pending** from that baseline to the current tree (`#37`–`#56`: the 18 listed in `docs/RELEASE-READINESS-CHECKLIST.md:10-28`, plus `20261224120000_sa05_company_mail_owner_support` `#55`, plus `20261226180000_dep01c_super_admin_mfa` `#56`).
- **DEP-02 Rehearsal Status:** Both fresh empty install (`0 → 56`, `9,442 ms`) and populated upgrade (`36 → 56`, `6,890 ms`, `0.00` financial/leave-day delta, `0` schema drift) **PASSED** on isolated PostgreSQL `16.15` containers. `20261219180000_merge_manager_into_company_admin` (`#28`) was also verified on a baseline-27 scratch DB (`0` & `2` assignments abort cleanly; `1` assignment converts cleanly with `tokenVersion++`).
- **Live applied status on dev/demo/production is UNVERIFIED.** Before release, run read-only `prisma migrate status` against each target and stop on drift or failed migrations.

---

## 2. Risky / Data-Dependent Migrations

| Migration | Change | Risk | Required pre-check / mitigation |
| --- | --- | --- | --- |
| `20261031072800_money_to_decimal` | `ALTER COLUMN ... TYPE DECIMAL(12,2)` on money columns across Course, Employee, FeePayment, Payroll, Placement | Rewrites tables; potential precision/overflow loss | Confirm it is already recorded in `_prisma_migrations` on all live targets; if pending, verify no values exceed precision/scale and back up. |
| `20261120062600_audit_log_immutable_actor` | Drops `AuditLog_userId_fkey` | Historical audit rows lose FK enforcement | Confirm applied; ensure code does not assume the FK. |
| `20261125180000_institute_tenant_isolation` | `NOT NULL` on `companyId` across 8 institute tables after backfill | Backfill aborts unless exactly one `INSTITUTE` company exists | Pre-check null counts and institute company count; the migration fails closed on ambiguity. |
| `20261201120000_company_codes_and_week_off_policy` | Company code rename/collision logic + `weeklyOffDays NOT NULL` | Collisions/backfill assumptions | Verify company codes and null `weeklyOffDays` before apply. |
| `20261218130000_student_foundation_phase01` | Drops `Student.userId` FK/index/column | Irreversible without backup | Confirm already applied (`docs/RELEASE-READINESS-CHECKLIST.md:30`). |
| `20261219180000_merge_manager_into_company_admin` | Deletes MANAGER `UserCompanyScope` rows, rebuilds scopes from assignments, converts `MANAGER` → `COMPANY_ADMIN`, bumps `tokenVersion` | Data-mutating migration | Migration itself aborts if any MANAGER lacks exactly one `EmployeeCompanyAssignment` (`migration.sql:6-17`). Pre-list MANAGER accounts, take backup, verify post-state scopes and role counts. |
| `20261220150000_optimize_payroll_salary_indexes` | Drops 3 ordinary indexes and creates 1 FK index | Blocking DDL on large payroll tables | For large tables use the `CONCURRENTLY` path in `docs/salary-notifications.md:20-24` only with separate owner approval; do not `migrate resolve --applied` until indexes are verified valid/ready. |
| `20261222120000_l01_leave_request_deductible_days` | Adds `deductibleDays`, backfills from `days`, `SET NOT NULL`, **drops `days`** | **Highest risk — destructive column drop inside one migration** | Verify backup + restore rehearsal; run pre/post snapshot SQL in §3; stop on null count, precision drift, or overflow. No partial rollback boundary exists except backup restore. |
| `20261222200000_l02_l03_l04_leave_attendance` | Drops and re-adds check constraints on `LeaveAccrualLedger` | Existing rows may violate new checks | Verify existing rows satisfy the new constraint definitions before apply; back up. |
| `20261222220000_batch2b_placement_management` | Drops non-unique `PlacementInterview_referralId_roundNumber_idx` | Performance only | Confirm query plans/performance acceptable. |
| `20261223001000_enrollment_history` | Drops unique `StudentEnrollment_studentId_batchId_key`, adds partial unique `StudentEnrollment_active_key` (`WHERE status = 'ACTIVE'`) | Rollback to old constraint fails once history duplicates exist | Run duplicate pre-check SQL in §3; `docs/RELEASE-READINESS-CHECKLIST.md:57-66`. |
| `20261224120000_sa05_company_mail_owner_support` | Nullable `CompanyMailOAuthState`/`CompanyMailAccount.employeeId`, owner support, unique `(userId, companyId)` | Additive per migration SQL; verify on target | Check for duplicate `(userId, companyId)` rows before apply; keep `ENABLE_COMPANY_MAIL=false`. |
| `20261226180000_dep01c_super_admin_mfa` | Adds `UserMfaFactor` & `UserMfaRecoveryCode` tables | Additive only; zero existing `User` changes | Requires `MFA_ENCRYPTION_KEY` in runtime env before enabling owner MFA. |

Other additive migrations in the pending set (must still be applied in timestamp order via `migrate deploy`): `add_user_must_change_password`, `add_login_rate_limit`, `add_employee_activation_workflow`, `add_employee_registration_e02c`, `add_employee_profile_change_request`, `add_employee_profile_correction`, `add_employment_management_e03`, `add_employee_education_work_experience_e04`, `add_employee_lifecycle_e07`, `add_withdrawal_previous_status_e071`, `l01_1_leave_sandwich_and_types`, `batch1a_training_and_placement_foundation`, `placement_external_candidate_source`, `batch3_student_finance`.

---

## 3. Preflight SQL (Read-Only, Run Against Target Before Maintenance Window)

Use the operator's normal read-only psql access; do not paste connection strings into tickets. Capture outputs with the release ticket.

```sql
-- 0. Applied migration state
SELECT migration_name, finished_at, rolled_back_at
FROM "_prisma_migrations"
ORDER BY started_at;

-- 1. Leave-days pre-snapshot (l01)
SELECT COUNT(*) AS row_count,
       COALESCE(SUM("days"::numeric), 0) AS legacy_sum,
       COUNT(*) FILTER (WHERE "days" IS NULL) AS null_count,
       COUNT(*) FILTER (WHERE "days"::numeric <> ROUND("days"::numeric, 2)) AS precision_drift_rows,
       COUNT(*) FILTER (WHERE ABS("days"::numeric) >= 10000) AS overflow_rows
FROM "LeaveRequest";

-- 2. Enrollment duplicates (enrollment_history)
SELECT "studentId", "batchId", COUNT(*)
FROM "StudentEnrollment"
GROUP BY "studentId", "batchId"
HAVING COUNT(*) > 1;

-- 3. MANAGER accounts and assignment cardinality (merge_manager_into_company_admin)
-- NOTE: The actual migration (20261219180000_merge_manager_into_company_admin/migration.sql:10-14)
-- counts ALL EmployeeCompanyAssignment rows (active AND inactive) via HAVING count(a.id) <> 1.
SELECT u."id", u."email",
       COUNT(a."id") AS total_assignment_count,
       COUNT(a."id") FILTER (WHERE a."isActive" = true) AS active_assignment_count,
       COUNT(DISTINCT a."companyId") AS distinct_company_count
FROM "User" u
LEFT JOIN "Employee" e ON e."userId" = u."id"
LEFT JOIN "EmployeeCompanyAssignment" a ON a."employeeId" = e."id"
WHERE u."role" = 'MANAGER'
GROUP BY u."id", u."email"
HAVING COUNT(a."id") <> 1
    OR COUNT(a."id") FILTER (WHERE a."isActive" = true) <> 1;

-- 4. Null weeklyOffDays / company code duplicates
SELECT COUNT(*) FROM "Company" WHERE "weeklyOffDays" IS NULL;
SELECT "code", COUNT(*) FROM "Company" GROUP BY "code" HAVING COUNT(*) > 1;

-- 5. Duplicate (userId, companyId) mailboxes before SA-05
SELECT "userId", "companyId", COUNT(*)
FROM "CompanyMailAccount"
GROUP BY "userId", "companyId"
HAVING COUNT(*) > 1;

-- 6. Accrual ledger rows vs L02/L03/L04 check constraints
-- Inspect constraint definitions in prisma/migrations/20261222200000_l02_l03_l04_leave_attendance/migration.sql
-- and verify no existing rows violate them before applying.
```

**Stop conditions:** any null/precision/overflow anomaly on `LeaveRequest.days`; any duplicate enrollment pair; any MANAGER with ≠1 company assignment (the migration aborts anyway); duplicate mailboxes or ledger constraint violations. Do not "fix" data silently — escalate to the owner with the query output.

---

## 4. Upgrade Procedure (Populated Target Database)

1. **Freeze release state:** ensure the exact code state is committed/approved (DEP-01A does not commit or push).
2. **Verify target identity:** confirm the host/port/database from the operator's secret store; never reuse a test or demo URL. Record server version (PostgreSQL 16) and `current_database()`.
3. **Read-only preflight:** run `npx prisma migrate status` (with the target's `DATABASE_URL`) and §3 SQL. Capture outputs. Stop on drift.
4. **Backup:** run `scripts/backup.ps1` (or the equivalent `pg_dump -Fc` procedure) to a protected location, verify checksum/size, then restore into an isolated scratch DB via `scripts/restore-test.ps1` and confirm table/row counts. A backup that has never been restored is not a backup.
5. **Rehearsal:** `prisma migrate deploy` without `SHADOW_DATABASE_URL` was **verified PASS in DEP-02** (`0 → 56` and `36 → 56`). Before production cutover, rehearse against a **restored copy** of the actual production backup if it contains live rows.
6. **Maintenance window:** pause application writes (stop app or enable maintenance mode outside the app), take the final pre-migration backup, then run:
   ```bash
   npx prisma migrate deploy
   ```
   (Compose path: `docker compose up migrate`, `docker-compose.yml:33-45`). Require exit code 0.
7. **Post-migration verification:**
   - `npx prisma migrate status` → no pending/failed migrations.
   - Leave pre/post snapshot equality:
     ```sql
     SELECT COUNT(*) AS row_count, COALESCE(SUM("deductibleDays"), 0) AS new_sum FROM "LeaveRequest";
     ```
     `row_count` and `new_sum` must match the §3 pre-snapshot.
   - MANAGER→COMPANY_ADMIN conversion check: no `MANAGER` role rows remain; scope rows match assignments.
   - Enrollment partial unique index exists and is valid.
   - Index migration verification (if applied normally or via `CONCURRENTLY` path): `pg_index.indisvalid = true` and `indisready = true`.
   - `GET /api/health` returns `200` with `no-store`; then run the smoke checks in `docs/DEPLOYMENT-ROLLBACK-RUNBOOK.md` §4.
8. **Resume writes.**

---

## 5. Fresh Install Procedure (Empty Production Database)

See the dedicated standalone runbook: **[`PRODUCTION-FIRST-INSTALL.md`](PRODUCTION-FIRST-INSTALL.md)**. A fresh empty install exercises zero rows in data-dependent backfills, so it is **not** evidence that a populated-database upgrade is safe.

---

## 6. Rollback

See `docs/DEPLOYMENT-ROLLBACK-RUNBOOK.md`. Key migration-specific constraints:

- **`l01` dropped `LeaveRequest.days`:** rollback requires restoring the pre-migration backup (preferred, with the matching previous app version). Manually re-adding `days DOUBLE PRECISION` and copying from `deductibleDays` is only lossless if no source value had >2 decimals and requires owner approval.
- **`enrollment_history`:** restoring the old unique key will fail once duplicate historical `(studentId, batchId)` rows exist.
- **`CONCURRENTLY` index path:** never mark the migration applied until the equivalent DDL succeeds and indexes are verified valid/ready.
- Never run `prisma migrate reset`, `db push`, or `--accept-data-loss` as a recovery shortcut.

---

## 7. Verification Status & Remaining Limits (DEP-02, 2026-12-27)

- **VERIFIED in DEP-02 (isolated synthetic PostgreSQL `16.15`):**
  - `prisma validate`, `prisma migrate deploy`, `prisma migrate status`, and `prisma migrate diff` all **PASS without `SHADOW_DATABASE_URL`**.
  - Fresh empty install (`0 → 56`), baseline-27 `#28` cardinality abort/convert checks, populated upgrade (`36 → 56`, `20` pending, `0.00` delta), `L01` precision-drift silent rounding proof (`1.333 → 1.33`), `scripts/backup.ps1` + `scripts/restore-test.ps1` (incl. `unihr` refusal), and `P3018` → `P3009` backup-restore recovery all **PASS**.
- **Still UNVERIFIED (requires Owner production access):** actual target DB identity/contents/drift status, encrypted off-host backup upload/retention, and maintenance-window execution against a real production snapshot.
