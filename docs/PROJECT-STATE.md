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

Verified live filesystem counts on branch `feat/opt03-security-privacy` (base `origin/main @ df18f48`, PR #61 merged; 2026-12-29):

- **Runtime requirement**: Node.js `>=24.0.0` (`.nvmrc`, `package.json` `engines`, `Dockerfile`, CI).
- **Migrations**: `59` migration directories (`prisma/migrations`), plus `migration_lock.toml`.
- **App pages**: `44` `page.tsx` files under `src/app/(app)`.
- **API routes**: `227` `route.ts` files under `src/app/api` (`339` methods in `authz-matrix-manifest`).
- **Unit test files**: `187` files under `tests/` (excluding `tests/integration/`).
- **Integration test files**: `91` files under `tests/integration/`.
- **Playwright E2E files**: `62` `.spec.ts` files + `6` support/setup files (`auth.setup.ts`, `fixtures.ts`, `global.setup.ts`, `role-auth.ts`, `test-env.ts`, `warmup.setup.ts`) = `68` files total.
- **Latest verified full-suite baseline (`OPT-03C`, `feat/opt03-security-privacy` on `df18f48`)**: Vitest `278/278` files (`1,717/1,717` tests PASS); uninterrupted Playwright `185/185` passed (`0` failed, `0` skipped, `0` flaky, `28.0m`, fresh `playwright-report/report.json`); `next build` `113/113` dynamic routes; Docker `builder`/`runner`/healthcheck PASS.

*Historical checkpoint (preserved from `feat/institute-production-readiness`, base `origin/main@dfa75d4`):*
- Migrations: `20` · App pages: `26` · API routes: `69` · Unit tests: `92` files / `583` tests · Integration tests: `15` files / `99` tests · Playwright: `18` `.spec.ts` + `auth.setup.ts` (`60/60` passed).

## 5. What has been built in this phase, and why

Completed P7 Operations Ledger UI phases (Phases 1–9, `docs/ui/DESIGN.md` locked at `2f15b9c`):

1. **Shell & Dashboard (Phases 1–2, `48e9f27`, `ecb9b1e`, `0a7aef6`)**: Operations Ledger app shell, login polish, role-aware dashboard action queue, and deterministic shell E2E coverage.
2. **`WO-UI-REG` — Attendance & Regularisation (Phase 3, `eb4f1a2`, `4f2c54b`) — DONE**: Ruled attendance ledger, employee regularisation modal, and manager/HR approval workflow.
3. **Leaves & Employees (Phases 4–5, `da5f100`, `aac80dc`)**: Leave balance ledger, labelled approval actions, employee ledger with Decimal salary display, and labelled Edit/Add dialogs.
4. **`WO-UI-SHIFTS` — Settings Trio (Phase 6, `9b3ba26`, building on `5c658bf`) — DONE**: Ledger polish across shifts, holidays, and week-off settings screens.
5. **Payroll & Institute (Phases 7–8, `fef34e5`, `e0dd1e8`)**: Payroll run/payslip ledger polish and Institute ledger polish across students, courses, fees, placements, and assessments.
6. **Remaining Modules (Phase 9, `0d94a87`)**: Ledger polish across work reports, announcements, recruitment, performance, companies (`isActive`-only toggle preserved), audit log, and profile.
7. **Super-Admin Account & Password Control (`feat/superadmin-account-control`)**: Restricted login account provisioning (`POST /api/users`), password resets (`POST /api/users/reset-password`, `POST /api/auth/change-password`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`), and the dedicated `/accounts` Operations Ledger UI strictly to `SUPER_ADMIN`. Employee creation by `HR`/`COMPANY_ADMIN` creates unprovisioned profiles (`passwordHash: ''`, `isActive: false`) without password fields; self-service password change/reset UI was removed from `/profile` and `/login`. Password resets atomically increment `User.tokenVersion` (`20261203170000_add_user_token_version`), immediately revoking all existing sessions for the target user across protected APIs and pages without affecting other users or exposing `tokenVersion` in the client session.
8. **Employee Documents UI & Secure Download (`feat/employee-documents-ui`)**: Added Operations Ledger employee document list and upload UI (`src/components/employee-documents.tsx`) reusing `GET /api/documents` (now omitting `fileKey` from list responses) and `POST /api/documents/presign`, plus secure document-ID-based retrieval via `GET /api/documents/[id]/download` (`src/lib/documents/access.ts`, `src/lib/s3.ts`, local signed mock storage in `src/lib/documents/mock-storage.ts` + `PUT /api/documents/mock-upload` for dev/CI/Playwright without S3 credentials). Enforces `assertDocumentReadable`, `MAX_DOCUMENT_SIZE`, MIME allowlist, sanitized `Content-Disposition` (`inline` for safe PDF/image types, `attachment` for others), `Cache-Control: private, no-store, max-age=0`, `X-Content-Type-Options: nosniff`, and `DOCUMENT_DOWNLOAD` audit logging without recording `fileKey` or signed URLs. Wired into `/employees` and `/profile` with per-row `View` / `Download` actions. Verified with `npm run preflight` (80 unit files / 530 tests, 13 integration files / 82 tests), `npx prisma validate`, `npm run build`, and `45/45` Playwright E2E tests (`ENABLE_DEMO_MODULES=true`).
9. **Super-Admin Announcement Edit & Archive (`feat/announcement-edit-archive`)**: Added `SUPER_ADMIN`-only announcement editing (`PATCH /api/announcements/[id]`) and archiving (`POST /api/announcements/[id]/archive`) with additive Prisma migration (`20261204133000_add_announcement_archive` adding `updatedAt`, `archivedAt`, `archivedById`, and `@@index([archivedAt, createdAt])`). Preserves archived records and writes `ANNOUNCEMENT_UPDATE` / `ANNOUNCEMENT_ARCHIVE` audit events inside `db.$transaction()`, hides archived announcements (`archivedAt: null`) from `GET /api/announcements`, `/announcements`, and `/dashboard` feeds, and renders labelled `Edit` / `Archive` dialogs in `src/app/(app)/announcements/row-actions.tsx` strictly for `SUPER_ADMIN`. Verified with `npm run preflight` (80 unit files / 530 tests, 14 integration files / 87 tests), `npx prisma validate`, `npm run build`, and `48/48` Playwright E2E tests (`ENABLE_DEMO_MODULES=true`).
10. **Payroll Production Enablement Gate (`feat/payroll-production-readiness`)**: Audited payroll company scoping (`PayrollRun.companyId`, `CompanyPayRule`, `getScopedCompanyIds`, `assertCompanyInScope`), role permissions (`SUPER_ADMIN`/`COMPANY_ADMIN` admin actions, `SUPER_ADMIN` step-up for `PAID`, paid-payslip-only for `HR`/`MANAGER`/`EMPLOYEE`), `Prisma.Decimal` + `serializeMoney()`, audit trail, and confirmed zero external bank transfer, PF ECR, or Form 24Q code paths. Closed production-gate consistency gaps by adding `isPayrollEnabled()` fail-closed checks to `/api/payroll/[id]/exceptions`, `/api/payroll/[id]/revert`, and `/api/payroll/adjustments/[id]`, and added explicit production opt-in `ENABLE_PAYROLL="true"` in `src/lib/feature-gates.ts` (default OFF in production; `ENABLE_DEMO_MODULES` ignored in production; `ENABLE_INSTITUTE` untouched). Verified with `npm run preflight` (81 unit files / 535 tests including `tests/app/api/payroll-production-gate.test.ts`, 14 integration files / 87 tests), `npx prisma validate`, `npm run build`, and `48/48` Playwright E2E tests (`ENABLE_DEMO_MODULES=true`).
11. **Full & Final Settlement (`feat/full-and-final-settlement`)**: Added additive `FullAndFinalCase` and `FullAndFinalLineItem` models (`20261204160000_add_full_and_final_settlement`), scoped APIs (`/api/payroll/settlement/**`), and Operations Ledger UI (`/payroll/settlement`, `/payroll/settlement/[id]`) inside the existing `ENABLE_PAYROLL` gate. Scoped `HR` prepares cases for in-scope employees without receiving or viewing any salary/settlement amounts or F&F audit entries; `SUPER_ADMIN` computes final-period salary via the existing `computePayslip` engine (shared attendance/TDS loaders in `src/lib/payroll/inputs.ts`), enters manual `Prisma.Decimal` line items with direction/category/reason validation, reviews exit-month `PayrollRun` overlaps (preventing double payment and blocking approval/payment on unreviewed or replacement runs), approves, records external payment with password step-up, and downloads PAID-only statements for manual delivery. Verified with `npm run preflight` (90 unit files / 579 tests, 15 integration files / 96 tests including `tests/integration/full-and-final-settlement.test.ts`), `npx prisma validate`, `npm run build`, and `56/56` Playwright E2E tests (`ENABLE_DEMO_MODULES=true`, including `e2e/full-and-final-settlement.spec.ts` and `390px` layout checks).
12. **Institute Production Readiness (`feat/institute-production-readiness`)**: Audited `isInstituteEnabled()`, module navigation, all 5 `/institute/*` pages, all Institute APIs, role/company scoping (`getInstituteScope`, `getOptionalInstituteScope`, `assertRecordInInstituteScope`), and student login rejection. Hardened `DELETE /api/fees`, `GET /api/documents` (`ownerType=STUDENT`), `POST /api/documents/presign` (`ownerType=STUDENT`), and `assertDocumentReadable` (`ownerType=STUDENT`) to fail closed (`403`) when `isInstituteEnabled()` is false, and documented `ENABLE_INSTITUTE="true"` (OFF by default) in `.env.example`. Added `tests/app/api/institute-production-gate.test.ts` and Institute HR (`hr.ybw@unihr.test`) / role-denial / `390px` E2E checks in `e2e/auth.setup.ts` and `e2e/phase8-institute.spec.ts`. Verified with `npm run preflight` (92 unit files / 583 tests, 15 integration files / 99 tests), `npx prisma validate`, `npm run build`, and `60/60` Playwright E2E tests (`ENABLE_DEMO_MODULES=true`).

## 6. Known open items, in priority order

1. **Human UI walkthrough by owner (NOT DONE)**: Manual end-to-end verification by the owner across HR (`hr.alpha`), employee, and manager accounts has not happened yet.
2. **Tracked item — `PayrollRunData` / `PayrollRowActions` `Number()` prop contract**: `src/app/(app)/payroll/page.tsx` still passes `Number()`-coerced numeric props to `PayrollRunData` / `PayrollRowActions` (tracked for follow-up cleanup).
3. **Skill churn in local tree (uncommitted, owner decision pending)**: Local working-tree deletions/modifications under `my-ai-skills/**`, `skills-lock.json`, and untracked `.agents/skills/improve-ui/` remain uncommitted pending owner decision.
4. **Owner decision (locked) — Student portal login removed**: Students have NO portal login. Institute HR adds and manages student records in `/institute/students` (office-use only). Existing `STUDENT` `User` rows stay in the DB but are rejected at `authorize()` with generic invalid-credentials behaviour.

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

- `src/app/(app)/` — `44` role-protected App Router pages (dashboard, employees, companies, attendance, leaves, payroll, work-reports, recruitment, performance, settings, institute, audit, company-mail, accounts, profile).
- `src/app/api/` — `222` Route Handlers wrapped in `requireAuth()` and `handle()`.
- `src/lib/` — Domain logic and helpers (`api-auth.ts`, `page-guard.ts`, `constants.ts`, `payroll/`, `attendance/`, `calendar/`, `leave/`, `shifts/`, `institute/`, `company-mail/`, `security/`, `documents/`).
- `prisma/` — `schema.prisma`, `seed.ts` (triple-guarded demo seed), and `56` migration directories under `prisma/migrations/`.
- `tests/` — Unit tests under `tests/app/` and `tests/lib/` (`185` files) and fail-closed PostgreSQL integration tests under `tests/integration/` (`87` files).
- `e2e/` — Playwright browser suite (`59` `.spec.ts` files + `3` setup files = `62` files), driven by `playwright.config.ts` and `.github/workflows/playwright.yml`.
- `scripts/` — Operational tooling (`preflight.mjs`, `seed-role-accounts.ts`, `check-role-logins.ts`, `tests/fixtures.mjs`, `tests/gate-test-db.mjs`).
- `docs/` — Project documentation (`ROADMAP.md`, `DEVELOPER-HANDOVER.md`, `PROJECT-STATE.md`, `OPT-03-FINDINGS-TRACKER.md`, `ui/UI-GUIDELINES.md`, `archive/`).
