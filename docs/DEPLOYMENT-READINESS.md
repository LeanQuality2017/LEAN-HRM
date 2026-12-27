# UniHR — Production Deployment Readiness Assessment (DEP-01A)

**Created:** 2026-12-26 (DEP-01A + OPT-01F; updated DEP-01B)  
**Worktree / Branch:** `C:\Users\nithi\unihr-worktrees\release-hrms-core-readiness` (`release/hrms-core-readiness` branched from `origin/main @ 56ad2a0`, reconciled with uncommitted `DEMO-02`, `TUT-08/TUT-08.1`, `SK-01`, `OPT-01A..F`, `DEP-01A`, and `DEP-01B` Phase 1–4 fixes)  
**Release Verdict:** **BLOCKED — PENDING OWNER INFRASTRUCTURE & SIGN-OFFS** (DEP-01C.4 release candidate verification **PASS** on `unihr_test:5433` — `259/259` Vitest `1,602/1,602`, `167/167` Playwright, `108/108` build, Docker smoke PASS; **DEP-02** migration, backup, restore, DR, and production-like smoke rehearsal **PASS** — fresh `0→56`, upgrade `36→56` `0.00` delta, `scripts/backup.ps1` + `restore-test.ps1` + `P3018`/`P3009` recovery, Phase 6 smoke `29/29`, Phase 7 `GHSA-7589-6fvf-x4pw` confirmed absent from standalone runtime. Remaining blockers: PR merge, Airtel Static IPv4/VPN, hosting provisioning, production secrets, off-host encrypted backup destination, and CA/business sign-offs.)

> Companion documents:
> - [`docs/DEP-02-MIGRATION-REHEARSAL.md`](DEP-02-MIGRATION-REHEARSAL.md) — full DEP-02 rehearsal evidence & timings
> - [`docs/PRODUCTION-FIRST-INSTALL.md`](PRODUCTION-FIRST-INSTALL.md) — empty production database install runbook
> - [`docs/DATABASE-BACKUP-AND-RECOVERY.md`](DATABASE-BACKUP-AND-RECOVERY.md) — backup, restore, RPO/RTO & DR guide
> - [`docs/PRODUCTION-ENV-CHECKLIST.md`](PRODUCTION-ENV-CHECKLIST.md) — complete environment variable inventory
> - [`docs/PRODUCTION-MIGRATION-PLAN.md`](PRODUCTION-MIGRATION-PLAN.md) — 56-migration inventory, preflight SQL, upgrade & rollback plan
> - [`docs/DEPLOYMENT-ROLLBACK-RUNBOOK.md`](DEPLOYMENT-ROLLBACK-RUNBOOK.md) — release preconditions, smoke checks, rollback matrix, backup/restore
> - [`docs/OWNER-INPUT-REQUIRED.md`](OWNER-INPUT-REQUIRED.md) — consolidated owner manual actions & decisions

---

## 1. Infrastructure & Runtime Readiness

- **Node.js & Container:** `Dockerfile` uses a 3-stage `node:24-slim` build (`.nvmrc` = `24`, `package.json` `engines.node >= 24.0.0`), non-root user `nextjs:nodejs` (`1001`), `output: "standalone"` (`next.config.ts`), strips `/app/.env*`, and runs `CMD ["node", "server.js"]`. Note: `package.json` `"start"` invokes `bun` (not installed/declared in Docker) — follow-up cleanup tracked in `docs/OWNER-INPUT-REQUIRED.md` §7.
- **Database & Migrations:** `docker-compose.yml` provisions `postgres:16-alpine` bound to `127.0.0.1:5432`, runs one-shot `migrate` (`npx prisma migrate deploy`), and starts `app` (`restart: always`) after `db` healthy + `migrate` completed.
- **Reverse Proxy & TLS:** `deploy/Caddyfile` proxies TLS to `127.0.0.1:3000`; `next.config.ts` sets `Strict-Transport-Security: max-age=31536000; includeSubDomains` and security headers; `src/proxy.ts` sets nonce-based CSP. **Critical requirement:** reverse proxy **must overwrite** `X-Forwarded-For` because `src/lib/rate-limit.ts` trusts the first forwarded IP hop.
- **Health Check:** `GET /api/health` (`src/app/api/health/route.ts`) runs `SELECT 1` with a `2000ms` timeout and returns `200`/`503` with `Cache-Control: no-store`.
- **DEP-01C / DEP-01C.4 Status (2026-12-27, merged into `main` as PR #60 @ `aa42481`):**
  - Hosting compatibility audit completed ([`docs/DEP-01C-HOSTING-COMPATIBILITY.md`](DEP-01C-HOSTING-COMPATIBILITY.md)): GoDaddy Web Hosting Deluxe is **NOT RECOMMENDED** (1 GB RAM LVE limit across account, no native PostgreSQL, unverified Node 24). Recommended path is an affordable Linux VPS with Docker Compose + PostgreSQL 16 + Caddy 2.
  - Office Network Access Control implemented & verified ([`docs/OFFICE-NETWORK-ACCESS.md`](OFFICE-NETWORK-ACCESS.md)): `SUPER_ADMIN` remote with MFA only (`mfaVerified === true` + live DB check — office-authenticated Owner sessions without MFA cannot gain remote access); `COMPANY_ADMIN`/`HR`/`EMPLOYEE` office-only; fail-closed production enforcement; zero hardcoded CGNAT/public IPs.
  - Super Admin TOTP MFA + local QR integration implemented & verified ([`docs/SUPER-ADMIN-MFA.md`](SUPER-ADMIN-MFA.md)): RFC 6238 TOTP (`node:crypto`), owner-approved `qrcode@^1.5.4` (MIT) local PNG data-URL QR generation, 15-min `pendingExpiresAt` invalidation, AES-256-GCM secret storage, single-use HMAC-SHA256 recovery codes, atomic replay/redemption guards, session rotation, sanitized audit logs. Additive migration `20261226180000_dep01c_super_admin_mfa` applied to `unihr_test:5433` (`56` migrations up to date).
  - **Hardening (DEP-01C.4):** `npm audit fix` eliminated `9/12` advisories (`1 critical` + `8 moderate`; remaining `3 high` are CLI/build-only `effect@3.21.0 -> @prisma/config@6.19.3 -> prisma@6.19.3`, verified absent from `.next/standalone` and runner image). `docker-compose.yml` binds `127.0.0.1:${APP_PORT:-3000}:3000`, forces `APP_ENV=production`, and fails closed without `OFFICE_ALLOWED_CIDRS`/`TRUSTED_PROXY_MODE`/`MFA_ENCRYPTION_KEY`. `deploy/Caddyfile` overwrites both `X-Real-IP` and `X-Forwarded-For` with `{remote_host}`. `network-access.ts` rejects accidental `APP_ENV=local-demo` outside loopback HTTP. `rate-limit.ts` aligns `getClientIp()` with `TRUSTED_PROXY_MODE`. `mfa-settings-card.tsx` avoids post-`tokenVersion++` `401` and guides users to save recovery codes before signing in again.
  - **Verification (`unihr_test:5433`, `EMAIL_ENABLED=false`):** `npm ci`, `prisma generate`/`validate`/`migrate status` (`56` up to date), `tsc --noEmit`, `eslint .` (`@typescript-eslint@8.77.0`), `git diff --check` **PASS**; full uninterrupted Vitest (**259/259 files, 1,602/1,602 tests PASS**, `338.43s`); full uninterrupted Playwright (**167/167 PASS**, `41.3m`, **0 failures**); isolated `npm run build` (`108/108` routes); Compose valid (`exit 0`) & fail-closed (`exit 1`); Caddy validate (`exit 0`); Docker smoke **PASS (`exit 0`)** (`uid=1001(nextjs)`, `/app/.env*` absent, `effect`/`@prisma/config`/`prisma` absent, `GET /login` `200`, `GET /api/health` no-DB `503` + `unihr_test:5433` `200`, `GET /api/auth/mfa` `401`); post-run DB `3` companies (`LKE,LQS,YBW`).
  - **Remaining release prerequisites:** Dedicated Static Public IPv4 (or VPN gateway) confirmation from Airtel; hosting selection & provisioning; production secrets (`MFA_ENCRYPTION_KEY`, `OFFICE_ALLOWED_CIDRS`, `TRUSTED_PROXY_MODE`, `NEXTAUTH_SECRET`, `POSTGRES_PASSWORD`); populated-DB migration rehearsal; pending business/CA decisions (`K1–K10`, `T2.1–T2.5`); upstream Prisma 7+ track for CLI-only `effect` advisory.

---

## 2. Authentication, Security & Isolation Posture

- **Super Admin Owner Bootstrap & Protection:** `src/lib/bootstrap-superadmin.ts` provides idempotent CLI-only first-owner creation (`SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_INITIAL_PASSWORD` 12–256 chars, `mustChangePassword: true`, `FOR UPDATE` single-active guard). Last-active `SUPER_ADMIN` protection (`FOR UPDATE`) is enforced in `users/[id]/status`, `employees/[id]/lifecycle/disable-login`, and `employment-service.ts`.
- **Sessions & Rate Limiting:** JWT 7-day sessions (`useSecureCookies` when `NEXTAUTH_URL` is `https://`; `src/lib/auth.ts:41` refuses non-HTTPS in production), live DB revalidation in `session()` (`isActive`, `tokenVersion`, `mustChangePassword`), and durable PostgreSQL login rate limiting (`src/lib/rate-limit.ts`, 5 attempts / 15 min per `email:ip`).
- **Gaps / Owner Decisions:**
  - **Network Access Policy (`DEP-01C`):** Employees, HR, and Company Admin require office-network-only access (pending Dedicated Static Public IPv4 confirmation; do NOT store or hardcode the currently observed CGNAT public IP, and do NOT implement network restrictions during `DEP-01B`).
  - **Remote Owner Access & MFA (`DEP-01C`):** Super Admin remote access is approved, subject to security hardening; Remote Owner MFA (`SUPER_ADMIN` MFA) requires implementation/approval before release.
  - `src/lib/auth.ts:14-28,97-99` retains `LEGACY_PERSON_NAMES` demo remapping (review/remove before production data cutover).
  - Demo/test routes & seeds are fail-closed in production (`prisma/seed.ts` triple-guarded; `/api/documents/mock-upload` returns `404` when `NODE_ENV=production` or S3 configured; `ENABLE_DEMO_MODULES` must remain unset).

---

## 3. Database Migration & External Integration Readiness

- **Migrations:** `56` migrations in `prisma/migrations/` (latest: `20261226180000_dep01c_super_admin_mfa`). From the documented `36`-migration baseline, **`20` migrations are pending**. Both fresh install (`0 → 56`) and populated upgrade (`36 → 56`, `0.00` financial/day delta, `0` drift, `0` orphans) **PASSED in DEP-02** on isolated PostgreSQL `16.15` containers. `SHADOW_DATABASE_URL` is verified **not required** for `validate`/`migrate deploy`. Highest-risk migration: `20261222120000_l01_leave_request_deductible_days` (DEP-02 proved `1.333 → 1.33` silent rounding if preflight is skipped). See [`docs/PRODUCTION-MIGRATION-PLAN.md`](PRODUCTION-MIGRATION-PLAN.md) and [`docs/DEP-02-MIGRATION-REHEARSAL.md`](DEP-02-MIGRATION-REHEARSAL.md).
- **Backup & Recovery:** `scripts/backup.ps1` and `scripts/restore-test.ps1` verified end-to-end in DEP-02 (`99/99` tables restored, `0` diff, production DB name refused). Encrypted off-host backup destination & alerting remain pending Owner setup ([`docs/DATABASE-BACKUP-AND-RECOVERY.md`](DATABASE-BACKUP-AND-RECOVERY.md)).
- **Prisma CLI Advisories (Phase 7):** `3 high` (`GHSA-7589-6fvf-x4pw`: `effect <= 3.22.0` → `@prisma/config` → `prisma`), confirmed **absent** from `.next/standalone/node_modules` and runner image. Non-blocking cleanup noted: move `"prisma"` from `dependencies` to `devDependencies` in `package.json`.
- **External Integrations (All OFF by Default):**
  - Zoho Company Mail (`ENABLE_COMPANY_MAIL=false`; employees currently use Zoho Mail), Resend (`EMAIL_ENABLED=false`), S3 document storage (`503` without credentials in production), and salary-effective notifications cron (`503` unless `SALARY_JOB_SECRET` ≥32 chars + `SALARY_NOTIFICATIONS_FROM`) remain inert until owner-configured and tested.

---

## 4. Minimum Safe Production Release Strategy

Deploy **Core HRMS only** first:
- Keep `ENABLE_PAYROLL=false`, `ENABLE_INSTITUTE=false`, `ENABLE_COMPANY_MAIL=false`, `EMAIL_ENABLED=false`, `ENABLE_DEMO_MODULES` unset, and `LEAVE_ACCRUAL_LEDGER_START` unset.
- **Safe to enable after prerequisites:** Core Auth & Owner Dashboard, Employee Directory/Profile/Employment Management, Attendance & Regularisation, Leave Requests/Approvals (without ledger cutover), Work Reports, Performance/KPIs, Announcements, and Audit Logs.
- **Must remain disabled pending owner/CA sign-off:** Payroll (`K1–K10`), Institute (`ENABLE_INSTITUTE` + `T2.1–T2.5`), Company Mail (`ENABLE_COMPANY_MAIL`), Live Email (`EMAIL_ENABLED`), and Leave Accrual Ledger (`LEAVE_ACCRUAL_LEDGER_START`).

---

## 5. PR / CI Backlog Item (Investigated & Reconciled in `DEP-01B`)

- **Git Status:** `origin/main` is at `56ad2a0` (`Feat/super admin owner pr (#58)`), which already merged SA-02..SA-08.2 (`HEAD^{tree}` === `origin/main^{tree}` for `feat/demo02-tut08 @ 25c7316`). `DEP-01B` reconciled the genuinely new uncommitted work (`DEMO-02`, `TUT-08/TUT-08.1`, `SK-01`, `OPT-01A..F`, `DEP-01A`, and `DEP-01B` fixes) into clean worktree `C:\Users\nithi\unihr-worktrees\release-hrms-core-readiness` on `release/hrms-core-readiness`.
- **Previous GitHub CI Failure (Root-Caused & Fixed in `DEP-01B`):**
  - Earlier GitHub Actions failure (`Playwright Tests` run `51910983150`, job `160495983735` on `main @ 56ad2a0`: `1170/1170` unit tests, `371/372` integration tests, `2 errors and 2 warnings`) was root-caused via GitHub Actions API annotations: `tests/integration/api-contract.test.ts:562` failed on `/api/employees/directory` and `/api/employees/managers` because `.github/workflows/playwright.yml` runs `npm run preflight` after `prisma migrate deploy` on an **unseeded** CI database before `prisma/seed.ts`, and `api-contract.test.ts` only seeded `contract_probe_emp` linked to `SUPER_ADMIN` (filtered out by `EXCLUDE_OWNER_EMPLOYEE_WHERE`).
  - **Fix applied (`DEP-01B` Phase 4):** Updated `tests/integration/api-contract.test.ts` to seed an active non-owner `EMPLOYEE` (`${PREFIX}staff_user` / `${PREFIX}staff_emp`) in `beforeAll` and clean it up in `afterAll`, without weakening any contract assertions.
