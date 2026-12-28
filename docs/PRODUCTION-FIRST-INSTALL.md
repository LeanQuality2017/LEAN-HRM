# UniHR — Fresh Production Installation Runbook

**Last updated:** 2026-12-27 (verified in DEP-02 against empty PostgreSQL `16.15`)  
**Scope:** **First-time installation on an EMPTY PostgreSQL 16 database ONLY.**  
For upgrading an existing populated database, use [`PRODUCTION-MIGRATION-PLAN.md`](PRODUCTION-MIGRATION-PLAN.md) instead.

> **Hard rules:**
> - Never run `prisma/seed.ts`, `scripts/seed-demo.ts`, or `scripts/seed-minimal-dev.ts` in production.
> - Never run `prisma db push`, `prisma migrate reset`, or `--accept-data-loss`.
> - Keep `ENABLE_PAYROLL=false`, `ENABLE_INSTITUTE=false`, `ENABLE_COMPANY_MAIL=false`, `EMAIL_ENABLED=false`, and `LEAVE_ACCRUAL_LEDGER_START` unset on initial launch.
> - Never store secrets in Git, chat, or tickets.

---

## 1. Prerequisites

- Linux VPS (recommended; see [`DEP-01C-HOSTING-COMPATIBILITY.md`](DEP-01C-HOSTING-COMPATIBILITY.md)) with Docker Engine 24+, Docker Compose v2+, and Caddy 2 (or Nginx) terminating TLS.
- Firewall (`ufw`) allowing inbound TCP `80`, `443`, and restricted SSH only. Ports `3000` and `5432` bound to `127.0.0.1` only.
- Canonical HTTPS hostname DNS `A` record pointing to the VPS.
- Confirmed `OFFICE_ALLOWED_CIDRS` (Dedicated Static Public IPv4 `/32` or WireGuard VPN subnet — **never** a shared CGNAT IP).
- Production secret store populated per [`PRODUCTION-ENV-CHECKLIST.md`](PRODUCTION-ENV-CHECKLIST.md) (`POSTGRES_PASSWORD`, `NEXTAUTH_URL`, `NEXTAUTH_SECRET`, `OFFICE_ALLOWED_CIDRS`, `TRUSTED_PROXY_MODE=X_REAL_IP`, `MFA_ENCRYPTION_KEY`).
- Operator workstation or one-off builder container with Node.js 24+ and `tsx` available for the one-time Super Admin bootstrap CLI (`scripts/bootstrap-superadmin.ts` is not bundled in the minimal runner image).

---

## 2. Verify Target Database Is Empty & Correct

```bash
# Run on the production host using the approved secret environment
docker compose up -d db
docker compose exec db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -c "
  SELECT current_database(), current_user, version();
  SELECT count(*) AS existing_tables
  FROM pg_tables
  WHERE schemaname = 'public';
"
```

**Expected output:** `current_database = <prod-db-name>`, PostgreSQL `16.x`, `existing_tables = 0`.  
**STOP immediately** if `existing_tables > 0` — switch to [`PRODUCTION-MIGRATION-PLAN.md`](PRODUCTION-MIGRATION-PLAN.md).

---

## 3. Apply Schema Migrations (`56` Migrations)

`SHADOW_DATABASE_URL` is **not** required for `prisma migrate deploy` (verified in DEP-02).

```bash
# Build images and run the isolated one-shot migrate service
docker compose build migrate app
docker compose run --rm migrate
```

**Expected output:** `56 migrations found in prisma/migrations` → `All migrations have been successfully applied.` (`exit 0`).  
**STOP** on any non-zero exit code; inspect `_prisma_migrations` and container logs.

Verify zero drift and empty data tables:

```bash
docker compose run --rm migrate npx prisma migrate status
docker compose exec db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -t -A -c "
  SELECT 'finished', count(*) FROM \"_prisma_migrations\" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
  UNION ALL SELECT 'failed', count(*) FROM \"_prisma_migrations\" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL
  UNION ALL SELECT 'invalid_indexes', count(*) FROM pg_index WHERE NOT indisvalid
  UNION ALL SELECT 'users', count(*) FROM \"User\"
  UNION ALL SELECT 'companies', count(*) FROM \"Company\";
"
```

**Expected:** `finished|56`, `failed|0`, `invalid_indexes|0`, `users|0`, `companies|0`.

---

## 4. Start Application & Verify Health

```bash
docker compose up -d app
docker compose ps
docker compose exec app whoami                                   # must be: nextjs (not root)
docker compose exec app sh -c 'ls -a /app | grep "\.env" || echo "OK: no env files"'
curl -fsS http://127.0.0.1:3000/api/health                     # {"ok":true,"db":"up"}
curl -fsS -I http://127.0.0.1:3000/api/health | grep -i cache    # Cache-Control: no-store
```

**STOP** if container runs as `root`, any `.env*` file appears in `/app`, or `/api/health` is not `200`.

---

## 5. Bootstrap Independent Super Admin (One-Time CLI)

Run from the **approved release checkout** (or builder stage) with production `DATABASE_URL` injected from the secret store. Delete the temporary password env var immediately afterward.

```bash
SUPER_ADMIN_EMAIL="<owner-email>" \
SUPER_ADMIN_INITIAL_PASSWORD="<12-256-char-random-password-with-letter-and-digit>" \
npx tsx scripts/bootstrap-superadmin.ts
```

**Expected:** `[bootstrap-superadmin] Created initial Super Admin (<owner-email>). Password change is required on first login.`  
- Creates a `User`-only `SUPER_ADMIN` (`Employee` count remains `0`, `mustChangePassword = true`).
- Idempotent on repeat with same email (`ALREADY_EXISTS`, `exit 0`); aborts (`exit 1`) if a different active `SUPER_ADMIN` already exists.
- Logs sanitized `SUPER_ADMIN_BOOTSTRAP` audit event (never stores password).

---

## 6. First Sign-In, Password Rotation & Mandatory MFA Enrollment

From the **authorized office network** (`OFFICE_ALLOWED_CIDRS`):
1. Open `https://<approved-hostname>/login` and sign in with `<owner-email>` and initial password.
2. Complete mandatory password change at `/change-password`.
3. Navigate to **My Profile → Two-Factor Authentication → Set up authenticator**.
4. Reconfirm password, scan the locally generated QR code (or enter manual key), and verify the 6-digit TOTP code.
5. **Save all 10 single-use recovery codes offline** in an encrypted password manager or locked safe before clicking **Sign in again**.
6. Verify remote access **without** MFA fails closed, and remote access **with** valid TOTP succeeds.

---

## 7. Essential Manual Master Data Initialization

A fresh install intentionally contains **zero** master rows. Initialize in this order as `SUPER_ADMIN` (from the UI or approved admin workflow):

1. **Companies (3 required):**
   - `LQS` — LeanQuality Solutions India Pvt. Ltd. (`type = NORMAL`, `timezone = Asia/Kolkata`, confirm `weeklyOffDays`, `mixedLeaveSandwichPolicy`)
   - `LKE` — Lean K (KEI) Services (I) Pvt. Ltd. (`type = NORMAL`, `timezone = Asia/Kolkata`, confirm `weeklyOffDays`, `mixedLeaveSandwichPolicy`)
   - `YBW` — Ybroworlld Placement Institute (`type = INSTITUTE`, `timezone = Asia/Kolkata`, confirm `weeklyOffDays`, `mixedLeaveSandwichPolicy`)
2. **Per-company Shift** (at least one default shift per company, e.g. `General Shift` `09:30–18:30`, grace/break rules).
3. **Per-company Leave Types** (e.g. Casual Leave, Sick Leave, Unpaid Leave — with confirmed annual quotas, carry-forward, and encashment flags).
4. **Departments, Designations & Office Locations** per company.
5. **Company Pay Rules** (only before enabling `ENABLE_PAYROLL` after CA sign-off on `K1–K10`).
6. **Admin & Staff Accounts:** Create `COMPANY_ADMIN`/`HR`/`EMPLOYEE` accounts, assign explicit `UserCompanyScope` (distinct from `EmployeeCompanyAssignment`), and complete E02 activation so employees set their own passwords. *(Newly created employees start with `isActive = false` and cannot sign in until activated.)*

---

## 8. Post-Install Security & Feature-Gate Smoke Checks

- Anonymous `GET /api/employees`, `GET /api/auth/mfa` → `401`.
- Disabled modules:
  - `GET /api/payroll` → `200` empty (`data: []`, `total: 0`); `POST /api/payroll` → `403`.
  - `GET /api/students` → `403`.
  - `GET /api/company-mail/status` → `404` (`Company Mail module is disabled`).
  - `POST /api/internal/jobs/salary-effective-notifications` → `503`.
- Non-owner request from outside `OFFICE_ALLOWED_CIDRS` → denied (`403 OFFICE_NETWORK_REQUIRED` for existing session; generic login failure for new sign-in).
- Take the first clean post-install backup per [`DATABASE-BACKUP-AND-RECOVERY.md`](DATABASE-BACKUP-AND-RECOVERY.md) and confirm restore into a scratch DB.
- Verify no real emails, Zoho connections, or external jobs are active.
