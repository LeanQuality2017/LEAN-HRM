# LEAN CUBE Release Readiness Checklist (Tracker 15)

**Status:** Draft checklist only. **No dev/prod migration, deployment, Git push, or live feature activation is authorized by this document.**  
**Prepared:** 2026-12-22 (from `feat/employee-scoped-details`, base `f9673d5`, verified against isolated `unihr_test:5433`).

## 1. Migration Inventory & Order

- Total migrations in `prisma/migrations/`: **54** (all 54 verified applied on isolated `unihr_test:5433`).
- Last recorded dev baseline (from `docs/HRMS-TRACKER.md`): **36** migrations applied (`PR #54` / `bbda4f2`).
- **18 pending migrations** since baseline (verify exact `prisma migrate status` against target before rollout):
  1. `20261221121500_add_user_must_change_password`
  2. `20261221122500_add_login_rate_limit`
  3. `20261221123800_add_employee_activation_workflow`
  4. `20261221134000_add_employee_registration_e02c`
  5. `20261221153000_add_employee_profile_change_request`
  6. `20261221161000_add_employee_profile_correction`
  7. `20261221170000_add_employment_management_e03`
  8. `20261221184500_add_employee_education_work_experience_e04`
  9. `20261221193000_add_employee_lifecycle_e07`
  10. `20261221201500_add_withdrawal_previous_status_e071`
  11. `20261222120000_l01_leave_request_deductible_days` **(destructive column drop — see §2)**
  12. `20261222180000_l01_1_leave_sandwich_and_types`
  13. `20261222200000_l02_l03_l04_leave_attendance`
  14. `20261222210000_batch1a_training_and_placement_foundation`
  15. `20261222220000_batch2b_placement_management`
  16. `20261222233000_placement_external_candidate_source`
  17. `20261223001000_enrollment_history` **(index replacement — see §3)**
  18. `20261223010000_batch3_student_finance`

> Historical note: `20261218130000_student_foundation_phase01` contains `DROP COLUMN IF EXISTS "userId"`. Confirm it is already recorded as applied in the target `_prisma_migrations` table before rollout.

## 2. Destructive Migration Guard: `20261222120000_l01_leave_request_deductible_days`

This migration runs all 3 steps (`ADD "deductibleDays" DECIMAL(6,2)`, `UPDATE ... ROUND(("days")::numeric, 2)`, `SET NOT NULL DEFAULT 0`, `DROP COLUMN "days"`) in a single file.

**Required before applying to dev/prod:**
1. Take a verified `pg_dump` backup and rehearse restore into a disposable database.
2. Capture pre-migration baseline counts, sum, and precision anomalies:
   ```sql
   SELECT COUNT(*) AS row_count,
          COALESCE(SUM("days"::numeric), 0) AS legacy_sum,
          COUNT(*) FILTER (WHERE "days" IS NULL) AS null_count,
          COUNT(*) FILTER (WHERE "days"::numeric <> ROUND("days"::numeric, 2)) AS precision_drift_rows,
          COUNT(*) FILTER (WHERE ABS("days"::numeric) >= 10000) AS overflow_rows
   FROM "LeaveRequest";
   ```
   - **STOP** if `null_count > 0`, `precision_drift_rows > 0`, or `overflow_rows > 0` without owner reconciliation.
3. Post-migration verification:
   ```sql
   SELECT COUNT(*) AS row_count,
          COALESCE(SUM("deductibleDays"), 0) AS new_sum
   FROM "LeaveRequest";
   ```
   - Confirm `row_count` and `new_sum` match the pre-migration snapshot exactly.
4. **Rollback:** Because `"days"` is dropped, rolling back requires restoring the pre-migration backup (or adding back `"days" DOUBLE PRECISION` and copying from `"deductibleDays"` — only safe if no >2-decimal precision existed).

## 3. Index Migration Note: `20261223001000_enrollment_history`

- Replaces unique constraint `StudentEnrollment_studentId_batchId_key` with partial unique index `StudentEnrollment_active_key` (`WHERE "status" = 'ACTIVE'`) plus non-unique index `StudentEnrollment_studentId_batchId_idx`.
- **Rollback caution:** Once historical re-enrollments exist for the same `(studentId, batchId)`, restoring `StudentEnrollment_studentId_batchId_key` will fail. Verify zero duplicates first:
  ```sql
  SELECT "studentId", "batchId", COUNT(*)
  FROM "StudentEnrollment"
  GROUP BY "studentId", "batchId"
  HAVING COUNT(*) > 1;
  ```

## 4. Feature Gates, Jobs & Fail-Closed Defaults

Verify before rollout:
- `isPayrollEnabled()`: stays **OFF** until `P01`/`P02` CA-signed statutory rules and worked CTC examples are approved.
- `ENABLE_COMPANY_MAIL`: stays **OFF** unless OAuth credentials, redirect URIs, and token encryption are explicitly approved and configured.
- `EMAIL_ENABLED`: keep `false` until live SMTP/sender domain and bounce handling are owner-approved.
- `POST /api/internal/jobs/salary-effective-notifications`: fails closed (`503 Job disabled`) unless `SALARY_JOB_SECRET` (`>=32` chars) and `SALARY_NOTIFICATIONS_FROM` are set; verify idempotency and activation date before scheduling.
- `applyDueEmploymentChanges()` (E03.1/E03.2): no live scheduler enabled; requires explicit owner decision before automation.
- Storage: mock disk storage (`mock-storage.ts`) is strictly non-production; production S3-compatible bucket, encryption, backup, and signed URL/download tests require explicit owner approval before going live.
- `prisma db push` and `prisma/seed.ts` are **forbidden** on dev/prod.

## 5. Post-Deploy Smoke Checks (after owner-approved rollout)

1. `GET /api/health` returns `200` (`no-store`).
2. `public/sw.js` does not cache `/api/*`.
3. Anonymous requests to protected APIs return `401`; deactivated user sessions fail closed (`401`).
4. `SUPER_ADMIN`, `COMPANY_ADMIN`, `HR`, `EMPLOYEE` isolation spot-check across `/employees`, `/audit`, `/documents`, `/leaves/approvals`, `/work-reports`, `/api/fees`, `/api/placements`.
5. Sensitive downloads (`fees/export/xlsx`, `fees/[id]/receipt`, `students/export`, `students/[id]/enrollments/[enrollmentId]/certificate`, `export/[type]`, `payroll/settlement/[id]/statement`, `employees/[id]/photo`) return `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.
6. Monitoring/alerting: verify server logs use redacted output (note residual raw `console.error`/`console.warn` sites documented in `T6.1`).

## 6. Pending Owner & CA Gates (Must Resolve Before Activation)

- **Payroll & Statutory (`P01`/`P02`/`P03`):** Signed CA confirmation per company (`LQS`, `LKE`, `YBW`) for PF/ESI/PT/TDS, effective dates, rounding, `ptState` defaults (MH vs TN), worked CTC examples, and separate payroll activation approval.
- **Leave & Attendance (`T3.2`):** 2-hour cancellation anchor/exceptions; probation leave eligibility; gross vs net worked minutes for 240-min `HALF_DAY` threshold; encashment divisor/payout (CA).
- **Institute (`T2.1`–`T2.5`, `T5.13`):** Official GST rates/GSTIN; whether archived students release batch seats; whether `earlyInterviewReason` is mandatory; whether re-referral after `JOINED` is allowed; whether `PATCH /api/placements/offers/[id]` locks CTC/dates after `JOINED`; whether `/api/students/[id]/assessments` exposes `passingScore`/`passedCount`.
- **HR/Core (`T5.02`–`T5.11`, `T5.15`):** `AuditLog` `companyId`/`outcome` additive migration decision; `E06` document verification (on hold); `E05` remains removed; `POST /api/users/reset-password` inactive/mustChangePassword behavior; whether settlement blocks on active `AssetAssignment` or pending `LeaveRequest`; `SUPER_ADMIN` MFA.
- **Operations:** Production object storage test approval, live email credentials, scheduler secrets/activation date, explicit Git PR/squash-merge and deployment approvals.
