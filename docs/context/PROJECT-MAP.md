# UniHR / LEAN CUBE — Project Map

**Last verified revision:** `feat/super-admin-owner @ 2d29476` (with uncommitted SA-02–SA-05 working tree, 2026-12-24).
**Counts verified:** `55` Prisma migrations · `44` app pages (`src/app/(app)/**/page.tsx`) · `216` API routes (`src/app/api/**/route.ts`) · `244` Vitest files · `54` Playwright specs.

## Stack
- Next.js 16.4.5 (App Router, Turbopack), React 19, TypeScript strict, Tailwind CSS v4 (`@theme inline` in `src/app/globals.css`), shadcn/ui (`src/components/ui/`), Recharts 2.15.4.
- PostgreSQL 16, Prisma 6.19.3, NextAuth v4 (JWT credentials, salted scrypt in `src/lib/password.ts`), Zod v4.
- Isolated DBs: `unihr_demo:5434` (live demo, port `3001`) · `unihr_test:5433` (`unihr_tester`, automated tests, Playwright port `3002`) · `unihr:5432` (untouched dev).

## Three Group Companies
- `LQS` — LeanQuality Solutions India Pvt. Ltd. (`NORMAL`, Sunday off)
- `LKE` — Lean K (KEI) Services (I) Pvt. Ltd. (`NORMAL`, Sunday off)
- `YBW` — Ybroworlld Placement Institute (`INSTITUTE`, Sunday off)

## Core Invariants (Always Enforce)
- **Scope separation:** `UserCompanyScope` (`getAdministeredCompanyIds`) grants administration; `EmployeeCompanyAssignment` (`getEmployedCompanyIds`) represents employment only. `null` = explicit `SUPER_ADMIN` group scope; `[]` = no access.
- **Owner identity:** `SUPER_ADMIN` is an independent business owner (`employeeId = null` for new owners) excluded from employee operations via `src/lib/employees/owner-eligibility.ts`.
- **Money & days:** `Prisma.Decimal` only (never `Number`/`parseFloat` for money); serialize via `serializeMoney()`. Leave days are `Decimal(6,2)`.
- **Security:** `requireAuth()` + `handle()` on every API route; `checkPageAccess()`/`requirePageAuth()` on pages; statuses from `src/lib/constants.ts`; no `prisma db push`, `any`, `@ts-ignore`, or `eslint-disable`.
- **Feature gates:** `src/lib/feature-gates.ts` keeps `ENABLE_PAYROLL`, `ENABLE_INSTITUTE`, and `ENABLE_COMPANY_MAIL` OFF by default in production.

## Context Index (`docs/context/`)
Read `PROJECT-MAP.md` + `CURRENT-TASK.md` first, then load **only** the relevant module file:
| File | Covers | Key `src/lib/` & routes |
| --- | --- | --- |
| `CURRENT-TASK.md` | Active branch, SA-02–SA-05 checkpoint, next step | `docs/HRMS-TRACKER.md` |
| `AUTH.md` | Auth, RBAC, scope, owner accounts, step-up, display names | `api-auth.ts`, `auth.ts`, `page-guard.ts`, `display-name.ts`, `greeting.ts` |
| `EMPLOYEES.md` | E01–E08 registration, activation, profile, lifecycle, owner exclusions | `src/lib/employees/*`, `/employees/*`, `/api/employees/*` |
| `LEAVE-ATTENDANCE.md` | Shifts, calendar, punches, regularisation, leave accrual/sandwich | `src/lib/attendance/*`, `src/lib/calendar/*`, `src/lib/leave/*` |
| `PAYROLL.md` | Payroll engine, SalaryZone, structures, F&F, CA-gated K1–K10 | `src/lib/payroll/*`, `src/lib/settlement/*` |
| `INSTITUTE.md` | Students, courses, batches, fees, assessments, placements (YBW) | `src/lib/institute/*`, `/institute/*` |
| `COMPANY-MAIL.md` | Zoho OAuth, SA-05 owner support, sync lease, background refresh | `src/lib/company-mail/*`, `src/instrumentation.ts` |
| `TUTORIALS.md` | Spotlight tours, Explore/Practice missions, onboarding | `src/lib/tutorial/*`, `src/components/tutorial/*` |
| `OPERATIONS.md` | Owner dashboard, recruitment, performance, assets, training, announcements, audit, documents | `src/lib/dashboard/*`, `assets/*`, `training/*`, `announcements/*`, `documents/*` |

## Canonical Authority Order
1. Owner-approved decisions (`docs/HRMS-TRACKER.md`, `docs/PAYROLL-DECISIONS.md`)
2. `AGENTS.md` (mandatory guardrails)
3. `.agents/rules/ENGINEERING_PLAYBOOK.md` & `.agents/rules/PROJECT_SKILLS.md`
4. Verified live source code, `prisma/schema.prisma`, and test results (summaries are navigation aids only).

## Standard Verification Gates
- `npx prisma validate` · `npx tsc --noEmit` · `npx eslint .` (or targeted) · `npx vitest run` (requires `TEST_DATABASE_URL` → `unihr_test:5433`, `EMAIL_ENABLED=false`) · isolated `npx next build` · Playwright (`e2e/`).
