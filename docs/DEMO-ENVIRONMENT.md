# LEAN CUBE HRMS - Isolated Local Demo Environment

This document describes the permanent, isolated local demonstration environment for LEAN CUBE HRMS. It is intended for owner-led demos, safe exploration and UI/workflow walkthroughs using synthetic data only.

## At a glance

- **Current state (2026-12-23, TUT-05B + TUT-05C):** **Management Fresh Start (Option A)** — `LQS`, `LKE`, and `YBW` companies, approved masters/shifts/holidays/leave/payroll policies, `DocumentSequence` counters, `DemoEnvironmentSeed` marker, and **1 active `SUPER_ADMIN` login** (`superadmin@demo.unihr.local`, linked `DEMO-GRP-001` at `LQS`) preserved. All 35 additional demo accounts, 35 sample employees, sample transactions, and 16 synthetic resume PDFs removed after verified backups (`local-backup/unihr_demo_pre_tut05b_20261223-154358.dump` + `local-backup/mock-storage-pre-tut05b-20261223-154358`).
- **Demo URL:** http://localhost:3001/login (app bound to `127.0.0.1:3001`)
- **Demo database:** PostgreSQL 16 container `unihr-demo-db`, database `unihr_demo`, user `unihr_demo`, volume `unihr_demo_pgdata`
- **Demo DB endpoint:** `127.0.0.1:5434` (bound to localhost only; PostgreSQL listens on `5432` inside the container)
- **Isolation labels:** `com.leancube.demo=true`, `com.leancube.demo.role=db`
- **Private credentials file:** `local-backup/demo-credentials.md` (Git-ignored; do not commit, share or copy into chat)
- **Runtime logs and metadata:** `local-backup/demo-runtime/`
- **Separate runtime/build output:** `.demo/next/` (Git-ignored; normal `.next/` is not used by the demo app)
- **Migrations applied:** 54 (`_prisma_migrations`: 54 applied, 0 failed)
- **Seed marker:** `AuditLog` row `entity='DemoEnvironmentSeed'`, `entityId='demo-seed-v1'`, `action='SEED_COMPLETED'`

The existing development database (`unihr:5432`) and automated-test database (`unihr_test:5433`) are separate resources and are never used by the demo shortcuts or demo seed script.

## Permanent database workflow (Owner-approved 2026-12-23)

| Database | Port | Purpose | Rules |
|---|---|---|---|
| `unihr_demo` | `127.0.0.1:5434` | Primary working & preview environment — owner manual testing, management demos, visible browser walkthroughs, business configuration verification, future feature previews | Backup before any change; never reset/truncate/reseed on startup; preserve manual records and historical transactions |
| `unihr_test` | `127.0.0.1:5433` | Automated regression testing (Vitest & Playwright), destructive scenarios, temporary synthetic fixtures, integration & concurrency testing | Enforced by permanent isolation guard (`e2e/test-env.ts`, `tests/vitest.setup.ts`); never point tests at `unihr_demo` or `unihr` |
| `unihr` | `127.0.0.1:5432` | Preserved existing database | Do not modify during demo/test workflows |

## 2026-12-23 Verification & Payroll Policy Alignment

- **Backup created & verified:** `local-backup/unihr_demo_pre_verify_20261223-125832.dump` (`503,445 bytes`, `854` TOC lines via `pg_restore --list`).
- **Scheduled future payroll policy (`2027-01-01`, historical `2026-10`/`2026-11`/`2026-12` untouched):**
  - `LQS`: `CALENDAR / GROSS` → `FIXED_30 / BASIC` (`otMultiplier: 0.00`, `payrollCutoffDay: 31`, `regularisationWindowDays: 7`, `INR`)
  - `LKE`: `FIXED_30 / GROSS` → `FIXED_30 / BASIC` (`otMultiplier: 0.00`, `payrollCutoffDay: 31`, `regularisationWindowDays: 7`, `INR`)
  - `YBW`: `FIXED_26 / GROSS` → `FIXED_30 / BASIC` (`otMultiplier: 0.00`, `payrollCutoffDay: 31`, `regularisationWindowDays: 7`, `INR`)
- **Payroll calculation engine verified:** `BASIC 15,000 / 30 = ₹500/day × 2 LOP = ₹1,000` → Gross `₹29,000`, Ded `₹500`, OT `₹0.00`, Net **`₹28,500.00`** (exact match).
- **Cross-company isolation verified on `unihr_demo`:** `admin.lqs@demo.unihr.local` → `LQS` payroll `200`, `LKE`/`YBW` payroll `403`, `LKE` payroll settings `403`, `LKE` salary structures `403`.
- **Visible Google Chrome walkthrough:** `scripts/demo/visual-walkthrough-demo.mjs` — `50/50` checks passed across 7 roles (`1440px` & `390px`), `0` console/page/5xx errors, `0px` horizontal overflow. Screenshots in `local-backup/demo-runtime/visual-walkthrough/`.
- **Non-destructive API smoke checks:** `scripts/demo/smoke-demo.mjs` — `14/14` passed; `EmailLog` count `0`.

## Starting and stopping the demo

Use the shortcuts on the Windows desktop:

- **`LEAN CUBE Demo`** - starts/verifies the demo database and app, launches the demo-only Next.js server on port 3001 if it is not already running, waits for health readiness and opens the login page. If the verified demo instance is already running it is reused without starting a second server.
- **`Stop LEAN CUBE Demo`** - stops only the demo-owned app process and the labelled `unihr-demo-db` container. It never removes the container or data volume and never stops unrelated Node.js processes or other Docker containers.

Manual equivalents from `X:\LEAN-HRM`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/demo/start-demo.ps1 -NoBrowser
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/demo/stop-demo.ps1
```

Startup checks performed every time:

1. Docker CLI is available and `unihr-demo-db` exists with the demo labels and only the `127.0.0.1:5434` binding.
2. The container is running/healthy, port 5434 accepts connections, and live PostgreSQL identity is `unihr_demo | unihr_demo | 5432` inside the container.
3. `_prisma_migrations` has applied migrations and zero unfinished/failed migrations.
4. The synthetic demo seed marker exists. **The demo is never auto-seeded or reset on startup.**
5. Port 3001 is either owned by the verified existing demo instance or free. If another process owns port 3001, startup refuses with a clear error instead of killing it.
6. The app is started with explicit demo-only environment values loaded from the Git-ignored `.env.demo` file, using `.demo/next` for build output and `local-backup/demo-runtime/app-stdout.log` / `app-stderr.log` for logs.

Demo app state is recorded in `local-backup/demo-runtime/app-instance.json` so the stop script can verify process ownership before stopping anything.

## Demo logins and roles

Open `local-backup/demo-credentials.md` locally to read the current generated passwords. Passwords are stored as scrypt hashes in the demo database and are never printed by the seed or verification scripts.

Recommended primary demonstration accounts:

| Role | Scope | Purpose |
|---|---|---|
| Group Super Admin (`SUPER_ADMIN`) | Global | Group companies, accounts, audit, all modules, institute oversight |
| LQS Company Admin (`COMPANY_ADMIN`) | LQS | Company administration, approvals, payroll/settings, LQS workflows |
| LQS HR (`HR`) | LQS | Employees, recruitment, attendance/leave, work reports, performance, assets, training, audit |
| LQS Manager (`COMPANY_ADMIN`) | LQS | Additional LQS company-admin persona |
| LQS Regular Employee (`EMPLOYEE`) | LQS | Self-service dashboard, attendance, leave, work reports, salary zone, profile |
| Shared Employee (`EMPLOYEE`) | LQS + LKE | Multi-company assignment view; preserves company isolation per active assignment |
| LKE Company Admin (`COMPANY_ADMIN`) | LKE | LKE company administration and workflows |
| LKE HR (`HR`) | LKE | LKE HR workflows |
| LKE Regular Employee (`EMPLOYEE`) | LKE | LKE self-service |
| YBW Company Admin (`COMPANY_ADMIN`) | YBW | Institute students, courses, batches, assessments, fees, placements |
| YBW HR (`HR`) | YBW | Institute HR/read-only finance workflows where applicable |
| YBW Regular Employee (`EMPLOYEE`) | YBW | YBW employee self-service |

The credentials file also lists additional synthetic employee logins (chemical-element naming) and one inactive/exited synthetic login whose login must be rejected.

## Suggested walkthrough sequence

1. **Group Super Admin:** sign in, land on `Group Companies`, review LQS / LKE / YBW, then open Accounts, Audit, Employees, Attendance, Leave, Work Reports, Recruitment, Performance, Assets, Training, Payroll, Settings and the YBW Institute pages.
2. **LQS Company Admin:** verify only LQS is visible; walk through Employees, Attendance, Leaves + Leave Approvals, Work Reports, Payroll/settings readiness, Recruitment, Performance, Assets and Training. Show that non-YBW accounts cannot open Institute data.
3. **LQS HR:** show employee directory, recruitment pipeline, attendance/leave views, performance reviews/KPIs, training records, assets and audit; show that approvals/settings payroll pages remain restricted where policy requires.
4. **LQS Regular Employee:** show self-service dashboard, own attendance, leave requests, work reports, salary zone and profile; confirm only own records are visible.
5. **Shared Employee:** show the multi-company assignment context and profile/attendance view without cross-company data leakage.
6. **LKE Company Admin / HR / Employee:** repeat a short scoped check to show LKE isolation.
7. **YBW Company Admin:**
   - Students directory (24 synthetic students, search/filter, statuses including placed/trained/in-training/enrolled/enquiry/dropped), student detail and resume-readiness/mock document.
   - Courses and batches.
   - Assessments and results.
   - Fees dashboard, student fee accounts/installments, payments (confirmed/pending/bounced) and mock receipts.
   - Placements dashboard, referrals, interviews, offers and follow-ups.
8. **Notifications and announcements:** open announcements and notification bell; show company-scoped vs group-wide announcements. The demo includes a manually added note `Demo note: manual changes persist across restarts` to demonstrate persistence.
9. **Safety check:** open Company Mail (disabled in demo), confirm real email delivery is off, and show that the inactive synthetic account cannot sign in.

## Demo safety and feature flags

The demo uses `.env.demo` (Git-ignored; secrets are never documented here):

- `APP_ENV=local-demo`, `NODE_ENV=development`
- `ENABLE_DEMO_MODULES=true`, `ENABLE_PAYROLL=true`, `ENABLE_INSTITUTE=true` for demonstration of those screens
- `EMAIL_ENABLED=false`, `ENABLE_COMPANY_MAIL=false` so real outbound email and company mail are disabled
- `MOCK_STORAGE_DIR=local-backup/mock-storage` with `DISABLE_MOCK_STORAGE=false` for local mock documents only,
  and a demo-local random `BIOMETRIC_API_KEY` overriding any real `.env` value
- `NEXT_TELEMETRY_DISABLED=1`

The demo does **not** enable live integrations, external services, payment gateways, production schedulers or real settlement payouts. Payroll records, fees and settlement data are synthetic seeded demonstrations; CA approval, payroll activation and production gates remain unchanged. Next.js Playwright initialization is disabled when `APP_ENV=local-demo`.

All people, emails, phone numbers, amounts and documents are synthetic. Mock resume/document files live under `local-backup/mock-storage/` (Git-ignored). No real HR data or real credentials are used.

## Data currently seeded

Synthetic dataset summary (current demo DB; dates are relative to seed time):

| Area | Synthetic records |
|---|---|
| Companies / locations | 3 companies (LQS, LKE, YBW), 18 departments, 35 designations, Pune office locations |
| People | 36 users/employees, 37 company assignments including shared employees, scopes, education/work history |
| Time and leave | 1,575 attendance rows, 70 attendance summaries, 18 leave requests, 108 leave balances, leave types/ledger/regularisations |
| Work and performance | 280 daily work reports, 70 comments, 70 performance reviews, 70 KPIs |
| Recruitment / training / assets | 12 job openings, 36 applications, 24 employee trainings, 15 assets, 12 asset assignments |
| Payroll / lifecycle | 36 salary structures, 3 salary templates, 6 payroll runs, 70 payroll lines, 35 legacy payroll rows, full-and-final, resignation, exit, profile change and probation records |
| Announcements / notifications | 6 seeded announcements plus 1 manual persistence-verification announcement, 85 notifications, 1 company mailbox metadata record, 0 email logs |
| Institute | 5 courses, 6 batches, 24 students with education/preferences/skills/certifications/enrollments, assessments/results, fee accounts/charges/installments/payments/reminders, hiring companies, recruiters, external candidates, referrals, interviews, offers, follow-ups and placements |
| Documents | 16 local mock-storage document records |

## Persistence, refresh and reset discipline

- **Normal restarts never reseed.** Starting the demo only verifies data and reuses it. Manually created or edited demo records are preserved across `Stop LEAN CUBE Demo` / `LEAN CUBE Demo`.
- **Default seed rerun is a no-op.** Running `npx tsx scripts/seed-demo.ts` when the seed marker exists only reports that the dataset already exists.
- **Explicit refresh is destructive and requires confirmation.** It truncates all public application tables (never `_prisma_migrations`), rebuilds synthetic data and rotates all demo passwords in `local-backup/demo-credentials.md`. Stop the demo app first and take a backup if you may need the current demo state:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/demo/stop-demo.ps1
npx tsx scripts/seed-demo.ts --refresh --confirm-refresh-demo-data
```

Only run this against the verified `unihr_demo` database on port 5434. Never run it against dev or test databases, and never use `prisma db push` or `prisma migrate reset`. If you only want to remove one manual record, edit/archive it in the UI instead of refreshing the dataset.

## Backup and restore (demo database only)

`local-backup/` is Git-ignored. Use logical backups via the demo container so no local PostgreSQL client is required.

Backup while the demo DB container is running:

```powershell
docker exec unihr-demo-db pg_dump -U unihr_demo -d unihr_demo --format=custom --file=/tmp/unihr_demo.dump
docker cp unihr-demo-db:/tmp/unihr_demo.dump local-backup/unihr_demo_backup.dump
docker exec unihr-demo-db rm -f /tmp/unihr_demo.dump
```

Restore only to the demo database (this replaces demo application data with the backup):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/demo/stop-demo.ps1
docker start unihr-demo-db
# Wait until the container reports "healthy" before restoring
docker inspect -f '{{.State.Health.Status}}' unihr-demo-db
docker cp local-backup/unihr_demo_backup.dump unihr-demo-db:/tmp/unihr_demo_restore.dump
docker exec unihr-demo-db pg_restore -U unihr_demo -d unihr_demo --clean --if-exists --no-owner /tmp/unihr_demo_restore.dump
docker exec unihr-demo-db rm -f /tmp/unihr_demo_restore.dump
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/demo/stop-demo.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/demo/start-demo.ps1
```

The start script verifies live identity, migrations and the seed marker again after restore. Never delete the `unihr_demo_pgdata` volume while you need the demo data. If the volume or container is lost, restore a backup into a recreated labelled `unihr-demo-db` container (PostgreSQL 16, `POSTGRES_USER=unihr_demo`, `POSTGRES_DB=unihr_demo`, volume `unihr_demo_pgdata`, port `127.0.0.1:5434:5432`, demo labels) or rebuild an empty demo database and follow the migration/seed steps below.

## Future application updates (controlled demo-only procedure)

The demo never runs migrations or seeds automatically on startup. When the project adds a new Prisma migration or seedable feature:

1. **Stop the demo app** with `Stop LEAN CUBE Demo` (or `stop-demo.ps1`) and **back up** the demo DB as above.
2. **Verify the migration target is the demo DB only.** Check `unihr-demo-db` labels/binding and live identity (`SELECT current_database() || '|' || current_user || '|' || current_setting('port');` -> `unihr_demo|unihr_demo|5432`). Check pending/failed migrations in `_prisma_migrations` and review new migration files in `prisma/migrations/`. Remember `prisma migrate dev` and `prisma db push` are forbidden here.
3. **Apply migrations to the demo DB only** using the demo `DATABASE_URL` from `.env.demo` (do not expose the password in logs or shell history), for example run `npx prisma migrate deploy` only while `.env.demo` is the active demo environment, then verify `_prisma_migrations` has 0 failed/unfinished rows and `npx prisma generate` if the Prisma client changed.
4. **Add new synthetic data idempotently** in `scripts/seed-demo.ts` where possible. Additive changes should preserve existing demo records; if the new feature genuinely requires a full synthetic rebuild, use the explicit `--refresh --confirm-refresh-demo-data` command above (documenting that manual demo records and passwords will be replaced).
5. **Start and verify** with `LEAN CUBE Demo` (or `start-demo.ps1 -NoBrowser`), then run the dedicated non-destructive checks:

```powershell
node scripts/demo/smoke-demo.mjs
node scripts/demo/browser-check-demo.mjs
```

6. **If anything fails**, stop the demo, restore the pre-update backup into `unihr_demo` only, and report the failure. Do not migrate or reset dev/test databases as part of demo maintenance.

## Verification scripts and boundaries

- `scripts/demo/smoke-demo.mjs` - dedicated demo-only HTTP smoke checks: health, login for all active synthetic accounts, inactive login denial, company scope isolation, operational module API checks, YBW institute scope enforcement and role-scoped page rendering. It reads credentials locally without printing passwords.
- `scripts/demo/browser-check-demo.mjs` - dedicated desktop (1440px) and mobile (390px) Playwright Chromium checks of key role flows with console/page error and horizontal-overflow assertions; screenshots and summary are written under `local-backup/demo-runtime/`.

Do **not** run the repository's general Playwright or Vitest integration suites against the demo database; those target the isolated `unihr_test:5433` database. The demo checks above are intentionally non-destructive and dedicated to `http://127.0.0.1:3001`.

## Known limitations

- This is a local demonstration environment using Next.js development server on port 3001 bound to localhost; it is not a production deployment.
- Real outbound email, company mail, external integrations, live payment capture, production schedulers, real settlement payouts and external file uploads are disabled or mocked.
- The mock resume/document files are local placeholders only.
- Passwords are generated only at seed/refresh time and stored in the Git-ignored `local-backup/demo-credentials.md`; refreshing data invalidates previous demo passwords.
- The `Stop LEAN CUBE Demo` shortcut stops the demo database container for safety; starting again restarts it with the same persistent volume. Do not delete Docker containers/volumes manually unless you intend to lose demo data.
