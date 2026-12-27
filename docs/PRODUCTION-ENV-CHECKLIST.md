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
| `NEXTAUTH_SECRET` | **Yes** | `src/lib/auth.ts`, `docker-compose.yml:73`, `.env.example:33-34` | High-entropy JWT signing secret. `.env.example` and Compose request 64+ hex characters (`openssl rand -hex 32`); `DEPLOY.md:15` says 32+ chars base64 — **doc inconsistency to resolve**, code only checks non-empty. Use 64 hex chars or equivalent ≥256-bit random. |
| `NODE_ENV` | **Set by runtime only** | `.env.example:6`, `Dockerfile:19,27` | Never place in `.env`. Production forces it in the image. |
| `PORT`, `HOSTNAME` | Set by image | `Dockerfile:29-30` | `3000` / `0.0.0.0`. |

---

## 2. Auth & Internal Endpoint Variables

| Variable | Required when | Default | Behaviour if missing |
| --- | --- | --- | --- |
| `BIOMETRIC_API_KEY` | Biometric sync enabled | empty (Compose `:-`) | `POST /api/attendance/sync` machine auth fails closed; code compares via timing-safe check (`src/app/api/attendance/sync/route.ts:13-31,44-55`). `.env.example` marks it required in production. |
| `SALARY_JOB_SECRET` | Salary notification scheduler enabled | unset | `POST /api/internal/jobs/salary-effective-notifications` returns `503 Job disabled` unless secret length ≥32 (`src/app/api/internal/jobs/salary-effective-notifications/route.ts:9-14`). **Not listed in `.env.example`** — documented in `docs/salary-notifications.md:7-12`. |
| `SALARY_NOTIFICATIONS_FROM` | Salary notification scheduler enabled | unset | Same endpoint returns `503` unless set to `YYYY-MM-DD`. Set once to an approved future company-local date; never move the cutoff backwards. **Not listed in `.env.example`**. |
| `SUPER_ADMIN_EMAIL` | First-owner bootstrap CLI only | unset | `src/lib/bootstrap-superadmin.ts:14-28` requires a valid email; never needed by the running app. **Not listed in `.env.example`**. |
| `SUPER_ADMIN_INITIAL_PASSWORD` | First-owner bootstrap CLI only | unset | Requires 12–256 chars with at least one letter and one digit; forces `mustChangePassword`. **Not listed in `.env.example`**. |

---

## 2.1 Network Access Control & Super Admin MFA (DEP-01C)

| Variable | Required in production | Default / Failure Mode | Notes |
| --- | --- | --- | --- |
| `OFFICE_ALLOWED_CIDRS` | **Yes** | **Fail closed** if missing or any entry invalid | Comma-separated authorized office IPv4/IPv6 addresses or CIDR ranges (e.g. `<OFFICE_STATIC_IPV4>/32`). Never hardcode an observed CGNAT/public IP. Required by `docker-compose.yml` startup check. |
| `TRUSTED_PROXY_MODE` | **Yes** | Defaults to `X_FORWARDED_FOR_FIRST`; invalid fails closed | Must match reverse proxy header overwrite mode: `X_REAL_IP`, `X_FORWARDED_FOR_FIRST`, `X_FORWARDED_FOR_LAST`, `CF_CONNECTING_IP`, or `DIRECT`. Pair `X_REAL_IP` with `deploy/Caddyfile` (`header_up X-Real-IP {remote_host}` + `header_up X-Forwarded-For {remote_host}`). Also governs `src/lib/rate-limit.ts` `getClientIp()`. Required by `docker-compose.yml`. |
| `APP_ENV` | Set by Compose (`production`) | Non-loopback/HTTPS `local-demo` **fails closed** (`CONFIG_ERROR`) | `docker-compose.yml` explicitly sets `APP_ENV=production` to prevent accidental `.env` override. `local-demo` bypass applies **only** with loopback HTTP `NEXTAUTH_URL` (`http://localhost` / `http://127.0.0.1`). |
| `NETWORK_ACCESS_POLICY` | Dev/test only | Production **always enforces** (ignores `DISABLED`) | Set `ENFORCE` in non-production environments to test office network restrictions locally. |
| `MFA_ENCRYPTION_KEY` | **Yes (for Super Admin MFA)** | Fails closed if missing/invalid | 32-byte key (64 hex chars or base64) used for AES-256-GCM TOTP secret encryption and HMAC-SHA256 recovery code hashing. Back up separately — losing it requires break-glass MFA reset. Required by `docker-compose.yml`. |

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
6. Confirm the reverse proxy terminates TLS and **overwrites** `X-Forwarded-For` (rate limiting trusts the first forwarded hop in `src/lib/rate-limit.ts:84-106`).
7. Record an env-var name-only diff against `.env.example` (never values) for the release ticket.
8. Documented template gaps to close before enabling those features: add placeholders for `SALARY_JOB_SECRET`, `SALARY_NOTIFICATIONS_FROM`, `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_INITIAL_PASSWORD` to `.env.example` (tracked follow-up; `.env.example` edits were out of scope for DEP-01A/DEP-02).
9. **Operator CLI note (DEP-02):** `scripts/bootstrap-superadmin.ts` requires Node.js 24+ with `tsx` (run from the approved release checkout or builder stage, not the minimal `runner` image).
10. **Prisma CLI dependency note (DEP-02):** `package.json` currently places `"prisma": "^6.11.1"` in `dependencies` instead of `devDependencies`. Docker `runner` images exclude `prisma`, `@prisma/config`, and `effect` via Next.js standalone tracing; moving `prisma` to `devDependencies` is a recommended non-blocking follow-up for non-Docker installs.
