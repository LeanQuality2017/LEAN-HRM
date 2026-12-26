# Employees (E01–E08) & Lifecycle

**Last verified revision:** `feat/demo02-tut08` + OPT-01E (`ARCH-02`) (2026-12-26).

## Purpose
Manages employee registration, multi-step drafts, login activation invitations, directory search/exports, personal/contact/address profiles, education/experience, employment assignments, probation, resignation, exit clearance, rejoin chains, and centralized owner exclusions.

## Key Entry Points
- **Domain (`src/lib/employees/`):** `owner-eligibility.ts` (`EXCLUDE_OWNER_EMPLOYEE_WHERE`, `isOwnerRole`, `isEmployeeSubjectRole`), `registration.ts`, `activation.ts`, `directory.ts`, `directory-policy.ts`, `directory-export.ts`, `employment-policy.ts`, `employment-service.ts`, `education-experience-policy.ts`, `education-experience-service.ts`, `profile-policy.ts`, `profile-completion.ts`, `quick-profile.ts`, `lifecycle-policy.ts`, `lifecycle-service.ts`.
- **Pages (`src/app/(app)/employees/`):** `page.tsx` (directory), `register/`, `[id]/`, `activation-requests/`, `lifecycle/`.
- **APIs (`src/app/api/`):** `employees/route.ts`, `employees/{directory,export,managers}/route.ts`, `employees/[id]/{profile,profile/correct,quick-profile,history,photo,education,work-experience,employment,employment/managers,employment/probation,employment/transfer}/route.ts`, `employees/[id]/lifecycle/{route,probation,resignations,exits,disable-login,rejoin}`, `employee-drafts/**`, `activation-requests/**`, `activation-invitations/**`, `profile-change-requests/**`, `lifecycle/queue/route.ts`.

## Dependencies
- `Employee.userId` is unique (`1:1` optional link on `User`). Employment links live in `EmployeeCompanyAssignment` (`@@unique([employeeId, companyId])`, `isPrimary`, `isActive`).
- Scoped via `getAdministeredCompanyIds` / `assertCompanyInScope` from `src/lib/api-auth.ts`.
- Deletion of `Employee` rows is forbidden (cascade destroys attendance/leave/payroll history; restrict blocks ledger/settlement/asset/training rows).

## Business Rules & Permissions
- **Registration & activation:** Only `SUPER_ADMIN` owns `/employees/register`, drafts, activation invitations, and account provisioning (`POST /api/users`). `HR`/`COMPANY_ADMIN` create unprovisioned profiles and submit activation requests.
- **Owner exclusion (SA-03/SA-03.1):** Every employee list, headcount, manager picker, asset/training assignable list, payroll/leave population, and lifecycle target query excludes `SUPER_ADMIN` via `EXCLUDE_OWNER_EMPLOYEE_WHERE` — protecting both independent and legacy-linked owners.
- **Self-edit protection:** Owners cannot edit their own `baseSalary` (`403`) or be targets of probation, resignation, exit, F&F, or performance review requests (`403`).
- **Lifecycle:** HR/Company Admin recommend probation confirmation/extension and review resignations; `SUPER_ADMIN` holds final approval and manual login disable. Rejoining links `previousEmployeeId` without reusing old `employeeCode`/`email`.
- **Shared staff:** One `Employee` with multiple `EmployeeCompanyAssignment` rows; deduplicated in consolidated Owner Dashboard headcount.

## Important Tests
- `tests/integration/e02a-account-auth.test.ts`, `tests/integration/e07-lifecycle-management.test.ts`, `tests/integration/sa03-owner-exclusions.test.ts`, `tests/integration/opt01e-employee-architecture.test.ts`
- `tests/lib/employees/{directory-e08,education-experience-e04,employment-e03,profile-e02d,quick-profile,registration}.test.ts`
- `e2e/e02c-employee-registration.spec.ts`, `e2e/sa03-owner-exclusions.spec.ts`, `e2e/phase5-employees.spec.ts`

## Pending Decisions
- `applyDueEmploymentChanges` (`employment-service.ts`) and `applyDueExitChanges` (`lifecycle-service.ts`) are manual runners, not wired to an automatic cron scheduler.
- E06 hold / E05 removal remain per prior owner tracker decisions.
