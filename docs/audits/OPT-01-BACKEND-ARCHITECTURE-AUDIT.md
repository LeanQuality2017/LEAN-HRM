# OPT-01A — LEAN CUBE HRMS Backend Quality & Architecture Audit

**Date:** 2026-12-26
**Worktree:** `C:\Users\nithi\unihr-worktrees\sa-08-owner-integration` (`feat/demo02-tut08`, read-only audit)
**Mode:** Read-only swarm audit (zero source/test edits, zero DB writes, zero builds/tests executed)

---

## 1. Executive Summary

- **Total confirmed findings:** **15** (`0` P0, **5** P1, **9** P2, **1** P3)
- **Rejected / deferred findings:** **1** (`API-05` — intentional M2M payload compatibility + stylistic `NextResponse.json` vs `Response.json`)
- **Recommended first correction:** Start `OPT-01` with the **P1 concurrency & timezone integrity fixes (`LOGIC-01`, `LOGIC-02`, `LOGIC-03`)** paired with **low-risk validation/error-handling quick wins (`API-01`, `API-02`)**, followed by **`ARCH-01`** (`payroll/route.ts` extraction) and **`ARCH-02`** (`employees` PATCH orchestration extraction).

---

## 2. Skills Applied & Agent Responsibilities

| Role | Member | Skills Applied | Scope |
| --- | --- | --- | --- |
| **Coordinator** | `coordinator` | `SK-01` routing, `AGENTS.md`, `ENGINEERING_PLAYBOOK.md` | Scoped swarm, prevented duplicate scans, consolidated deliverables |
| **Worker 1** | `arch-auditor` | `architecture-patterns`, `nodejs-backend-patterns` | Route/service/domain separation, oversized handlers, coupling |
| **Worker 2** | `logic-auditor` | `systematic-debugging`, `nodejs-backend-patterns` | Business logic consistency, status transitions, transaction locks |
| **Worker 3** | `api-auditor` | `api-and-interface-design`, `architecture-patterns` | Input validation, HTTP status codes, logging hygiene, pagination |
| **Independent Verifier** | `verifier` | `verification-before-completion`, `systematic-debugging` | Validated all 17 raw findings against live source & approved rules |

---

## 3. Confirmed Findings (Module-Wise)

### Attendance & Leave

- **LOGIC-01 [P1] — Late-punch resolution lacks atomic `PENDING` claim inside `$transaction`**
  - **File:** `src/app/api/attendance/late-punches/[id]/resolve/route.ts:36,54-62,148-177`
  - **Evidence:** `queueItem.status !== 'PENDING'` is checked outside `$transaction` (`:36`); `REJECT` (`:54-62`) and `APPROVE` (`:148-177`) update `latePunchQueue` by `{ where: { id } }` without `status: 'PENDING'`, and `APPROVE` unconditionally creates a `PayrollAdjustment` (`type: 'ADDITION'`).
  - **Impact:** Concurrent `APPROVE` requests can double-credit salary via duplicate `PayrollAdjustment` rows; concurrent `APPROVE`+`REJECT` can create an adjustment on a `REJECTED` item.
  - **Minimal correction:** Wrap `REJECT` and `APPROVE` in `$transaction` using `tx.latePunchQueue.updateMany({ where: { id, status: 'PENDING' }, data: ... })` and throw `409` when `count === 0`.
  - **Regression risk:** Low.
  - **Required verification:** Concurrency test firing parallel `APPROVE`+`APPROVE` and `APPROVE`+`REJECT` on the same `PENDING` item.

- **LOGIC-02 [P1] — Attendance regularisation review lacks atomic `PENDING` claim**
  - **File:** `src/app/api/attendance/regularisation/[id]/route.ts:95,253-284`
  - **Evidence:** `reg.status !== 'PENDING'` is checked outside `$transaction` (`:95`); inside `$transaction`, `APPROVE` (`:253-262`) and `REJECT` (`:277-284`) call `tx.attendanceRegularisation.update({ where: { id } })` without guarding `status: 'PENDING'`.
  - **Impact:** Concurrent review requests can overwrite each other's decision, overwrite `Attendance`, and emit conflicting `AuditLog` entries.
  - **Minimal correction:** Atomically claim via `tx.attendanceRegularisation.updateMany({ where: { id, status: 'PENDING' }, data: ... })` and throw `409` if `count === 0` (matching `PATCH /api/leaves/[id]`).
  - **Regression risk:** Low.
  - **Required verification:** Concurrency test firing parallel `APPROVE` and `REJECT` on a `PENDING` regularisation.

- **LOGIC-03 [P1] — `POST /api/leaves` lacks advisory lock and uses server-local `setHours(0,0,0,0)`**
  - **File:** `src/app/api/leaves/route.ts:57-73,79-149`
  - **Evidence:** Unlike `PATCH /api/leaves/[id]` and `POST/PATCH /api/leaves/[id]/cancel`, `POST /api/leaves` runs `computeLeavePreview`, `assertCanApply`, and overlap `findFirst` inside `$transaction` without `pg_advisory_xact_lock`. Lines `57-73` use server-local `setHours(0,0,0,0)` for `start`, `end`, and `today`, while `:103` uses `normalizeDateKey` (`Asia/Kolkata`).
  - **Impact:** Parallel `POST /api/leaves` calls can bypass balance/overlap checks under `READ COMMITTED`; between 18:30–23:59 UTC (00:00–05:29 IST), a UTC server treats `today` as yesterday IST.
  - **Minimal correction:** Acquire `pg_advisory_xact_lock(hashtext('leave_emp_' + targetEmployeeId + '_' + leaveType.companyId))` inside `$transaction` and compute `today`/`start`/`end` via `normalizeDateKey` + `dateKeyToUtcDate` in company timezone.
  - **Regression risk:** Low.
  - **Required verification:** Parallel `POST /api/leaves` race test + UTC 18:30–23:59 IST boundary test.

- **LOGIC-05 [P2] — `PATCH /api/attendance` omits `lockPayrollRunForDate` and preserves stale `otMinutes`**
  - **File:** `src/app/api/attendance/route.ts:277,289-304`
  - **Evidence:** `PATCH /api/attendance?id=` calls `assertAttendanceNotLocked` (`:277`) without `lockPayrollRunForDate(tx, existing.companyId, existing.date)` (unlike `regularisation/[id]:142`). Explicit `body.status` overrides (`:289-304`) clear `lateMinutes`/`earlyExitMinutes`/`isLop` but do not reset `otMinutes` when marking `ABSENT`, `LOP`, `LEAVE`, `HOLIDAY`, or `WEEK_OFF`.
  - **Impact:** Manual attendance edits can race with payroll locking, and overriding `PRESENT`+OT to `ABSENT`/`LOP` leaves stale `otMinutes > 0`.
  - **Minimal correction:** Call `lockPayrollRunForDate` before `assertAttendanceNotLocked` in `PATCH /api/attendance`, and zero `nextOtMinutes` for non-working overrides.
  - **Regression risk:** Low.
  - **Required verification:** Integration test verifying `otMinutes` reset on `ABSENT`/`LOP` override and serialization against payroll lock.

- **ARCH-03 [P2] — Leave `APPROVED`/`REJECTED` review transaction inline in route**
  - **File:** `src/app/api/leaves/[id]/route.ts:104-559`
  - **Evidence:** `CANCELLED` delegates to `cancellation-runner.ts` (`:23`), whereas `APPROVED`/`REJECTED` embed advisory lock, `computeLeavePreview` drift check (`:204-260`), balance mutation, `Attendance` upsert loop, and audit inline.
  - **Impact:** Breaks `src/lib/leave/*-runner.ts` isolation and prevents runner-level testing of approvals.
  - **Minimal correction:** Extract `executeLeaveReviewTransition` to `src/lib/leave/review-runner.ts`.
  - **Regression risk:** Medium.
  - **Required verification:** `tsc`, leave Vitest suites, `l01*` Playwright specs.

- **ARCH-04 [P2] — Duplicated punch-to-classification persistence pipeline**
  - **File:** `src/app/api/attendance/sync/route.ts:38-353`, `src/app/api/attendance/route.ts:13-169`
  - **Evidence:** Both routes inline `resolveAttendanceCompanyId` → `resolveShiftForDate` → `getCompanyDayStatus` → `assertAttendanceNotLocked` → `classifyDay` → `attendance` upsert (`sync` adds `latePunchQueue` + `P2002` retry).
  - **Impact:** Classification-to-DB write mapping is duplicated across web and biometric entry points.
  - **Minimal correction:** Extract shared punch persistence helper to `src/lib/attendance/punch-service.ts`.
  - **Regression risk:** Low-Medium.
  - **Required verification:** `tsc`, attendance Vitest integration suites.

### Payroll & Adjustments

- **ARCH-01 [P1] — Oversized `payroll/route.ts` with drifted manual-line detection**
  - **File:** `src/app/api/payroll/route.ts:228-1840` (`:960`, `:1169-1178`, `:273,:839,:1644`)
  - **Evidence:** `POST` (`:228-771`) and `PATCH` (`:773-1840`) embed 1,612 lines of run generation, F&F exclusion, computation, dual `PayrollRun`/legacy `Payroll` transitions, legacy cross-company sync (`:1440-1472`), and `assertPaidStepUp` (`:729-771`). `PATCH` `LOCKED` calls `isManualPayrollLine(existingLine)` (`:960`), while `PROCESSED` (`:1169-1178`) re-parses `componentBreakdown` JSON inline; `toZonedParts` month-ended check is repeated 3× (`:273,:839,:1644`).
  - **Impact:** Untestable without HTTP and drifted manual-line detection between `LOCKED` and `PROCESSED`.
  - **Minimal correction:** Extract `generatePayrollRun`, `transitionPayrollRun`, `transitionLegacyPayroll`, and shared month-ended helper to `src/lib/payroll/run-service.ts`; reuse `isManualPayrollLine`.
  - **Regression risk:** Medium.
  - **Required verification:** `tsc`, payroll Vitest suites, `api-contract.test.ts`, `play01-payroll-visual.spec.ts`.

- **LOGIC-04 [P2] — Payroll adjustment deletion lacks atomic `PENDING` claim**
  - **File:** `src/app/api/payroll/adjustments/[id]/route.ts:40-67`
  - **Evidence:** `adjustment.status` and `appliedRun.status` are checked outside `$transaction` (`:40-53`); `tx.payrollAdjustment.update({ where: { id } })` (`:56`) does not guard `status: 'PENDING'`.
  - **Impact:** Concurrent adjustment drop and payroll run application can leave `PayrollAdjustment` `DROPPED` after its amount was included in a `PayrollLine`.
  - **Minimal correction:** Use `tx.payrollAdjustment.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'DROPPED', appliedRunId: null } })` inside `$transaction` (throwing `409` if `count === 0`).
  - **Regression risk:** Low.
  - **Required verification:** Integration test for `DELETE /api/payroll/adjustments/[id]` concurrent with adjustment application.

### Employees

- **ARCH-02 [P1] — Inline `PATCH` lock/transaction orchestration in two employee routes**
  - **File:** `src/app/api/employees/route.ts:271-840`, `src/app/api/employees/[id]/employment/route.ts:325-722`
  - **Evidence:** Despite `src/lib/employees/employment-service.ts` existing, both `PATCH` routes embed transaction/lock orchestration, assignment diffs, scope sync, and field-level guards inline (`570` and `397` lines).
  - **Impact:** Two routes mutate `Employee`/`EmployeeCompanyAssignment` with inline orchestration, risking drift in self-edit, partial-scope, and primary-sync invariants.
  - **Minimal correction:** Move `PATCH` orchestration into `src/lib/employees/employment-service.ts`.
  - **Regression risk:** Medium.
  - **Required verification:** `tsc`, employee Vitest suites, `e02*`/`e03*` Playwright specs.

### Cross-Cutting API Quality, Validation, Logging & Exports

- **API-01 [P2] — `handle()` does not map malformed JSON `SyntaxError` to `400`**
  - **File:** `src/lib/api-auth.ts:104-142`
  - **Evidence:** `handle()` maps `ApiError`, `ZodError`, and Prisma `P2002`/`P2025`/`P2003`, then falls through to `500 Internal server error`; `SyntaxError` from `await req.json()` is uncaught.
  - **Impact:** Malformed JSON payloads return `500` and log `[API Error]` instead of `400`.
  - **Minimal correction:** Map `err instanceof SyntaxError` in `handle()` to `Response.json({ error: 'Invalid JSON body' }, { status: 400 })`.
  - **Regression risk:** Low.
  - **Required verification:** Unit test in `tests/lib/api-auth-handle.test.ts` + malformed-JSON route check.

- **API-02 [P2] — Hand-parsed JSON / pre-validation property read**
  - **File:** `src/app/api/attendance/late-punches/[id]/resolve/route.ts:42-46`, `src/app/api/companies/route.ts:25-39`, `src/app/api/payroll/adjustments/[id]/route.ts:21-26`
  - **Evidence:** `late-punches/[id]/resolve` reads `rawJson.amount` before `validateBody()` (throws `TypeError` `500` on `null` body); the other two hand-parse JSON without `validateBody`/Zod.
  - **Impact:** Inconsistent validation errors and `500` on `null` body in `late-punches/[id]/resolve`.
  - **Minimal correction:** Replace manual checks with `validateBody(strictSchema, ...)` and enforce `amount` rejection inside the Zod schema.
  - **Regression risk:** Low.
  - **Required verification:** Integration tests for `null`/invalid/extra-key payloads returning `400`.

- **API-03 [P2] — Unredacted `console.error` / `console.warn` bypassing `redactErrorForLog`**
  - **File:** `src/app/api/attendance/route.ts:26,45`, `src/app/api/attendance/regularisation/route.ts:114`, `src/app/api/work-reports/route.ts:27`, `src/app/api/leaves/[id]/route.ts:544`, `src/app/api/payroll/route.ts:431,503,1581,1825`
  - **Evidence:** Direct `console.error(..., err)` / `console.warn(\`... ${emp.employeeCode} ...\`)` calls bypass `redactErrorForLog(err)` (`src/lib/log-safe.ts`).
  - **Impact:** Potential leakage of PII (employee codes, emails) or Prisma/SMTP error details in server logs.
  - **Minimal correction:** Wrap `err` with `redactErrorForLog(err)` and replace `emp.employeeCode` with `emp.id` in `console.warn`.
  - **Regression risk:** None.
  - **Required verification:** Grep `src/app/api/` for unredacted `console.*` + `tests/lib/log-safe.test.ts`.

- **API-04 [P2 / `OPT-02` Backlog] — Unbounded `GET` `findMany` endpoints**
  - **File:** `src/app/api/employees/route.ts:76`, `src/app/api/students/route.ts:74`, `src/app/api/fees/route.ts:57`
  - **Evidence:** Verified these `GET` `findMany` endpoints lack `parsePaginationParams`/`take:` and execute nested `include`s.
  - **Impact:** Unbounded query/payload growth as tenant records scale.
  - **Minimal correction:** Add `parsePaginationParams` or bounded `take` after auditing UI callers so `page`-omitted callers remain backward-compatible.
  - **Regression risk:** Medium.
  - **Required verification:** `tests/integration/api-contract.test.ts` + UI/Playwright list checks.

- **ARCH-05 [P2] — Multi-domain `export/[type]/route.ts`**
  - **File:** `src/app/api/export/[type]/route.ts:15-459`
  - **Evidence:** Single `GET` handler branches across 5 domains (attendance, payroll V2+legacy, students, fees, leaves), coupling feature gates, raw Prisma queries, and CSV formatting.
  - **Impact:** Cross-domain coupling on any export change.
  - **Minimal correction:** Extract per-domain exporters into a `src/lib/export/` registry.
  - **Regression risk:** Low.
  - **Required verification:** `tsc`, export Vitest tests.

- **ARCH-06 [P3] — Monolithic `src/lib/validation.ts` coupled to domain parser**
  - **File:** `src/lib/validation.ts:1-1399` (`:4-8`), `src/app/api/profile-change-requests/[id]/route.ts:30-34`
  - **Evidence:** 1,399-line schema file imports `@/lib/institute/money` while newer modules co-locate local Zod schemas.
  - **Impact:** Minor cross-domain coupling and split schema conventions.
  - **Minimal correction:** Keep `validateBody`/primitives in `validation.ts` and co-locate domain schemas only when touching those modules.
  - **Regression risk:** Low.
  - **Required verification:** `tsc`, `eslint`.

---

## 4. Rejected / Deferred Findings

- **API-05 (Rejected / Deferred):** `POST /api/attendance/sync` (`:346-351`) and `POST /api/internal/jobs/salary-effective-notifications` (`:19`) intentionally return flat M2M payloads (changing them breaks callers/contracts), and `NextResponse.json` vs `Response.json` in `src/app/api/dashboard/owner-financials/route.ts:32` is purely stylistic.

---

## 5. Existing Strengths (No Changes Needed)

- `212/216` API routes wrap handlers in `handle()` (`src/lib/api-auth.ts`); the 4 exceptions (`health`, `auth/[...nextauth]`, `auth/clear-session`, `internal/jobs/salary-effective-notifications`) are intentional.
- Zero Next.js HTTP/app imports (`next/server`, `@/app/`) inside `src/lib/`.
- Clean pure-domain vs `*-runner.ts` separation in `src/lib/leave/`, and clean modularization in `SA-02–SA-07` (`display-name.ts`, `greeting.ts`, `owner-queries.ts`, `company-mail/*` with `syncLockToken` leases and fail-closed domain policy).
- Strong transactional locking & state machines in Payroll (`payroll/[id]/{revert,exceptions}`, `settlement/[id]/{status,compute-salary}`), Institute (`fees/*`, `placements/*`), Employees (`activation-requests`, `employment/transfer`, `lifecycle/*`), and Recruitment (`applications/route.ts`).
- `tests/lib/authz-matrix-manifest.test.ts` (`216` routes / `328` methods) and `tests/integration/api-contract.test.ts` provide strong contract & RBAC regression coverage.

---

## 6. Prioritized Correction Queue (`OPT-01` Implementation Batches)

1. **Batch 1 (`OPT-01.1` — P1 Concurrency & Timezone Integrity):** `LOGIC-01`, `LOGIC-02`, `LOGIC-03` (atomic `updateMany` `PENDING` claims, `POST /api/leaves` advisory lock + company-timezone dates) + targeted concurrency/boundary tests.
2. **Batch 2 (`OPT-01.2` — P2 Quick-Win Validation, Errors & Logging):** `API-01`, `API-02`, `API-03`, `LOGIC-04`, `LOGIC-05` (`SyntaxError` -> `400`, Zod validation cleanup, `redactErrorForLog`, adjustment `PENDING` claim, `PATCH /api/attendance` lock + `otMinutes` reset).
3. **Batch 3 (`OPT-01.3` — P1/P2 Service Extractions):** `ARCH-01` (`payroll/route.ts` -> `run-service.ts`), `ARCH-02` (`employees` PATCH -> `employment-service.ts`).
4. **Batch 4 (`OPT-01.4` — P2 Modularity):** `ARCH-03` (`leaves/[id]` -> `review-runner.ts`), `ARCH-04` (`attendance` -> `punch-service.ts`), `ARCH-05` (`export` registry).
5. **Deferred:** `API-04` -> `OPT-02` (Database & Performance Optimization); `ARCH-06` -> optional P3 cleanup.

---

## 7. Decisions Requiring Owner Approval

1. **Approve `OPT-01` Batch 1–4 execution order** (starting with Batch 1 `LOGIC-01`/`LOGIC-02`/`LOGIC-03` + Batch 2 `API-01`/`API-02`/`API-03`/`LOGIC-04`/`LOGIC-05`).
2. **Backward-compatibility policy for `API-04` (`OPT-02`):** Confirm whether `GET /api/employees`, `/api/students`, and `/api/fees` should default to bounded pagination (`page`/`pageSize`) or require explicit caller opt-in.
3. **Preserved deferred decisions:** `K1–K9` CA-gated payroll rules (`docs/PAYROLL-DECISIONS.md`), live Zoho/SMTP credentials (`ENABLE_COMPANY_MAIL=false`), and `DEMO-GRP-001` legacy cutover remain untouched until separate Owner sign-off.
