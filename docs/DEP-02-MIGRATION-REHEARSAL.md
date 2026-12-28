# DEP-02 — Production Database Migration, Backup & Recovery Rehearsal

**Date:** 2026-12-27  
**Reference Worktree:** `C:\Users\nithi\unihr-worktrees\release-office-network-owner-mfa` (`release/office-network-owner-mfa @ a060fca`)  
**Documentation Worktree:** `C:\Users\nithi\unihr-worktrees\dep02-migration-rehearsal` (`docs/dep02-migration-rehearsal` from `a060fca`; uncommitted for Owner review)  
**Evidence & Backups (outside Git):** `C:\Users\nithi\unihr-rehearsal-evidence\dep02-20261227\`  
**Rehearsal Environment:** Three isolated loopback-only `postgres:16-alpine` (PostgreSQL `16.15`) containers (`127.0.0.1:5441`, `5442`, `5443`).  
**Protected Databases Untouched:** `unihr:5432`, `unihr_test:5433`, `unihr_demo:5434`, and all existing worktrees/demo containers.

> **Status:** Rehearsal complete (**PASS**). No production database connection, live migration, deployment, DNS change, secret creation, Git commit, push, PR creation, or feature activation was performed.

---

## 1. Phase 1 — Release & Database Preflight

| Item | Verified Value |
| --- | --- |
| Reference commit | `a060fca` (`release/office-network-owner-mfa`) |
| Remote PR status | `gh` CLI not installed locally (remote PR status not queried) |
| Node.js / npm | `v24.15.0` / `11.12.1` |
| Prisma CLI / `@prisma/client` | `6.19.3` / `6.19.3` |
| PostgreSQL (rehearsal) | `16.15` (`postgres:16-alpine`, `plpgsql:1.0` only; zero extra extensions required) |
| Total migrations | **56** (`20261031063908_init_postgres` → `20261226180000_dep01c_super_admin_mfa`) |
| Documented dev baseline | **36** (`20261220150000_optimize_payroll_salary_indexes`) |
| Exact pending count (36 → 56) | **20** migrations (`#37`–`#56`) — prior docs stating `19` predated `#56 dep01c_super_admin_mfa` |
| `SHADOW_DATABASE_URL` | **NOT required** for `prisma validate`, `prisma migrate deploy`, `prisma migrate status`, or `prisma migrate diff --from-schema-datasource` (empirically verified unset) |
| Notable migration formatting | `#9` `20261121_attendance_foundation` uses an 8-digit timestamp (sorts cleanly before `20261121010000`); `#28` and `#53` wrap statements in explicit `BEGIN; ... COMMIT;` |

### Key Risky / Data-Mutating Migrations Reviewed

1. `#2` `20261031072800_money_to_decimal` (baseline): converts money columns to `DECIMAL(12,2)`.
2. `#3` `20261120062600_audit_log_immutable_actor` (baseline): drops `AuditLog_userId_fkey`.
3. `#15` `20261125180000_institute_tenant_isolation` (baseline): aborts unless exactly 1 `INSTITUTE` company exists; backfills and enforces `NOT NULL` on 8 institute tables.
4. `#17` `20261201120000_company_codes_and_week_off_policy` (baseline): company code normalization + `weeklyOffDays NOT NULL`.
5. `#26` `20261218130000_student_foundation_phase01` (baseline): drops `Student.userId` FK/index/column.
6. `#28` `20261219180000_merge_manager_into_company_admin` (baseline): converts `MANAGER` → `COMPANY_ADMIN`, rebuilds `UserCompanyScope` from assignments, bumps `tokenVersion`; aborts unless every `MANAGER` has exactly 1 `EmployeeCompanyAssignment` (active + inactive combined).
7. `#36` `20261220150000_optimize_payroll_salary_indexes` (baseline): drops 3 redundant indexes, adds `SalaryStructureProposal_submittedById_idx` (use `CONCURRENTLY` outside transaction on large live tables).
8. `#47` `20261222120000_l01_leave_request_deductible_days` (**pending, HIGHEST RISK**): adds `deductibleDays DECIMAL(6,2)`, backfills `ROUND(("days")::numeric, 2)`, enforces `NOT NULL DEFAULT 0`, and **drops `LeaveRequest.days`**.
9. `#49` `20261222200000_l02_l03_l04_leave_attendance` (pending): drops and replaces `LeaveAccrualLedger` check constraints (`entryType`, `month`, `runId`).
10. `#51` `20261222220000_batch2b_placement_management` (pending): updates `PlacementOffer` and drops non-unique `PlacementInterview_referralId_roundNumber_idx`.
11. `#53` `20261223001000_enrollment_history` (pending): adds partial unique `StudentEnrollment_active_key` (`WHERE "status" = 'ACTIVE'`), drops old unique `StudentEnrollment_studentId_batchId_key`.
12. `#55` `20261224120000_sa05_company_mail_owner_support` (pending): makes `employeeId` nullable on 3 mail tables, adds sync lease columns and `isRead DEFAULT true`, adds unique `CompanyMailAccount_userId_companyId_key`.
13. `#56` `20261226180000_dep01c_super_admin_mfa` (pending): additive `UserMfaFactor` and `UserMfaRecoveryCode` tables.

---

## 2. Phase 2 — Isolated Rehearsal Environment

| Container | Volume | Database | User | Loopback Port |
| --- | --- | --- | --- | --- |
| `unihr-rehearsal-fresh` | `unihr_rehearsal_fresh_data` | `unihr_rehearsal_fresh` | `rehearsal_user` | `127.0.0.1:5441` |
| `unihr-rehearsal-upgrade` | `unihr_rehearsal_upgrade_data` | `unihr_rehearsal_upgrade` | `rehearsal_user` | `127.0.0.1:5442` |
| `unihr-rehearsal-restore` | `unihr_rehearsal_restore_data` | `unihr_rehearsal_restore` | `rehearsal_user` | `127.0.0.1:5443` |

Fail-closed identity checks verified both `docker port <container> 5432` and `current_database() | current_user` before every mutation. Synthetic credentials were generated at runtime and stored only under `C:\Users\nithi\unihr-rehearsal-evidence\dep02-20261227\.rehearsal-pw`.

---

## 3. Phase 3 — Fresh Production Installation Verdict: **PASS**

- `prisma validate` (no `SHADOW_DATABASE_URL`): **exit `0`**.
- `prisma migrate deploy` (no `SHADOW_DATABASE_URL`): **exit `0`**, **56/56** applied in **9,442 ms**.
- `prisma migrate status`: **exit `0`**, `Database schema is up to date!`.
- `prisma migrate diff --from-schema-datasource ... --to-schema-datamodel ... --exit-code`: **exit `0`**, `No difference detected.`
- Schema audit: `99` public tables (`98` app tables + `_prisma_migrations`), `99` PKs, `266` FKs, `48` unique constraints, `79` unique indexes (`19` partial), `12` check constraints, `0` invalid/unready indexes, extension `plpgsql:1.0` only.
- Empty-table check: `NON_EMPTY_TABLES_TOTAL: 0` (no demo users, sample data, or default credentials).
- Independent Owner bootstrap (`scripts/bootstrap-superadmin.ts`):
  - Run 1: `CREATED` (`exit 0`; `users=1`, `sa_users_valid=1`, `employees=0`, `companies=0`, `audit_bootstrap=1`, `audit_has_password=0`).
  - Run 2 (same email): `ALREADY_EXISTS` (`exit 0`, idempotent).
  - Run 3 (different email): aborted (`exit 1`, prevents duplicate active owner).
- Manual initialization verified: `LQS` (`NORMAL`), `LKE` (`NORMAL`), `YBW` (`INSTITUTE`) inserted cleanly; confirmed `Shift`, `LeaveType`, `Department`, `Designation`, `OfficeLocation`, and `CompanyPayRule` start at `0` rows and require explicit setup (see [`PRODUCTION-FIRST-INSTALL.md`](PRODUCTION-FIRST-INSTALL.md)).
- Production defaults verified: `feature-gates.ts` returns `{"demo":false,"payroll":false,"institute":false,"companyMail":false}`; `network-access.ts` allows `198.51.100.10`, denies `203.0.113.55` (`IP_NOT_ALLOWED`), denies missing IP (`MISSING_CLIENT_IP`), errors on missing CIDRs, and rejects `APP_ENV=local-demo` on HTTPS (`CONFIG_ERROR`); `mfa.ts` AES-256-GCM roundtrip (`v1:`) succeeds, generates `10` recovery codes (`64`-char HMAC-SHA256 hashes), and throws without `MFA_ENCRYPTION_KEY`.

---

## 4. Phase 4 — Populated Database Upgrade Verdict: **PASS**

### 4.1 Historical Migration `#28` Verification (Baseline-27 Scratch DB)

Verified `20261219180000_merge_manager_into_company_admin` on disposable `unihr_rehearsal_mgr27` (dropped after verification):
- **Case A (`MANAGER` with `0` assignments):** Aborted (`exit 3`: `Resolve managers with missing or multiple company assignments before conversion`); `role_after = MANAGER`.
- **Case B (`MANAGER` with `2` assignments):** Aborted (`exit 3`, same error); `role_after = MANAGER`.
- **Case C (`MANAGER` with `1` assignment `c-lqs`, stale scope `c-lke`, `tokenVersion = 1`):** Committed (`exit 0`); post-state `COMPANY_ADMIN | tv=2 | scope=c-lqs`.

### 4.2 Baseline-36 → 56 Upgrade (`unihr_rehearsal_upgrade:5442`)

- Reconstructed baseline-36 cleanly in **9,789 ms** (`36` finished migrations).
- Seeded representative synthetic fixtures: 3 companies (`LQS`, `LKE`, `YBW`), 6 users (independent `SUPER_ADMIN` owner with no `Employee` row, `COMPANY_ADMIN`, `HR`, 3 employees incl. 1 shared across `LQS`+`LKE`), manager links, 6 attendance rows, 5 leave balances, 3 accrual ledger rows (`OPENING_LEGACY` + `ACCRUAL`), 4 legacy `LeaveRequest.days` rows, payroll/salary structures/proposals/lines/adjustments, 2 students, 2 enrollments, 3 fee payments (`PAYMENT` + `REFUND`), 1 employee-linked `CompanyMailAccount`, 2 `CompanyMailMessage` rows, and 3 `AuditLog` entries.
- Pre-upgrade `prisma migrate status`: confirmed **20 pending migrations** (`#37`–`#56`, `exit 1` as expected).
- Upgrade `prisma migrate deploy`: **exit `0`**, **6,890 ms**.
- Post-upgrade `prisma migrate status`: `56 migrations found`, `Database schema is up to date!` (`exit 0`).
- Post-upgrade `prisma migrate diff`: `No difference detected.` (`exit 0`).

### 4.3 Before/After Reconciliation (`0` Unexpected Differences)

| Metric | Baseline 36 (Pre) | Upgraded 56 (Post) | Delta |
| --- | ---: | ---: | ---: |
| `companies` / `users` / `employees` | `3` / `6` / `5` | `3` / `6` / `5` | `0` |
| `user_company_scopes` / `emp_assignments` / `emp_with_manager` | `3` / `6` / `3` | `3` / `6` / `3` | `0` |
| `attendance` / `audit_logs` | `6` / `3` | `6` / `3` | `0` |
| `leave_balances` / `credited_sum` / `used_sum` | `5` / `54.00` / `8.25` | `5` / `54.00` / `8.25` | `0.00` |
| `leave_accrual_ledger` | `3` | `3` | `0` |
| `leave_requests` / `days`→`deductibleDays` sum | `4` / `5.25` | `4` / `5.25` (`numeric(6,2)`) | `0.00` |
| `payroll_legacy_count` / `net_sum` | `2` / `105199.25` | `2` / `105199.25` | `0.00` |
| `payroll_run_count` / `gross_sum` / `net_sum` | `1` / `112500.50` / `105199.25` | `1` / `112500.50` / `105199.25` | `0.00` |
| `payroll_line_count` / `net_sum` / `tds_sum` | `2` / `105199.25` / `3301.25` | `2` / `105199.25` / `3301.25` | `0.00` |
| `payroll_adj_sum` / `salary_proposals_gross_sum` | `1500.75` / `55000.00` | `1500.75` / `55000.00` | `0.00` |
| `students` / `student_enrollments` | `2` / `2` | `2` / `2` | `0` |
| `fee_payments_count` / `fee_net_collected` (`PAYMENT - REFUND`) | `3` / `19000.25` | `3` / `19000.25` | `0.00` |
| `mail_accounts` / `mail_messages` | `1` / `2` | `1` / `2` (`isRead=true`: `2`) | `0` |
| `LeaveRequest.days` column remaining | `1` (double precision) | `0` (dropped) | Expected |
| `StudentEnrollment` unique index | old key present | old `0`, partial `StudentEnrollment_active_key` valid (`1`) | Expected |
| `CompanyMailAccount.employeeId` / `(userId, companyId)` | `NOT NULL` / no unique | `YES` (nullable) / unique valid (`1`) | Expected |
| `idx36` redundant dropped / new `submittedById_idx` valid | `0` / `1` | `0` / `1` | Exact |
| `UserMfaFactor` / `UserMfaRecoveryCode` tables | `0` / `0` | `1` / `1` | Expected |
| `migrations_failed` / `invalid_indexes` / orphan FKs | `0` / `0` / `0` | `0` / `0` / `0` | `0` |

### 4.4 L01 Precision-Drift Negative Test

On disposable `unihr_rehearsal_failtest`, a synthetic row with `days = 1.333` was inserted. Preflight SQL caught **`1` drift row**, and applying `20261222120000_l01_leave_request_deductible_days` silently rounded **`1.333 → 1.33`**. This empirically confirms the preflight stop condition in [`PRODUCTION-MIGRATION-PLAN.md`](PRODUCTION-MIGRATION-PLAN.md) is mandatory before upgrading any live populated database.

---

## 5. Phase 5 — Backup, Restore & Disaster Recovery Evidence

| Artifact / Check | Size | SHA-256 | Duration | Result |
| --- | ---: | --- | ---: | --- |
| Pre-migration dump (`pre-migration-b36.dump`) | `240,566 B` | `0daabc033bf5a2c90e8b1034760c69b02a58d5d1a307016ca78887a7790860a3` | `700 ms` | **PASS** (`PGDMP`, `69` table defs / `69` data / `547` TOC lines) |
| Pre-migration restore (`unihr_rehearsal_restore`) | — | verified | `2,379 ms` | **PASS** (`0` diff across all `41` metrics) |
| Post-migration dump via `scripts/backup.ps1` | `400,326 B` | `43f0c49de3c89134b8e151ce16f9216c551b028e68142c43bba9e93bc8e8440e` | `4,200 ms` | **PASS** |
| Post-migration restore via `scripts/restore-test.ps1` | — | verified | `8,354 ms` | **PASS** (`99/99` tables, `0` diff across reconciliation checks) |
| Safety refusal (`-ScratchDb unihr`) | — | — | — | **PASS** (`exit 1`, refused production DB name) |
| Failed migration (`P3018` → `P3009`) + restore recovery | — | — | — | **PASS** (`finished_at = NULL` blocked retry with `P3009`; backup restore recovered cleanly to `36` migrations, `0` failed, without `migrate reset` or `db push`) |

*Production timing note:* These timings measure small synthetic databases on local loopback Docker. Real production durations scale with table/WAL size, storage IOPS, and network transfer for encrypted off-host upload. See [`DATABASE-BACKUP-AND-RECOVERY.md`](DATABASE-BACKUP-AND-RECOVERY.md) for planning guidance, RPO/RTO targets, and off-host encryption recommendations.

---

## 6. Phase 6 — Production-Like Application Smoke Test: **29/29 PASS**

Executed directly against the unmodified `a060fca` standalone production server (`node .next/standalone/server.js`, `NODE_ENV=production`, `APP_ENV=production`, `NEXTAUTH_URL=https://hrms.example.test`, `OFFICE_ALLOWED_CIDRS=198.51.100.10/32`, `TRUSTED_PROXY_MODE=X_REAL_IP`, all optional modules OFF, no email/Zoho/S3 credentials) connected to `unihr_rehearsal_fresh:5441` on `127.0.0.1:3010`:

- Startup `/api/health` → `200 {"ok":true,"db":"up"}` (`Cache-Control: no-store`); `/login` → `200`; anonymous `/api/employees` & `/api/auth/mfa` → `401`.
- Remote Owner without MFA denied; office Owner login succeeded with `mustChangePassword=true` → password change `200` → re-login `mustChangePassword=false`.
- Default-disabled modules verified: `GET /api/payroll` → empty `200`, `POST /api/payroll` → `403`, `GET /api/students` → `403`, `GET /api/company-mail/status` → `404 {"error":"Company Mail module is disabled"}`, `POST /api/internal/jobs/salary-effective-notifications` → `503`.
- Owner MFA setup returned `manualKey` + local PNG QR `data:image/png;base64,...`; verify enabled MFA, issued `10` recovery codes, invalidated prior session (`401`); remote Owner login **with valid TOTP** succeeded and listed all `3` companies (`LQS`, `LKE`, `YBW`).
- Employee provisioning (`POST /api/employees`) → `201`; newly created employee remained inactive (`isActive=false`) and failed closed before activation.
- Office `COMPANY_ADMIN` isolated to `LQS` only (`count=1`); remote `COMPANY_ADMIN` login denied; existing non-owner session leaving office rejected with `403 OFFICE_NETWORK_REQUIRED`.
- Activated synthetic employee completed `CHECK_IN` (`200`) and leave request (`201`).
- After Node server restart: `attendance=1`, `leave=1`, `mfa=1` persisted.
- DB stop → `/api/health` returned `503 {"ok":false,"db":"down"}`; DB restart → `/api/health` recovered to `200 {"ok":true,"db":"up"}`.

*Scope note:* Phase 6 exercised the standalone Node production build directly; Docker container packaging checks (`uid=1001(nextjs)`, `/app/.env*` stripped, `prisma`/`@prisma/config`/`effect` absent) were reused from DEP-01C.4 (`a060fca`) without rebuilding the image during DEP-02.

---

## 7. Phase 7 — Defensive Deployment Review (Prisma CLI Advisories)

- `npm audit --json`: **`3 high`**, `0 critical`, `0 moderate`, `0 low`.
- Single root advisory: **`GHSA-7589-6fvf-x4pw`** — *Effect: ReDoS in `Schema.TemplateLiteral` compiled regex* (`effect <= 3.22.0` → `@prisma/config >= 6.13.0-dev.1` → `prisma 6.13.0-dev.1 - 7.10.1 || >=8.1.0-dev.1`).
- **Runtime exposure in Docker runner:** **Absent.** Inspected `.next/standalone/node_modules`: `prisma: False`, `@prisma/config: False`, `effect: False`, `@prisma/client: True`.
- **Follow-up cleanup noted (non-blocking):** `package.json` currently lists `"prisma": "^6.11.1"` under `dependencies` rather than `devDependencies`. Moving it to `devDependencies` (separate PR) prevents non-Docker `npm ci --omit=dev` installs from bundling Prisma CLI.
- **Compensating controls:** Run `prisma migrate deploy` only in the isolated one-shot `migrate` container / operator step, never expose Prisma CLI to untrusted user input, and track a separately approved Prisma 7+ major upgrade after upstream patches settle. No major upgrades or lockfile changes were made in DEP-02.

---

## 8. Reused Verification & Known Limitations

- Reused valid `DEP-01C.4` (`a060fca`) evidence (zero `src/` or `prisma/` changes in DEP-02): Vitest `259/259` (`1,602/1,602`), Playwright `167/167`, `next build` (`108/108`), Compose/Caddy validation, and Docker smoke (`exit 0`).
- **Untested / pending owner items:** Actual production database identity and row contents, remote PR status (`gh` unavailable), live VPS/Caddy TLS/DNS, Airtel Dedicated Static IPv4 or WireGuard VPN, off-host encrypted backup upload, real Zoho/Resend/S3 integrations, and CA sign-offs (`K1–K10`, `T2.1–T2.5`).
- **Cleanup note:** All three disposable `DEP-02` rehearsal containers and volumes were removed after verification (see final report); external evidence under `C:\Users\nithi\unihr-rehearsal-evidence\dep02-20261227\` was retained outside Git.
