# Auth, Authorization & Owner Identity

**Last verified revision:** `feat/super-admin-owner @ 2d29476` + SA-02–SA-05 (2026-12-24).

## Purpose
Centralizes authentication, JWT session validation, role/tenant authorization, `SUPER_ADMIN` independent owner accounts, password reconfirmation/step-up, rate limiting, and personalized display names/greetings.

## Key Entry Points
- **NextAuth & hashing:** `src/lib/auth.ts` (JWT credentials, `STAFF_ROLES`, `tokenVersion` revocation), `src/lib/password.ts` (salted `scrypt`).
- **API guards:** `src/lib/api-auth.ts` — `getAuth()`, `requireAuth(roles)`, `handle()`, `ApiError`, `getAdministeredCompanyIds()`, `getEmployedCompanyIds()`, `getScopedCompanyIds()`, `assertCompanyInScope()`, `verifySuperadminStepUp()`, `reconfirmSuperadminPassword()`.
- **Page & middleware guards:** `src/lib/page-auth.ts` (`requirePageAuth`), `src/lib/page-guard.ts` (`checkPageAccess`), `src/proxy.ts` (CSP nonce, auth redirects, `mustChangePassword` gate; `SUPER_ADMIN` lands on `/dashboard`).
- **Navigation & gates:** `src/lib/nav.ts`, `src/lib/constants.ts` (`ROLES`, `AUDIT_ACTIONS`), `src/lib/feature-gates.ts`.
- **Account APIs:** `POST /api/users/super-admins`, `PATCH /api/users/[id]/status`, `POST /api/users`, `POST /api/users/reset-password`, `/api/auth/{change-password,forgot-password,reset-password,clear-session}`.
- **Account UI:** `src/app/(app)/accounts/*`, `src/app/(app)/profile/*`, `src/app/change-password/page.tsx`, `src/app/login/page.tsx`.
- **Personalization:** `src/lib/display-name.ts` (`resolveDisplayName`), `src/lib/greeting.ts` (`getTimeZoneGreeting`).

## Dependencies
- Reads live `User` (`isActive`, `role`, `tokenVersion`, `mustChangePassword`, `email`) and optional `Employee` (`id`, `firstName`, `preferredName`) from `src/lib/db.ts`.
- Logs sanitized security events via `src/lib/audit.ts` and rate-limits via `src/lib/rate-limit.ts` (`LoginRateLimit` table).

## Business Rules & Permissions
- **Roles:** `SUPER_ADMIN`, `COMPANY_ADMIN`, `HR`, `EMPLOYEE`. Student portal login is permanently disabled.
- **Independent owners:** `POST /api/users/super-admins` creates `User`-only `SUPER_ADMIN` (`employeeId = null`, `mustChangePassword = true`). Duplicate emails return `409`. Employee provisioning (`POST /api/users`) and employee APIs (`POST/PATCH /api/employees`) block escalating to `SUPER_ADMIN` (`403`).
- **Last-active owner guard:** `PATCH /api/users/[id]/status` acquires a globally ordered `FOR UPDATE` lock (`WHERE "id" = $1 OR ("role" = 'SUPER_ADMIN' AND "isActive" = true) ORDER BY "id" ASC FOR UPDATE`), blocks self-disable (`403`), prevents disabling the last active `SUPER_ADMIN` (`409`), bumps `tokenVersion` on disable, and audits `USER_DEACTIVATE`/`USER_ACTIVATE` only when claimed.
- **Step-up / reconfirmation:** Required for owner creation, account enable/disable, and F&F payment. Failures increment rate limit and log `STEP_UP_FAILURE`.
- **Display name priority:** Preferred Name → Registered First Name → first meaningful word of Account Name → safe email prefix → `'User'`. Official names remain untouched in audit, payroll, documents, and directories.

## Important Tests
- `tests/integration/authz-matrix.test.ts` + `tests/lib/authz-matrix-manifest.test.ts` (all `216` routes / `328` methods)
- `tests/integration/sa02-super-admin-owner.test.ts`, `tests/lib/sa02-last-active-guard.test.ts`, `tests/integration/sa03-1-closure.test.ts`
- `tests/lib/display-name.test.ts`, `tests/lib/greeting.test.ts`, `tests/integration/sa04-1-display-name.test.ts`
- `e2e/sa02-super-admin-owner.spec.ts`, `e2e/sa04-1-display-name.spec.ts`

## Pending Decisions & Docs
- `docs/SA-02-OWNER-TRANSITION-AND-MAIL.md` documents non-destructive cutover for legacy `DEMO-GRP-001` (no deletion; disable only after clean independent owner verified and approved).
- No session-list/revocation or notification-preferences UI exists yet (`SA-01` E24).
