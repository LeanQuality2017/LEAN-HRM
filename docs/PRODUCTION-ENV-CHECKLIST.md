# UniHR — Production Environment Checklist

**Created:** 2026-12-26 (DEP-01A)
**Status:** Audit output — **no deployment, secret creation, or feature activation is authorized by this document.**
**Scope:** Complete inventory and classification of runtime environment variables found in source, templates, Compose, and workflows. Values are never recorded here. `X:\LEAN-HRM`, `unihr_demo:5434`, and `unihr:5432` were not modified during this audit.

> **Security rule:** Production secrets live only in the deployment secret store / runtime environment (or an owner-managed, non-committed env file). Never commit real values, never paste them into tickets/chat, and never reuse the CI/test values found in `.github/workflows/*` or `.env.test.example`.

---

## 1. Required Base Variables

| Variable | Required in production | Source of truth | Notes / failure mode |
| --- | --- | --- | --- |
| `DATABASE_URL` | **Yes** | `prisma/schema.prisma:9-13` | PostgreSQL 16 connection string. In Compose, `docker-compose.yml:67` injects the container-internal URL from `POSTGRES_PASSWORD`; do not rely on a host URL. Size `connection_limit` for the target instance (`DEPLOY.md:13`). |
| `POSTGRES_PASSWORD` | **Yes (Compose path only)** | `docker-compose.yml:1-6,20,44` | No default; Compose refuses to start without it. Must be URL-safe (`A-Z a-z 0-9 _ - .`) because it is interpolated into `DATABASE_URL`. Changing it later does **not** rotate the password inside an existing `pgdata` volume. |
| `NEXTAUTH_URL` | **Yes** | `src/lib/auth.ts:41-43`, `docker-compose.yml:72` | Must be the canonical `https://` origin in production; otherwise every sign-in is refused. |
| `NEXTAUTH_SECRET` | **Yes** | `src/lib/security/startup-env.ts`, `src/instrumentation.ts`, `docker-compose.yml:73`, `.env.example` | Enforced at production Node.js startup (`OPT03-F08`): non-empty, no whitespace, rejects placeholder/test/demo/CI values, `>=64` hex chars if hex-only else `>=32` chars (`openssl rand -hex 32` recommended; `openssl rand -base64 32` also passes), `>=8` distinct characters. `DEPLOY.md:15` should be aligned with this rule. |
| `NODE_ENV` | **Set by runtime only** | `.env.example:6`, `Dockerfile:19,27` | Never place in `.env`. Production forces it in the image. |
| `PORT`, `HOSTNAME` | Set by image | `Dockerfile:29-30` | `3000` / `0.0.0.0`. |

---

## 2. Auth & Internal Endpoint Variables

| Variable | Required when | Default | Behaviour if missing |
| --- | --- | --- | --- |
| `BIOMETRIC_API_KEY` | Biometric sync enabled | empty (Compose `:-`) | `POST /api/attendance/sync` machine auth fails closed; code compares via timing-safe check (`src/app/api/attendance/sync/route.ts:13-31,44-55`). `.env.example` marks it required in production. |
| `SALARY_JOB_SECRET` | Salary notification scheduler enabled | unset | Optional integration: when unset, `POST /api/internal/jobs/salary-effective-notifications` returns `503 Job disabled` (`docs/salary-notifications.md`). If set in production, startup validation enforces `>=64` hex chars if hex-only else `>=32` chars, no whitespace, no placeholders, `>=8` distinct chars, and distinctness from `NEXTAUTH_SECRET` and `MFA_ENCRYPTION_KEY`. Listed in `.env.example`. |
| `SALARY_NOTIFICATIONS_FROM` | Salary notification scheduler enabled | unset | Same endpoint returns `503` unless set to a valid calendar `YYYY-MM-DD`. Startup validation rejects malformed dates when set while allowing `SALARY_JOB_SECRET` to be removed to stop delivery. Set once to an approved future company-local date; never move backwards. Listed in `.env.example`. |
| `SUPER_ADMIN_EMAIL` | First-owner bootstrap CLI only | unset | `src/lib/bootstrap-superadmin.ts` requires a valid email; never needed by the running app. If set in production runtime env, startup validates email format. Listed (commented) in `.env.example`. |
| `SUPER_ADMIN_INITIAL_PASSWORD` | First-owner bootstrap CLI only | unset | `validateBootstrapEnv()` requires 12–256 chars, at least one letter and one digit, and rejects blank/placeholder values; forces `mustChangePassword`. **Running production server startup rejects this variable if left set.** Listed (commented) in `.env.example`. |

---

## 2.1 Network Access Control & Super Admin MFA (DEP-01C)

| Variable | Required in production | Default / Failure Mode | Notes |
| --- | --- | --- | --- |
| `OFFICE_ALLOWED_CIDRS` | **Yes** | **Fail closed** at startup & per request if missing, invalid, or contains wildcard `/0` | Comma-separated authorized office IPv4/IPv6 addresses or CIDR ranges (e.g. `<OFFICE_STATIC_IPV4>/32`). Never hardcode an observed CGNAT/public IP. Wildcard `0.0.0.0/0` and `::/0` are rejected at production startup. Required by `docker-compose.yml` and `src/lib/security/startup-env.ts`. |
| `TRUSTED_PROXY_MODE` | **Yes** | **Fail closed** at startup if missing or invalid | Must be explicitly configured in production: `X_REAL_IP`, `X_FORWARDED_FOR_FIRST`, `X_FORWARDED_FOR_LAST`, `CF_CONNECTING_IP`, or `DIRECT`. Pair `X_REAL_IP` with `deploy/Caddyfile` (`header_up X-Real-IP {remote_host}` + `header_up X-Forwarded-For {remote_host}`). Also governs `src/lib/rate-limit.ts` `getClientIp()`. Required by `docker-compose.yml` and `src/lib/security/startup-env.ts`. |
| `APP_ENV` | Set by Compose (`production`) | Non-loopback/HTTPS `local-demo`, `development`, or `test` **fail closed** at startup; in Next.js 16.4.5 standalone, `register()` rejects `handlersPromise` so both `/api/health` and app routes return plain-text HTTP `500 Internal Server Error` (process stays alive; Docker `HEALTHCHECK` fails closed). | `docker-compose.yml` explicitly sets `APP_ENV=production` to prevent accidental `.env` override. `local-demo` bypass applies **only** with loopback HTTP `NEXTAUTH_URL` (`http://localhost` / `http://127.0.0.1`). `src/app/api/health/route.ts` also checks `isProductionStartupEnvInvalid()` (`503 { ok: false, config: 'invalid' }`) as defense-in-depth when the route runs, and returns `503 { ok: false, db: 'down' | 'timeout' }` when env is valid but DB is unreachable. |
| `NETWORK_ACCESS_POLICY` | Dev/test only | Production startup **rejects `DISABLED`/unknown** (must be unset or `ENFORCE`) | Set `ENFORCE` in non-production environments to test office network restrictions locally. |
| `MFA_ENCRYPTION_KEY` | **Yes (for Super Admin MFA)** | **Fail closed** at startup & MFA ops if missing, malformed, low-entropy, or reused | 32-byte key (64 hex chars or canonical 44-char padded base64 decoding to 32 bytes; non-base64 junk rejected) with `>=4` distinct bytes, distinct from `NEXTAUTH_SECRET`. Used for AES-256-GCM TOTP secret encryption and HMAC-SHA256 recovery code hashing. Back up separately — losing it requires break-glass MFA reset. Required by `docker-compose.yml` and `src/lib/security/startup-env.ts`. |

---

## 3. Feature Gates (Default OFF in Production)

| Variable | Production default | Behaviour | Release rule |
| --- | --- | --- | --- |
| `ENABLE_PAYROLL` | OFF (`src/lib/feature-gates.ts`) | Payroll module disabled unless exactly `"true"` | Keep OFF until CA signs off `K1–K9` (`docs/PAYROLL-DECISIONS.md`) and payroll activation is explicitly approved. |
| `ENABLE_INSTITUTE` | OFF | Institute module disabled | Enable only with owner approval after institute policy decisions (`docs/RELEASE-READINESS-CHECKLIST.md:92`). |
| `ENABLE_DEMO_MODULES` | OFF in production | Dev convenience gate (`feature-gates`) | Never enable in production. |
| `ENABLE_COMPANY_MAIL` | `"false"` (`.env.example:80`) | Zoho Mail OAuth + background sync off | Keep false until `docs/COMPANY-MAIL-PRODUCTION-CONFIG.md` is fully satisfied and owner approves. |

> Test environment files (`.env.test`, `.env.test.example`, `playwright.config.ts`) deliberately enable gates for test coverage. The Docker image removes `/app/.env*` (`Dockerfile:38`) and `.dockerignore` excludes env files, but production deployments must still verify no test env file can be loaded by the process.

---

## 4. Email (Resend)

| Variable | Requirement | Notes |
| --- | --- | --- |
| `EMAIL_ENABLED` | Keep `"false"` until approved | `src/lib/mail.ts:29-56` no-ops when not `"true"`. |
| `RESEND_API_KEY` | Required when `EMAIL_ENABLED="true"` | Resend HTTP API; not exercised live during audit. |
| `EMAIL_FROM` | Required when `EMAIL_ENABLED="true"` | Verified sender domain required before enabling. |

---

## 5. Object Storage (S3-compatible)

| Variable | Requirement | Notes |
| --- | --- | --- |
| `S3_BUCKET` | Set explicitly in production | Present in `.env.example:50`; code default is `unihr-documents` (`src/lib/s3.ts:173,260`). |
| `S3_REGION` | Set (`ap-south-1` example) | R2 uses `auto`. |
| `S3_ENDPOINT` | S3-compatible endpoint if not AWS | Optional for AWS. |
| `S3_FORCE_PATH_STYLE` | `"true"`/`"false"` lowercase | Default true (R2/MinIO/Wasabi). |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Required for real object storage | In production, missing credentials + mock disabled returns `503 Object storage is not configured` (`src/lib/s3.ts:225-239`). |
| `DISABLE_MOCK_STORAGE` | Keep mock storage off in production | Mock storage is already disabled when `NODE_ENV=production` or when S3 creds exist (`src/lib/documents/mock-storage.ts:43-46`); never weaken this. |
| `MOCK_STORAGE_DIR`, `MOCK_STORAGE_SECRET` | Dev/test only | Not for production use. Ensure `MOCK_STORAGE_SECRET` is never relied on in production. |

---

## 6. Leave Accrual Ledger

| Variable | Requirement | Notes |
| --- | --- | --- |
| `LEAVE_ACCRUAL_LEDGER_START` | **Leave unset until HR/owner cutover approval** | `YYYY-MM` first full month after final legacy accrual snapshot. Follow `docs/LEAVE-ACCRUAL-CUTOVER-RUNBOOK.md`. |

---

## 7. Company Mail (only after explicit approval)

| Variable | Requirement |
| --- | --- |
| `ZOHO_REGION` | Approved Zoho region (`in` default) |
| `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET` | Production Zoho OAuth client from secret store |
| `ZOHO_REDIRECT_URI` | Exact `https://<approved-host>/api/company-mail/callback` |
| `COMPANY_MAIL_ENCRYPTION_KEY` | 32-byte key (64 hex or base64); losing it makes stored refresh tokens undecryptable |
| `COMPANY_MAIL_BACKGROUND_SYNC` | `"true"`/`"false"`; disable if only one scheduler may run |
| `COMPANY_MAIL_SYNC_INTERVAL_MS` | Default/min `300000` (5 min) |
| `COMPANY_MAIL_BACKGROUND_SYNC_BATCH_SIZE` | Default `10`, max `50` |
| `COMPANY_MAIL_ALLOWED_DOMAINS` | JSON map of company code → approved exact domains; fails closed when empty/malformed |
| `COMPANY_MAIL_ALLOWED_DOMAINS_<COMPANY_CODE>` | Optional per-company override/supplement supported in `src/lib/company-mail/domain-policy.ts:81,95` |

---

## 8. Operational & Dev-Only Variables

| Variable | Notes |
| --- | --- |
| `SHADOW_DATABASE_URL` | Declared in `prisma/schema.prisma:12` (used by `prisma migrate dev`). **VERIFIED in DEP-02:** **NOT required** for `prisma validate`, `prisma migrate deploy`, `prisma migrate status`, or `prisma migrate diff --from-schema-datasource`. Leave unset in production runtime & Compose `migrate`. |
| `DEBUG` | Keep `"false"`; `"true"` logs every Prisma query. |
| `TEST_DATABASE_URL` | Test-only; guarded fail-closed to `127.0.0.1:5433/unihr_test` user `unihr_tester` (`e2e/test-env.ts`, `scripts/tests/gate-test-db.mjs`). Never set in production. |
| `ALLOW_DEMO_SEED`, `SEED_ROLE_ACCOUNTS`, `APP_ENV`, `VERCEL_ENV`, `PLAYWRIGHT_E2E`, `DEMO_DIST_DIR` | Seed/test/local-demo tooling only (`DEMO_DIST_DIR` used in `next.config.ts:8` for `APP_ENV=local-demo`). Never enable in production. |
| `TEST_DB_ALLOWLIST` | Required by `scripts/tests/gate-test-db.mjs` test gate; test-only. |

---

## 9. CI-Only Static Values — Do Not Reuse

`.github/workflows/ci.yml:17-21,64-68` and `.github/workflows/playwright.yml:31-35` contain **static CI-only** database URLs/passwords, `NEXTAUTH_SECRET`, and `BIOMETRIC_API_KEY`. They are disposable fixtures for ephemeral GitHub runners. Any secret scanner may flag them; they must **never** be copied into any deployed environment. Follow-up recommendation: move them to GitHub encrypted secrets/variables or remove static credential-looking values.

---

## 10. Pre-Deployment Environment Verification Steps

1. Confirm the production `.env` / secret store contains every required variable from §1 and the enabled-feature sections only.
2. Confirm all unapproved gates are explicitly false/unset: `ENABLE_PAYROLL`, `ENABLE_INSTITUTE`, `ENABLE_DEMO_MODULES`, `ENABLE_COMPANY_MAIL`, `EMAIL_ENABLED`, `LEAVE_ACCRUAL_LEDGER_START`.
3. Confirm `NEXTAUTH_URL` is `https://...` and `NEXTAUTH_SECRET` has ≥256 bits of entropy and differs from every test/CI/demo value.
4. Confirm `POSTGRES_PASSWORD` is URL-safe and was set before first database initialization.
5. Confirm no `.env*` file was copied into the runtime image (`Dockerfile:38` removes them) and `.dockerignore` exclusions are intact.
6. Confirm the reverse proxy terminates TLS and **overwrites** `X-Real-IP`/`X-Forwarded-For` matching `TRUSTED_PROXY_MODE` (rate limiting uses `extractTrustedClientIp()` when `TRUSTED_PROXY_MODE` is set in `src/lib/rate-limit.ts`, falling back to the first `x-forwarded-for` hop only when unset).
7. Record an env-var name-only diff against `.env.example` (never values) for the release ticket.
8. **`.env.example` parity (`OPT-03B.1G` / `OPT03-F08`):** Placeholders for `APP_ENV`, `MFA_ENCRYPTION_KEY`, `OFFICE_ALLOWED_CIDRS`, `TRUSTED_PROXY_MODE`, `NETWORK_ACCESS_POLICY`, `SALARY_JOB_SECRET`, `SALARY_NOTIFICATIONS_FROM`, `SUPER_ADMIN_EMAIL`, and `SUPER_ADMIN_INITIAL_PASSWORD` are now synchronized in `.env.example`. Startup validation runs via `src/instrumentation.ts` -> `assertValidProductionStartupEnv()` (`src/lib/security/startup-env.ts`) on production Node.js server boot (skipped for `development`, `test`, `phase-production-build`, and loopback HTTP `local-demo`).
9. **Operator CLI note (DEP-02):** `scripts/bootstrap-superadmin.ts` requires Node.js 24+ with `tsx` (run from the approved release checkout or builder stage, not the minimal `runner` image). Remove `SUPER_ADMIN_INITIAL_PASSWORD` after bootstrapping — the production web server refuses to start while it is set.
10. **Prisma CLI dependency note (`OPT-03` / `DEP-REVIEW-01`):** `"prisma": "^6.11.1"` has been moved from `dependencies` to `devDependencies` (`package-lock.json` marks the CLI chain `devOptional: true`). `npm audit --omit=dev --omit=optional` reports **`0`** vulnerabilities; full `npm audit` (and `--omit=dev` without `--omit=optional`) still tracks the **`3 high`** build/CLI-only advisories (`GHSA-7589-6fvf-x4pw`, `effect@3.21.0 -> @prisma/config@6.19.3 -> prisma@6.19.3`). Docker `deps` installs devDependencies before `builder` runs `npx prisma generate` and `migrate` runs `npx prisma migrate deploy`, while `runner` excludes `prisma`, `@prisma/config`, and `effect` via Next.js standalone tracing.
11. **Pending owner decisions (OPT03-F08):** Confirm production secret store & rotation cadence (including `MFA_ENCRYPTION_KEY` custody/re-encryption procedure), Airtel static IPv4/VPN for `OFFICE_ALLOWED_CIDRS` and CIDR change ownership, `DEPLOY.md` `NEXTAUTH_SECRET` wording alignment (`64+` hex recommended), and `SALARY_NOTIFICATIONS_FROM` cutover date before enabling the salary notification scheduler.
