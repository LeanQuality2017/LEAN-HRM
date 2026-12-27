# UniHR — Deployment & Rollback Runbook

**Created:** 2026-12-26 (DEP-01A, read-only audit)
**Status:** Draft operational runbook. **No deployment, migration, backup restore, or secret rotation is authorized by this document.** Execute only after explicit Owner approval.

Related docs:
- `docs/PRODUCTION-ENV-CHECKLIST.md` — environment variables and gates
- `docs/PRODUCTION-MIGRATION-PLAN.md` — migration inventory, preflight SQL, migration rollout
- `docs/DEPLOYMENT-READINESS.md` — audit verdict, blockers, safe-release strategy
- `docs/OWNER-INPUT-REQUIRED.md` — decisions/approvals still needed
- `DEPLOY.md` — existing short deploy guide
- `docs/RELEASE-READINESS-CHECKLIST.md` — smoke checks and older baseline

---

## 1. Release Preconditions (All Must Be True)

- [ ] Exact release state is committed on an Owner-approved branch/PR (DEP-01A left all work uncommitted).
- [ ] `npx prisma validate`, `npx tsc --noEmit`, `npx eslint .`, `npx next build`, full Vitest, full Playwright (`--workers=1`), and `npm run preflight:strict` (`scripts/preflight.mjs`) are green on the release candidate.
- [ ] Production env checklist completed; secret store populated; unapproved feature gates OFF.
- [ ] `NEXTAUTH_URL` is the canonical `https://` origin; `NEXTAUTH_SECRET` is a production-only high-entropy secret (different from test/CI/demo).
- [ ] Reverse proxy terminates TLS and overwrites `X-Forwarded-For`.
- [ ] Target database identity verified (`current_database()`, host/port); never reuse test/demo URLs.
- [ ] Read-only `prisma migrate status` and preflight SQL captured; no drift, no failed migrations.
- [ ] Pre-deploy `pg_dump -Fc` backup completed, checksummed, and restore-tested into an isolated scratch DB.
- [ ] Maintenance window and rollback owner/decision-maker available.

---

## 2. Pre-Deploy Capture

Record in the release ticket (never record secrets):

1. Git commit SHA and Docker image ID/digest (`docker image inspect --format '{{.Id}}'`).
2. `prisma migrate status` output (pending count, last applied).
3. Pre-migration snapshot SQL outputs from `docs/PRODUCTION-MIGRATION-PLAN.md` §3.
4. Backup file path, size, SHA-256 sidecar, and scratch restore verification result.
5. Env variable **names** deployed (diff against previous release; never values).
6. Feature-gate states: `ENABLE_PAYROLL`, `ENABLE_INSTITUTE`, `ENABLE_DEMO_MODULES`, `ENABLE_COMPANY_MAIL`, `EMAIL_ENABLED`, `LEAVE_ACCRUAL_LEDGER_START`, scheduler presence.

---

## 3. Deployment Procedure (Owner-Approved Window)

1. Pause writes to the target database (stop app container or drain traffic at the proxy).
2. Take a **final** verified backup immediately before migrating.
3. Run migrations:
   ```bash
   # Chosen release environment only; requires target DATABASE_URL from the secret store
   npx prisma migrate deploy
   ```
   (Compose path: `docker compose run --rm migrate` or `docker compose up -d db migrate`, `docker-compose.yml:33-45`.) Require exit code 0. Do not use `db push`, `migrate reset`, or `--accept-data-loss`.
4. Verify `npx prisma migrate status` reports no pending/failed migrations, then run post-migration checks from `docs/PRODUCTION-MIGRATION-PLAN.md` §4.7.
5. Start/deploy the approved application image (`docker compose up -d app` or the equivalent approved orchestrator command).
6. Confirm container health (`docker compose ps`), non-root user (`docker compose exec app whoami` ≠ `root`), no env files in image (`/app/.env*` absent), and `GET /api/health` → `200` with `no-store`.
7. Resume traffic and complete §4 smoke checks.

---

## 4. Post-Deploy Smoke Checks

Run after every production deployment (`docs/RELEASE-READINESS-CHECKLIST.md:79-86`):

1. `GET /api/health` returns `200` with `Cache-Control: no-store`.
2. `public/sw.js` does not cache `/api/*` responses.
3. Anonymous calls to protected APIs return `401`.
4. Deactivated user / stale-token session fails closed (session invalidated, `401`).
5. Role isolation spot-checks for `SUPER_ADMIN`, `COMPANY_ADMIN`, `HR`, `EMPLOYEE` on `/employees`, `/audit`, `/documents`, `/leaves/approvals`, `/work-reports`, `/api/fees`, `/api/placements` (adjust to enabled modules).
6. Sensitive downloads (`fees/export/xlsx`, `fees/[id]/receipt`, `students/export`, `students/[id]/enrollments/[enrollmentId]/certificate`, `export/[type]`, `payroll/settlement/[id]/statement`, `employees/[id]/photo`) return `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.
7. Verify server logs are redacted (no secrets/tokens/passwords), and that residual raw `console.error`/`console.warn` sites do not expose PII.
8. Verify disabled integrations remain inert:
   - `POST /api/internal/jobs/salary-effective-notifications` → `503` when unconfigured.
   - `EMAIL_ENABLED=false` → mailer no-ops.
   - `ENABLE_COMPANY_MAIL=false` → no background sync started.
   - Payroll/Institute gates OFF unless explicitly approved.
9. Browser check: login → `/profile` → core module page → payslip print/profile if module enabled; zero CSP console errors.

---

## 5. Rollback Decision Matrix

| Failure scenario | Preferred action | Notes |
| --- | --- | --- |
| App image fails before any migration | Redeploy previous image; keep DB unchanged | No data rollback needed. Investigate logs. |
| App deploy fails after **additive** migration | Roll forward with a fixed image if quick; otherwise redeploy previous image | Previous image usually still compatible with additive schema. Never restore DB unless data was mutated. |
| Migration command exits non-zero before/inside a migration (`P3018` / `P3009`) | **Stop.** Keep app stopped. Diagnose from `_prisma_migrations` (`finished_at IS NULL`) and DB logs; recover via verified pre-migration backup restore | Verified in DEP-02 (`P3018` blocked retry with `P3009`; backup restore recovered cleanly to `36` migrations, `0` failed). Do not blindly `migrate resolve`, and never run `migrate reset` or `db push`. |
| Data corruption or destructive migration regression | Stop app → restore verified pre-migration backup → deploy matching previous app version | Requires explicit Owner approval. See §6. |
| Post-deploy business defect in a gated module | Disable gate via env (`ENABLE_PAYROLL=false`, etc.) and restart app | Fastest kill switch; data stays intact. |
| Email / Company Mail / scheduler misbehaving | Set `EMAIL_ENABLED=false`, `ENABLE_COMPANY_MAIL=false` (or remove `SALARY_JOB_SECRET`) and restart; disable external schedule | No DB changes needed. Zoho tokens remain encrypted in DB. |
| Security incident (leaked secret/session) | Rotate affected secret in secret store; restart app; for session invalidation bump `User.tokenVersion` (e.g. disable/re-enable or password reset via supported app flows); revoke external OAuth credentials | Do not reuse CI/test values. For `COMPANY_MAIL_ENCRYPTION_KEY` rotation requires re-encryption/reconnect plan (see `docs/COMPANY-MAIL-PRODUCTION-CONFIG.md` §2.3). |
| Corrupted release image/config | Roll back to previous approved image + previous env config | Keep previous image ID recorded in §2. |

---

## 6. Backup & Restore Procedure

### 6.1 Backup

`scripts/backup.ps1` (inspected, not executed during DEP-01A):
- Runs `pg_dump -Fc` inside the database container over the local socket (no password on CLI).
- Validates the `PGDMP` archive header/size, writes a `.sha256` sidecar, and prunes archives older than `-KeepDays` (default 30).
- Defaults target database `unihr` in container `unihr-db` and output `X:\backups`. Override `-OutDir` to the approved production backup location.

```powershell
# Example invocation on the approved host; confirm container/database names first
pwsh ./scripts/backup.ps1 -OutDir <approved-backup-dir> -DbContainer <db-container> -DbName <db-name>
```

### 6.2 Restore Verification (Scratch Only)

`scripts/restore-test.ps1` restores the archive into a scratch database (default `unihr_restore_test`), refuses `unihr`/maintenance targets, compares restored table count with the archive's table count, and only drops the scratch DB when `-DropAfter` is passed (kept on failure for diagnosis).

```powershell
pwsh ./scripts/restore-test.ps1 -DumpFile <backup-file> -DbContainer <db-container> -ScratchDb unihr_restore_test -DropAfter
```

### 6.3 Full Production Restore (Emergency Only, Owner Approval Required)

1. Stop application traffic/containers to prevent writes.
2. Confirm the backup file checksum and that a scratch restore has succeeded.
3. Restore into the target database using an approved `pg_restore` procedure (on Compose hosts, restore inside the DB container; do not expose credentials on command lines).
4. Verify table counts, `_prisma_migrations` state, and critical row counts against the release ticket snapshots.
5. Deploy the application version that matches the restored schema, then run §4 smoke checks.
6. Record timeline and verification results in the incident ticket.

### 6.4 Never Do

- Never run `prisma migrate reset`, `prisma db push`, or `--accept-data-loss` on dev/prod.
- Never run `prisma/seed.ts` or `scripts/seed-demo.ts` against production.
- Never delete the `pgdata` volume as a "reset" strategy.
- Never restore over the live database without stopping the app and confirming the backup.
- Never attach dumps, `local-backup/demo-credentials.md`, or `.env*` files to tickets/chat.

---

## 7. Verification Status (DEP-02, 2026-12-27)

- `scripts/backup.ps1` and `scripts/restore-test.ps1` were **executed and verified PASS** in DEP-02 against isolated PostgreSQL `16.15` containers (`400,326` bytes, SHA-256 verified, `99/99` tables restored, `0` metric diff, `-ScratchDb unihr` refused with `exit 1`). See [`DATABASE-BACKUP-AND-RECOVERY.md`](DATABASE-BACKUP-AND-RECOVERY.md) and [`DEP-02-MIGRATION-REHEARSAL.md`](DEP-02-MIGRATION-REHEARSAL.md).
- Production off-host encrypted backup storage and alerting remain pending Owner configuration. No production deployment has been performed.
