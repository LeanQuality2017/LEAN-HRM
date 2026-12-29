# UniHR — Owner Input Required (Consolidated Manual Actions)

**Created:** 2026-12-26 (DEP-01A + OPT-01F closeout; updated DEP-01B)
**Purpose:** Single checklist of every decision, approval, secret, and manual action only the Owner can provide before production release. Nothing below is authorized by this document. Work stays stopped until the Owner responds.

**Reading guide:** Items marked **[BLOCKER]** gate any production release. Items marked **[FEATURE]** gate only that optional module and can stay disabled after a core release. Items marked **[FOLLOW-UP]** are non-blocking cleanups.

---

## 1. Release Governance & Git

- [x] **[PR #59 MERGED]** `release/hrms-core-readiness` (`0921487`) merged into `origin/main @ a3f1e8f` (tree-equivalent: `a67daac59626fbf187f3eb19927eba803149cf32`).
- [x] **[DEP-01C.3 / PR #60]** `release/office-network-owner-mfa` -> `main` merged as **PR #60 (`aa42481`)**.
- [x] **[DEP-01C.4 HARDENED]** `docker-compose.yml` loopback-bound (`127.0.0.1:${APP_PORT:-3000}:3000`), `APP_ENV=production` forced, `OFFICE_ALLOWED_CIDRS`/`TRUSTED_PROXY_MODE`/`MFA_ENCRYPTION_KEY` required fail-closed; `deploy/Caddyfile` sets `X-Real-IP` & `X-Forwarded-For` to `{remote_host}` (`caddy validate` + `caddy adapt` verified); `network-access.ts` rejects non-loopback `APP_ENV=local-demo`.
- [ ] **[FOLLOW-UP / DEP-01C.4]** Remaining `3 high` npm advisories are CLI/build-only (`effect@3.21.0 -> @prisma/config@6.19.3 -> prisma@6.19.3`, verified absent from `.next/standalone` and runner image). Review Prisma 7+ major upgrade separately when ready.
- [ ] **[BLOCKER]** Approve deployment only after `DEP-01B` Phase 5 verification and `DEP-01C` network/hosting/MFA prerequisites pass.
- [ ] **[FOLLOW-UP]** Remote GitHub CI run `51910983150` (`api-contract.test.ts:562` on unseeded CI DB) was root-caused and fixed in `DEP-01B` Phase 4 (`gh` CLI remains unavailable locally; confirm CI green after PR push).

## 2. Deployment Target & Operations

- [ ] **[BLOCKER / DEP-01C]** Approve hosting decision ([`docs/DEP-01C-HOSTING-COMPATIBILITY.md`](DEP-01C-HOSTING-COMPATIBILITY.md)): GoDaddy Deluxe (1 GB shared LVE RAM, no native PostgreSQL, unverified Node 24) is **not recommended**. Approve Linux VPS (e.g. Hostinger KVM 2 ~₹799/mo intro + GST or DigitalOcean 4 GB ~$24/mo; AWS excluded) with Docker Compose + PostgreSQL 16 + Caddy 2, or ask GoDaddy support the 6 verification questions in §6.
- [ ] **[BLOCKER / DEP-01C]** Confirm Dedicated Static Public IPv4 with Airtel (or approve WireGuard/Tailscale office VPN fallback documented in [`docs/OFFICE-NETWORK-ACCESS.md`](OFFICE-NETWORK-ACCESS.md)). Provide final `OFFICE_ALLOWED_CIDRS` and `TRUSTED_PROXY_MODE` for production.
- [ ] **[BLOCKER / DEP-01C]** Generate and store `MFA_ENCRYPTION_KEY` (32 bytes / 64 hex chars) separately from DB backups. *(Owner-approved `qrcode@^1.5.4` + `@types/qrcode@^1.5.6` MIT packages are installed and integrated locally in `DEP-01C.1`.)*
- [x] **[DEP-01C.4]** Hardened on `release/office-network-owner-mfa` (merged into `main` as **PR #60 / `aa42481`**). `npm audit fix` resolved `9/12` advisories (`1 critical` + `8 moderate`). Full Vitest (`259/259`, `1,602/1,602`), full uninterrupted Playwright (`167/167`, `41.3m`, `0` failures), isolated `108/108` build, Compose/Caddy validation, and Docker smoke (`exit 0`, health `503` down + `200` up) verified on `unihr_test:5433`.
- [ ] **[BLOCKER]** Confirm the reverse proxy terminates TLS and **overwrites** `X-Forwarded-For` (rate limiting trusts the first forwarded hop; `src/lib/rate-limit.ts:84-106`). Confirm HSTS behavior.
- [ ] **[BLOCKER]** Approve monitoring/alerting targets (health endpoint, container restarts, error logs) and log access controls.
- [ ] **[BLOCKER]** Approve encrypted backup destination, retention, and off-host copy (`scripts/backup.ps1` default `X:\backups` is local-only).

## 3. Production Secrets to Generate / Store (Never Commit)

- [ ] **[BLOCKER]** `POSTGRES_PASSWORD` — 48 URL-safe characters (no `openssl rand -base64`; `+ / =` break `DATABASE_URL`). Must be set before first DB initialization.
- [ ] **[BLOCKER]** `NEXTAUTH_SECRET` — high-entropy production-only value (recommend 64 hex chars / ≥256 bits). Resolve doc conflict: `.env.example` says 64+ hex, `DEPLOY.md` says 32+ base64.
- [ ] **[BLOCKER]** `BIOMETRIC_API_KEY` — production-only key if biometric sync is used.
- [ ] **[BLOCKER]** First-owner bootstrap credentials for the one-off CLI (`SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_INITIAL_PASSWORD`); delete from env after bootstrap. Initial password 12–256 chars with letter+digit.
- [ ] **[FEATURE]** `SALARY_JOB_SECRET` (≥32 bytes random) only when salary-effective notifications scheduler is approved.
- [ ] **[FEATURE]** `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (plus `S3_BUCKET`, `S3_REGION`, optional `S3_ENDPOINT`) when document storage is enabled.
- [ ] **[FEATURE]** `RESEND_API_KEY`, `EMAIL_FROM` only when live email is approved.
- [ ] **[FEATURE]** `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `COMPANY_MAIL_ENCRYPTION_KEY` only when Company Mail is approved. Back up the encryption key separately — losing it makes stored refresh tokens undecryptable.

## 4. Migration Approval & Maintenance Window

- [ ] **[BLOCKER]** Approve a maintenance window for `prisma migrate deploy` on the populated target database (**20** migrations pending from the documented 36 baseline, including `#55` SA-05 and `#56` DEP-01C MFA — or follow [`PRODUCTION-FIRST-INSTALL.md`](PRODUCTION-FIRST-INSTALL.md) for an empty DB).
- [ ] **[BLOCKER]** Provide/confirm target database identity and read-only `prisma migrate status`; reconcile against `docs/PRODUCTION-MIGRATION-PLAN.md`.
- [x] **[DEP-02 REHEARSED]** Synthetic backup/restore rehearsal, fresh install (`0→56`), baseline-27 `#28` check, populated upgrade (`36→56`, `0.00` delta), `L01` precision-drift proof (`1.333→1.33`), and `P3018`/`P3009` backup-restore recovery **PASSED** on isolated PostgreSQL `16.15` ([`DEP-02-MIGRATION-REHEARSAL.md`](DEP-02-MIGRATION-REHEARSAL.md)).
- [ ] **[BLOCKER]** Before migrating any live populated DB, run read-only preflight SQL (check `LeaveRequest.days` precision drift, duplicate enrollments, `MANAGER` cardinality, duplicate mailboxes), take a verified pre-migration backup, and explicitly approve:
  - `20261222120000_l01_leave_request_deductible_days` — destructive drop of `LeaveRequest.days` after backfill; stop on null/precision/overflow anomalies (`1.333` silently rounds to `1.33`).
  - `20261219180000_merge_manager_into_company_admin` — converts/deletes MANAGER scopes; confirm MANAGER accounts and exactly-one-company assignments (if still pending on target).
  - `20261223001000_enrollment_history` — unique-key replacement; check duplicate `(studentId, batchId)` rows.
  - `20261220150000_optimize_payroll_salary_indexes` — choose normal migration or separate approved `CREATE/DROP INDEX CONCURRENTLY` path for large tables (if still pending on target).
- [x] **[DEP-02 RESOLVED]** `SHADOW_DATABASE_URL` is **NOT required** for `prisma validate`, `prisma migrate deploy`, `prisma migrate status`, or `prisma migrate diff --from-schema-datasource` (empirically verified unset in DEP-02).
- [ ] **[BLOCKER]** Confirm no dev/demo/production DB has drifted or already applied a subset of migrations out of order.

## 5. Feature Activation Decisions

### 5.1 Payroll — `ENABLE_PAYROLL` (keep `false` until signed off)

CA/statutory confirmation still pending (`docs/PAYROLL-DECISIONS.md`):
- [ ] **[FEATURE]** `K1` Working-days basis & LOP divisor (currently defaults to `CALENDAR`).
- [ ] **[FEATURE]** `K2` OT multiplier & hourly rate basis (currently defaults to 1.5×, derived hourly rate).
- [ ] **[FEATURE]** `K3` PF ceiling proration on mid-month join (currently prorates basic then caps ₹15,000).
- [ ] **[FEATURE]** `K4` ESI continuation across contribution period when wage crosses ₹21,000 (currently evaluates monthly).
- [ ] **[FEATURE]** `K5` Professional-tax state slabs & February apportionment (unknown state hard-errors; confirmed).
- [ ] **[FEATURE]** `K6` Missing-attendance default policy (currently full pay with zero LOP).
- [ ] **[FEATURE]** `K7` Leave encashment divisor & eligibility on separation (currently Basic / 30).
- [ ] **[FEATURE]** `K8` Gratuity part-year rounding & 5-year rule (currently >6 months rounds up).
- [ ] **[FEATURE]** `K9` Statutory bonus base ceiling (currently ₹7,000/month default).
- [ ] **[FEATURE]** `K10` TDS slabs/rebate/surcharge — marked confirmed statutory, revalidate for the applicable financial year at activation.
- [ ] **[FEATURE]** Approve worked CTC examples, rounding, `ptState` defaults (MH vs TN), and effective dates per company (`LQS`, `LKE`, `YBW`).
- [ ] **[FEATURE]** Confirm payroll run operational rules (publish/lock/processed process, authorization roles, finalization timing).

### 5.2 Leave, Attendance & Accrual

- [ ] **[FEATURE]** `T3.2` 2-hour cancellation anchor/exceptions.
- [ ] **[FEATURE]** Probation leave eligibility.
- [ ] **[FEATURE]** Half-day `240`-minute threshold: gross vs net worked minutes.
- [ ] **[FEATURE]** Leave encashment divisor/payout (CA).
- [ ] **[FEATURE]** `LEAVE_ACCRUAL_LEDGER_START` cutover: approve HR cutover month and complete `docs/LEAVE-ACCRUAL-CUTOVER-RUNBOOK.md` (leave env var unset until then).
- [ ] **[FEATURE]** Confirm attendance web vs biometric cutoff alignment policy (whether to unify).

### 5.3 Institute — `ENABLE_INSTITUTE` (keep `false` until signed off)

- [ ] **[FEATURE]** `T2.1`–`T2.5` / `T5.13`: official GST rates/GSTIN; whether archived students release batch seats; whether `earlyInterviewReason` is mandatory; whether re-referral after `JOINED` is allowed; whether `PATCH /api/placements/offers/[id]` locks CTC/dates after `JOINED`; whether `/api/students/[id]/assessments` exposes `passingScore`/`passedCount`.

### 5.4 Integrations (all currently OFF)

- [ ] **[FEATURE]** Live email (`EMAIL_ENABLED=true`): approve sender domain, SPF/DKIM/DMARC, bounce handling, and live send test.
- [ ] **[FEATURE]** Object storage: approve S3-compatible provider/bucket, lifecycle/encryption policy, signed upload/download verification, and whether antivirus scanning is required.
- [ ] **[FEATURE]** Salary-effective notifications: approve scheduler, `SALARY_NOTIFICATIONS_FROM` future date (never move backwards), scheduling infrastructure (every 15 min HTTPS/private, no redirects), and monitoring.
- [ ] **[FEATURE]** Company Mail (`ENABLE_COMPANY_MAIL=true`): employees currently use Zoho Mail; approve Zoho OAuth client, redirect URI, allowed domains map, encryption key custody, background sync settings, and live OAuth/send/sync test (`docs/COMPANY-MAIL-PRODUCTION-CONFIG.md`). Keep `ENABLE_COMPANY_MAIL=false` until approved.
- [ ] **[FEATURE]** Approve whether live integration smoke tests (Resend/Zoho/S3/scheduler) may be performed before activation. None were performed in DEP-01A.

## 6. Security, HR & Core Policy Decisions

- [ ] **[BLOCKER / DEP-01C]** Network access restriction policy: Employees, HR, and Company Admin require office-network-only access (blocked on Dedicated Static Public IPv4 confirmation for Airtel PPPoE / CGNAT; do NOT store or hardcode the currently observed public IP, and keep implementation deferred to `DEP-01C`).
- [ ] **[BLOCKER / DEP-01C]** Remote Owner access & MFA: Super Admin remote access is approved, subject to security hardening; Remote Owner MFA (`SUPER_ADMIN` MFA) requires implementation/approval before release (`DEP-01C`).
- [ ] **[FEATURE / POLICY]** Password policy minimum is currently 8 characters; confirm this meets owner policy.
- [ ] **[POLICY]** `POST /api/users/reset-password` behavior for inactive users / `mustChangePassword` state (pending owner decision in `docs/RELEASE-READINESS-CHECKLIST.md:93`).
- [ ] **[POLICY]** Settlement blocking rules: should F&F settlement block on active `AssetAssignment` or pending `LeaveRequest`?
- [ ] **[POLICY]** `E06` document verification workflow (on hold) and `E05` removal confirmation.
- [ ] **[POLICY]** `AuditLog` `companyId`/`outcome` additive migration decision and audit retention/archival requirements.
- [ ] **[POLICY]** Legacy demo person-name remapping in `src/lib/auth.ts:14-28,97-99` — confirm whether it must be reviewed/removed before production data migration.
- [ ] **[FOLLOW-UP]** Active session list/revocation UX (`SA-01` E24) and per-user notification preferences are not yet implemented (queued for `OPT-03`).

## 7. Hygiene & Documentation Follow-Ups (Non-Blocking Unless Noted)

- [ ] **[FOLLOW-UP]** Add missing variables to `.env.example`: `SALARY_JOB_SECRET`, `SALARY_NOTIFICATIONS_FROM`, `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_INITIAL_PASSWORD` (`.env.example` already includes `S3_BUCKET`).
- [ ] **[FOLLOW-UP]** Fix `package.json` `start` script: it invokes `bun`, which is not installed/declared (Docker uses `node server.js`). Align with Node 24.
- [x] **[RESOLVED in OPT-03B.3D]** Docs drift reconciled: `AGENTS.md` updated to Node 24+, `docs/PROJECT-STATE.md` counts updated to live verified filesystem counts, `docs/HRMS-OPTIMIZATION-ROADMAP.md` & `docs/DEVELOPER-HANDOVER.md` updated to durable PostgreSQL-backed `LoginRateLimit` limiter and `AuditLog.user` `onDelete: SetNull`. *(Remaining: align `DEPLOY.md` `NEXTAUTH_SECRET` wording with `.env.example` / `startup-env.ts`.)*
- [ ] **[FOLLOW-UP]** Replace/remove static credential-looking CI values in `.github/workflows/ci.yml` and `playwright.yml` with GitHub encrypted secrets/variables.
- [ ] **[FOLLOW-UP]** Review dev/test fallback passwords in `scripts/validate-workflow.mjs`, `scripts/check-role-logins.ts`, `scripts/audit-demo-users.sql` before any public repo exposure.
- [ ] **[FOLLOW-UP]** Confirm `.env.test`, `.env.demo`, `.demo/`, `local-backup/` are never included in release artifacts (already gitignored/`.dockerignore`d).
- [ ] **[FOLLOW-UP]** Clean up legacy JSON parsing in remaining ~164 routes only incrementally (tracked under `API-01`/`API-04`/`ARCH-06`; not release blockers).
- [x] **[RESOLVED — MITIGATED in OPT-03]** Move `"prisma": "^6.11.1"` from `dependencies` to `devDependencies` in `package.json` (`package-lock.json` `devOptional: true`; `npm audit --omit=dev --omit=optional` = `0` vulnerabilities; Docker `builder`/`migrate`/`runner` compatibility preserved). The 3 build/CLI-only high advisories (`GHSA-7589-6fvf-x4pw`, `effect@3.21.0 -> @prisma/config@6.19.3 -> prisma@6.19.3`) remain tracked in full `npm audit` pending a Prisma 6.x patch or separately approved major upgrade.
- [ ] **[FOLLOW-UP]** Consider Postgres base image digest pinning (`node:24-slim`, `postgres:16-alpine`) and documenting migration runner path in the release image (runner image has no Prisma CLI; Compose runs `migrate` separately).

## 8. Deferred Optimization Backlog (Explicitly Lower Priority Than Deployment)

Per current direction, keep these deferred until DEP-01B/DEP-02 readiness work is complete and Owner re-prioritizes:
- `API-04` bounded pagination (OPT-02), `ARCH-06` validation modularization (P3), UI consistency/motion/responsive sweeps (OPT-05–OPT-07), broader performance indexing, and E2E expansion (OPT-08).
