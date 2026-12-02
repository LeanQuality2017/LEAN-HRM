# UniHR (LEAN-HRM) Project State

## 1. What this system is

UniHR is a multi-company HRMS for a group of three companies: two normal companies and one training and placement institute. Every employee has a login. The system covers attendance, leave, payroll, recruitment, performance, daily work reports, and the full institute pipeline (students, courses, batches, fees, assessments, placements). All three companies share one PostgreSQL database with strict per-company data separation.

## 2. The three companies and who administers them

- `LQS` (LeanQuality Solutions India Pvt. Ltd.): normal company (`NORMAL`). Formerly `ALPHA`.
- `LKE` (Lean K (KEI) Services (I) Pvt. Ltd.): normal company (`NORMAL`). Formerly `BETA`.
- `YBW` (Ybroworlld Placement Institute): training and placement institute (`INSTITUTE`). Formerly `SKILL`.

`SUPER_ADMIN` sees and administers all companies (`getScopedCompanyIds` returns `null`). `COMPANY_ADMIN` is scoped to all three companies via `UserCompanyScope`. Each `HR` account is scoped to a single company (`hr.alpha@unihr.test` -> `LQS`, `hr.beta@unihr.test` -> `LKE`, `hr.ybw@unihr.test` -> `YBW`).

Scoping is enforced in two places:
- API routes: `getScopedCompanyIds` (and `assertCompanyInScope`) in `src/lib/api-auth.ts`.
- App pages: `checkPageAccess` (and `assertPageAccess`) in `src/lib/page-guard.ts`.

## 3. The rules that must never be broken

Operational rules documented in `AGENTS.md`, `docs/DEVELOPER-HANDOVER.md`, and `antislop.md`:

- **Tenant scoping**: Every tenant query must be scoped with `getScopedCompanyIds` and `assertCompanyInScope` (`src/lib/api-auth.ts`). Never substitute `EmployeeCompanyAssignment` for `UserCompanyScope` (`AGENTS.md`, `docs/DEVELOPER-HANDOVER.md`).
- **Money arithmetic**: All monetary values use `Prisma.Decimal`, never `Number` or `parseFloat`. API responses must serialize money with `serializeMoney()` from `src/lib/payroll/money.ts` (`AGENTS.md`, `docs/DEVELOPER-HANDOVER.md`).
- **Attendance and shifts**: Attendance classification must go through `classifyDay()` (`src/lib/attendance/classify.ts`) and shifts must be resolved via `resolveShiftForDate()` (`src/lib/attendance/resolveShift.ts`). Never hardcode punch rules or cutoff hours (`docs/DEVELOPER-HANDOVER.md`).
- **Transactions**: All multi-step writes (leave approvals, payroll transitions, shift default flips, bulk shift assignments) must be wrapped in `db.$transaction()` (`AGENTS.md`, `docs/DEVELOPER-HANDOVER.md`).
- **Git discipline**: Never run `git add -A`; stage explicit paths only. Never commit, push, or run destructive git commands without explicit owner instruction (`AGENTS.md`).
- **Destructive seed guard**: `prisma/seed.ts` runs `deleteMany()` on every table. It is triple-guarded by `NODE_ENV`, `ALLOW_DEMO_SEED=true`, and a database-name allowlist. It must never run against the operational or development database (`AGENTS.md`, `prisma/seed.ts`).
- **Schema & types**: Never run `prisma db push` or `--accept-data-loss`; use `prisma migrate dev` only. No `any`, `@ts-ignore`, `@ts-expect-error`, or `eslint-disable`. Status values must come from `src/lib/constants.ts`. Every API route must call `requireAuth()` and wrap in `handle()` (`AGENTS.md`).
- **UI craft**: Keep UI to functional tables and forms complying with `docs/ui/UI-GUIDELINES.md` (authoritative) and `antislop.md` (optional quality filter; never run automated installers without owner approval).

## 4. Current technical state

Verified on branch `fix/p1-audit-remediation` at head commit `1391c1b` (`docs: preflight and integration test setup`):

- **Migrations**: `16` migration directories (`Get-ChildItem prisma/migrations -Directory | Measure-Object | Select-Object Count`), plus `migration_lock.toml` (17 items total in `prisma/migrations`).
- **App pages**: `22` `page.tsx` files (`(Get-ChildItem "src/app/(app)" -Recurse -Filter page.tsx | Measure-Object).Count`).
- **API routes**: `54` `route.ts` files (`(Get-ChildItem src/app/api -Recurse -Filter route.ts | Measure-Object).Count`).
- **Test files**: `80` test files total (`(Get-ChildItem tests -Recurse -Include *.test.ts,*.spec.ts | Measure-Object).Count`), comprising `71` unit test files (`458` tests) and `9` integration test files under `tests/integration/`.
- **Preflight gates** (`npm run preflight`, Node `v24.15.0`, cold cache wipe):
  - `route types` (`npx next typegen`): PASS (exit=0, 3.9s)
  - `typecheck` (`npx tsc --noEmit`): PASS (exit=0, 39.1s)
  - `lint` (`npx eslint .`): PASS (exit=0, 12.9s)
  - `unit tests` (`npx vitest run --exclude tests/integration/** --maxWorkers=4`): PASS (exit=0, 11.8s) — 71 files / 458 tests passed
  - `integration tests`: SKIPPED (`TEST_DATABASE_URL` not set)

## 5. What has been built in this phase, and why

- **Fixed three-company model (`f7934a4`)**: Company create, edit, and hard-delete endpoints were removed because the group is a fixed set of three companies and arbitrary deletion or creation risked breaking tenant isolation. `src/app/api/companies/route.ts` now exposes only `GET` and `PATCH` (an `isActive` toggle restricted to `SUPER_ADMIN`).
- **Payroll state machine (`101f82f`)**: `validateAdjacentStatusTransition` was extracted from the payroll route handler into `src/lib/payroll/state-machine.ts`. It enforces forward-only adjacent transitions (`DRAFT -> LOCKED -> PROCESSED -> PAID`, with `PAID` immutable) as a pure, unit-tested module.
- **Role account seeder and read-only login checker (`20fa2c6`)**: Testing all nine roles previously required manual database setup or destructive full-DB seeding. `scripts/seed-role-accounts.ts` idempotently seeds the nine `@unihr.test` accounts onto the existing three companies (guarded by `SEED_ROLE_ACCOUNTS=true`), and `scripts/check-role-logins.ts` runs read-only `SELECT` checks verifying user existence, `isActive`, scrypt hash match, and company scopes/assignments.
- **Cold preflight runner (`30f8293`)**: Warm `.next/types` and `tsconfig.tsbuildinfo` caches previously allowed `npx tsc --noEmit` to report green on broken code, causing four false gate reports. `scripts/preflight.mjs` (`npm run preflight`) deletes those caches before running `next typegen`, `tsc --noEmit`, `eslint .`, and unit tests, writing the full transcript to `preflight.log`.
- **`PAYROLL_REASON_MIN` and trim fix (`30f8293`)**: A magic number and untrimmed length check previously accepted five spaces (`"     "`) as a valid payroll revert reason. Sharing `PAYROLL_REASON_MIN = 5` in `src/lib/constants.ts` and checking `reason.trim().length < PAYROLL_REASON_MIN` in `src/app/(app)/payroll/payroll-runs-section.tsx` rejects whitespace-only reasons.
- **Shift and holiday settings screens (`5c658bf`)**: Shift and holiday management was previously API-only. `src/app/(app)/settings/shifts/page.tsx` and `src/app/(app)/settings/holidays/page.tsx` (with `actions.tsx`) give `SUPER_ADMIN`, `COMPANY_ADMIN`, and `HR` browser UIs to create, edit, and manage shifts and holidays.
- **Bulk shift assignment (`5c658bf`)**: Assigning shifts individually did not scale and risked erasing historical shift records. `POST /api/shift-assignments` (`src/app/api/shift-assignments/route.ts`) verifies that the shift and every target employee are within the caller's scoped companies inside `db.$transaction`, closes prior open assignments by setting `effectiveTo` (never deleting history), and skips employees already on that shift.
- **`todayInKolkata` timezone fix (`5c658bf`)**: Using `toISOString()` to default `<input type="date">` produced yesterday's date between `00:00` and `05:30` IST because UTC is 5.5 hours behind. `todayInKolkata()` in `src/lib/shifts/format.ts` uses `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })` so shift assignment forms default to the current IST date.

## 6. Known open items, in priority order

1. **Week-off business policy (RESOLVED)**: `LQS`, `LKE`, and `YBW` all follow Sunday-only (`weeklyOffDays = [0]`), enforced via collision-safe migration, pure `src/lib/calendar/week-off.ts`, `PATCH /api/calendar/week-off`, and `/settings/week-off`.
2. **Institute money arithmetic unverified post-Decimal migration**: The following paths have not been re-checked since the `Prisma.Decimal` migration: `src/app/(app)/institute/students/page.tsx:104`, `src/app/(app)/institute/placements/page.tsx:33`, `src/app/api/export/[type]/route.ts:136-139` and `:239`, `src/app/api/fees/route.ts:30,40,111,138`.
3. **Company enable/disable toggle lacks real-DB test**: `PATCH /api/companies` (`isActive` toggle) is covered by mocked unit tests only; no real-database test proves the database row flips.
4. **No browser end-to-end tests**: `@playwright/test` is installed in `package.json`, but no E2E browser test suite exists yet (unverified in browser).
5. **Shift/attendance/leave/payroll UI walkthrough pending**: Attendance, leave, and payroll screens have not been walked through manually by a human since the `/settings` shift and holiday screens landed.

## 7. How to verify anything, in one page

Start the dev server (port 3001):
```powershell
npm run dev
```

Seed the 9 role accounts (non-destructive, reuses existing 3 companies; password `UniHR@2026`):
```powershell
$env:SEED_ROLE_ACCOUNTS = "true"
$env:DATABASE_URL = "postgresql://unihr:unihr@localhost:5432/unihr?schema=public&sslmode=disable"
npx tsx scripts/seed-role-accounts.ts
```

Verify role accounts read-only:
```powershell
$env:DATABASE_URL = "postgresql://unihr:unihr@localhost:5432/unihr?schema=public&sslmode=disable"
npx tsx scripts/check-role-logins.ts
```

Run cold preflight gates (typegen, `tsc --noEmit`, `eslint .`, unit tests):
```powershell
npm run preflight
```

Run standard individual quality commands (from `AGENTS.md` and `docs/DEVELOPER-HANDOVER.md`):
```powershell
npx prisma validate
npx tsc --noEmit
npx eslint .
npx next build
```

Run integration suites against the isolated test database (`unihr_test` / `unihr_tester`). Warning: `prisma migrate deploy` reads `DATABASE_URL`, not `TEST_DATABASE_URL`, so set both in the same shell session before migrating:
```powershell
Copy-Item .env.test.example .env.test   # once, then fill in real values
$env:DATABASE_URL      = "<test url>"
$env:TEST_DATABASE_URL = "<test url>"
npx prisma migrate deploy
npx vitest run tests/integration
```

Role accounts for login verification at `http://localhost:3001/login` (shared password `UniHR@2026`):
`superadmin@unihr.test`, `cadmin@unihr.test`, `hr.alpha@unihr.test`, `hr.beta@unihr.test`, `hr.ybw@unihr.test`, `manager@unihr.test`, `employee@unihr.test`, `employee2@unihr.test`, `student@unihr.test`.

## 8. Where things live

- `src/app/(app)/` — 22 role-protected App Router pages (dashboard, employees, companies, attendance, leaves, payroll, work-reports, recruitment, performance, settings, institute, audit).
- `src/app/api/` — 54 Route Handlers wrapped in `requireAuth()` and `handle()`.
- `src/lib/` — Domain logic and helpers (`api-auth.ts`, `page-guard.ts`, `constants.ts`, `payroll/`, `attendance/`, `calendar/`, `leave/`, `shifts/`, `institute/`).
- `prisma/` — `schema.prisma`, `seed.ts` (triple-guarded demo seed), and 16 migration directories under `prisma/migrations/`.
- `tests/` — Unit tests under `tests/app/` and `tests/lib/` (71 files, 458 tests; `tests/unit/` does not exist) and fail-closed PostgreSQL integration tests under `tests/integration/` (9 files).
- `scripts/` — Operational tooling (`preflight.mjs`, `seed-role-accounts.ts`, `check-role-logins.ts`, `tests/fixtures.mjs`, `tests/gate-test-db.mjs`).
- `docs/` — Project documentation (`ROADMAP.md`, `DEVELOPER-HANDOVER.md`, `PROJECT-STATE.md`, `ui/UI-GUIDELINES.md`, `archive/`).
