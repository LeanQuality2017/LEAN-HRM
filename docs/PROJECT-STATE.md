# UniHR (LEAN-HRM) Project State

## 1. What this system is

UniHR is a multi-company HRMS for a group of three companies: two normal companies and one training and placement institute. Every employee has a login. The system covers attendance, leave, payroll, recruitment, performance, daily work reports, and the full institute pipeline (students, courses, batches, fees, assessments, placements). All three companies share one PostgreSQL database with strict per-company data separation.

## 2. The three companies and who administers them

- `LQS` (LeanQuality Solutions India Pvt. Ltd.): normal company (`NORMAL`). Weekly off: Sunday only (`weeklyOffDays = [0]`).
- `LKE` (Lean K (KEI) Services (I) Pvt. Ltd.): normal company (`NORMAL`). Weekly off: Sunday only (`weeklyOffDays = [0]`).
- `YBW` (Ybroworlld Placement Institute): training and placement institute (`INSTITUTE`). Weekly off: Sunday only (`weeklyOffDays = [0]`).

`SUPER_ADMIN` sees and administers all companies (`getScopedCompanyIds` returns `null`). `COMPANY_ADMIN` is scoped to all three companies via `UserCompanyScope`. Each `HR` account is scoped to a single company. The `@unihr.test` login emails keep their historical prefixes: `hr.alpha@unihr.test` -> `LQS`, `hr.beta@unihr.test` -> `LKE`, `hr.ybw@unihr.test` -> `YBW`.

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

Verified on branch `fix/p1-audit-remediation` (head commit `adf33a0`, plus the uncommitted test-harness and CI changes described in this document):

- **Migrations**: `17` migration directories (`(Get-ChildItem prisma/migrations -Directory | Measure-Object).Count`), plus `migration_lock.toml` (18 items total in `prisma/migrations`).
- **App pages**: `23` `page.tsx` files (`(Get-ChildItem "src/app/(app)" -Recurse -Filter page.tsx | Measure-Object).Count`).
- **API routes**: `55` `route.ts` files (`(Get-ChildItem src/app/api -Recurse -Filter route.ts | Measure-Object).Count`).
- **Unit tests**: `76` files / `501` tests (`npx vitest run --exclude tests/integration/** --maxWorkers=4`), under `tests/app/` and `tests/lib/`.
- **Integration tests**: `10` files / `64` tests under `tests/integration/` (`npx vitest run tests/integration`), fail-closed against `unihr_test` / `unihr_tester`.
- **Playwright E2E**: `4` files / `9` tests under `e2e/` (`npx playwright test --list`), including the `auth.setup.ts` setup project.
- **Preflight gates** (`npm run preflight`, Node `v24.15.0`, Playwright `1.65.1`, cold cache wipe, `TEST_DATABASE_URL` set and `DATABASE_URL` deliberately unset):
  - `route types` (`npx next typegen`): PASS (exit=0, 1.0s)
  - `typecheck` (`npx tsc --noEmit`): PASS (exit=0, 10.1s)
  - `lint` (`npx eslint .`): PASS (exit=0, 9.3s)
  - `unit tests` (`npx vitest run --exclude tests/integration/** --maxWorkers=4`): PASS (exit=0, 19.3s) — 76 files / 501 tests passed
  - `integration tests` (`npx vitest run tests/integration`): PASS (exit=0, 4.6s) — 10 files / 64 tests passed
  - `ALL GATES PASSED`

## 5. What has been built in this phase, and why

Completed audit remediations:

1. **Company rename to `LQS` / `LKE` / `YBW` and the week-off surface**: the group names now match the real entities (LeanQuality Solutions India Pvt. Ltd., Lean K (KEI) Services (I) Pvt. Ltd., Ybroworlld Placement Institute) in the schema, seed, navigation, and copy. Week-off is Sunday-only for all three companies, enforced by a collision-safe migration, the pure resolver `src/lib/calendar/week-off.ts`, `PATCH /api/calendar/week-off`, and the `/settings/week-off` page (`page.tsx` + `actions.tsx`).
2. **Institute money arithmetic moved to `Prisma.Decimal`**: `src/lib/institute/money.ts` and `src/lib/institute/fee-ledger.ts` use the payroll money helpers (`toDecimal`, `add`, `div`, `serializeMoney`), and the student, course, placement, dashboard, fee, and export paths serialize money with `serializeMoney()` instead of leaking `Number` values to the client.
3. **Real-database coverage for company and week-off mutations**: `tests/integration/companies-is-active-toggle.test.ts` calls the real `PATCH /api/companies` (`isActive`) and `PATCH /api/calendar/week-off` handlers against PostgreSQL, proving the rows flip, roles are rejected without mutation, and `AuditLog` is written.
4. **Browser end-to-end suite and CI wiring**: `e2e/` now contains a Playwright suite (`public-and-auth`, `rbac-and-scoping`, `settings-week-off`, plus the `auth.setup.ts` role-login project). `tests/vitest.setup.ts` hoists `TEST_DATABASE_URL` into `DATABASE_URL` before test-module imports (previously static `import { db } from '@/lib/db'` hoisted above the assignment and bound to the development database), `scripts/preflight.mjs` passes `DATABASE_URL` to the integration step, the demo seed writes `BANK_TRANSFER` (the value allowed by the fee-ledger check constraint) so CI seeding succeeds, and `.github/workflows/playwright.yml` runs a disposable `postgres:16` service through `prisma migrate deploy`, `npm run preflight`, demo/role seeding, and `npx playwright test` on PRs to `main`/`master`.

Also landed in this phase:

- **Shift and holiday settings screens (`5c658bf`)**: `src/app/(app)/settings/shifts/page.tsx` and `src/app/(app)/settings/holidays/page.tsx` (with `actions.tsx`) give `SUPER_ADMIN`, `COMPANY_ADMIN`, and `HR` browser UIs to create, edit, and manage shifts and holidays.
- **Bulk shift assignment (`5c658bf`)**: `POST /api/shift-assignments` verifies shift and employee scope inside `db.$transaction`, closes prior open assignments by setting `effectiveTo` (never deleting history), and skips employees already on that shift.
- **`todayInKolkata` timezone fix (`5c658bf`)**: `todayInKolkata()` in `src/lib/shifts/format.ts` uses `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })` so shift-assignment forms default to the current IST date.
- **Cold preflight runner (`30f8293`)**: `scripts/preflight.mjs` deletes `.next/types` and `tsconfig.tsbuildinfo` before running `next typegen`, `tsc --noEmit`, `eslint .`, and the test suites, writing the full transcript to `preflight.log`.

## 6. Known open items, in priority order

1. **Human UI walkthrough of shift, attendance, leave, and payroll screens**: the only remaining manual sign-off item. The Playwright suite now covers public/auth routing, RBAC scoping, and the week-off settings screen, but a human still needs to walk attendance, leave, payroll, and shift screens end to end against a seeded database after the `/settings` shift and holiday screens landed.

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

Run cold preflight gates (typegen, `tsc --noEmit`, `eslint .`, unit tests, and the integration suites when `TEST_DATABASE_URL` is set):
```powershell
$env:TEST_DATABASE_URL = "<test url>"
npm run preflight
```
`tests/vitest.setup.ts` copies `TEST_DATABASE_URL` into `DATABASE_URL` before test modules import `@/lib/db`, so Vitest no longer needs `DATABASE_URL` exported separately.

Run standard individual quality commands (from `AGENTS.md` and `docs/DEVELOPER-HANDOVER.md`):
```powershell
npx prisma validate
npx tsc --noEmit
npx eslint .
npx next build
```

Run integration suites against the isolated test database (`unihr_test` / `unihr_tester`). `prisma migrate deploy` still reads `DATABASE_URL` (not `TEST_DATABASE_URL`), so set both while migrating; Vitest itself only needs `TEST_DATABASE_URL`:
```powershell
Copy-Item .env.test.example .env.test   # once, then fill in real values
$env:DATABASE_URL      = "<test url>"
$env:TEST_DATABASE_URL = "<test url>"
npx prisma migrate deploy
npx vitest run tests/integration
```

Run the Playwright browser suite (starts the dev server on port 3001; expects the seeded role accounts below and a reachable database):
```powershell
npx playwright install --with-deps chromium
npm run test:e2e
```

Role accounts for login verification at `http://localhost:3001/login` (shared password `UniHR@2026`):
`superadmin@unihr.test`, `cadmin@unihr.test`, `hr.alpha@unihr.test`, `hr.beta@unihr.test`, `hr.ybw@unihr.test`, `manager@unihr.test`, `employee@unihr.test`, `employee2@unihr.test`, `student@unihr.test`.

## 8. Where things live

- `src/app/(app)/` — 23 role-protected App Router pages (dashboard, employees, companies, attendance, leaves, payroll, work-reports, recruitment, performance, settings, institute, audit).
- `src/app/api/` — 55 Route Handlers wrapped in `requireAuth()` and `handle()`.
- `src/lib/` — Domain logic and helpers (`api-auth.ts`, `page-guard.ts`, `constants.ts`, `payroll/`, `attendance/`, `calendar/`, `leave/`, `shifts/`, `institute/`).
- `prisma/` — `schema.prisma`, `seed.ts` (triple-guarded demo seed), and 17 migration directories under `prisma/migrations/`.
- `tests/` — Unit tests under `tests/app/` and `tests/lib/` (76 files, 501 tests; `tests/unit/` does not exist) and fail-closed PostgreSQL integration tests under `tests/integration/` (10 files, 64 tests).
- `e2e/` — Playwright browser suite (4 files, 9 tests) with the `auth.setup.ts` role-login project, driven by `playwright.config.ts` and `.github/workflows/playwright.yml`.
- `scripts/` — Operational tooling (`preflight.mjs`, `seed-role-accounts.ts`, `check-role-logins.ts`, `tests/fixtures.mjs`, `tests/gate-test-db.mjs`).
- `docs/` — Project documentation (`ROADMAP.md`, `DEVELOPER-HANDOVER.md`, `PROJECT-STATE.md`, `ui/UI-GUIDELINES.md`, `archive/`).
