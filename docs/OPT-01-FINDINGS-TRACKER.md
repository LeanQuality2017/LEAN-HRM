# OPT-01 — Backend Quality & Architecture Findings Tracker

**Created:** 2026-12-26
**Source Audit:** [`docs/audits/OPT-01-BACKEND-ARCHITECTURE-AUDIT.md`](audits/OPT-01-BACKEND-ARCHITECTURE-AUDIT.md)
**Worktree:** `C:\Users\nithi\unihr-worktrees\sa-08-owner-integration` (`feat/demo02-tut08`)
**Execution Rule:** Process **ONE** batch at a time sequentially and **STOP** for Owner review between batches.

## Execution Queue

| Batch | Findings | Status |
| --- | --- | --- |
| **OPT-01B** | `LOGIC-01` .. `LOGIC-05` | **DONE + OPT-01B.1 VERIFIED** (2026-12-26) |
| **OPT-01C** | `API-01` .. `API-03` | **DONE + OPT-01C.1 VERIFIED** (2026-12-26) |
| **OPT-01D** | `ARCH-01` | **DONE** (2026-12-26) |
| **OPT-01E** | `ARCH-02` .. `ARCH-05` | **DONE** (2026-12-26) |
| **OPT-01F** | Consolidated regression & architecture verification (incl. deterministic transaction-interleaving verification, full-repo Playwright, production build, Docker smoke test, artifact hygiene) | **DONE** (2026-12-26 — `161/165` initial Playwright + `e07` `2/2` + `l01-1` `2/2` PASS on rerun; `rbac-and-scoping` `1` failure due to `8` leftover `opt1b/1e/1f` test companies in `unihr_test:5433`; `npm run build` `103/103` PASS; Docker smoke PASS) |
| **OPT-02** | `API-04` (pagination with backward compatibility) | **DONE (`OPT-02`)** |
| **Later Review** | `ARCH-06` (validation modularization) | TRACKED (P3) |

---

## Confirmed Findings Checklist (15 Total)

### OPT-01B — Business Logic, Concurrency & Data Integrity

#### `LOGIC-01` (`P1`) — Late Punch Resolution Atomic Claim
- **Module:** Attendance (`src/app/api/attendance/late-punches/[id]/resolve/route.ts`)
- **Evidence:** `queueItem.status !== 'PENDING'` checked outside `$transaction`; `APPROVE`/`REJECT` update by `{ where: { id } }` without `status: 'PENDING'` guard.
- **Business Risk:** Concurrent `APPROVE` requests can double-credit salary via duplicate `PayrollAdjustment` rows; concurrent `APPROVE`+`REJECT` can create an adjustment on a `REJECTED` item.
- **Intended Correction:** Atomic `tx.latePunchQueue.updateMany({ where: { id, status: 'PENDING' }, data: ... })` inside `$transaction` throwing `409` if `count === 0`.
- **Dependencies:** None.
- **Status:** `DONE`
- **Files Changed:** `src/app/api/attendance/late-punches/[id]/resolve/route.ts`, `tests/integration/opt01b-logic-hardening.test.ts`
- **Tests & Verification Evidence:** `tests/integration/opt01b-logic-hardening.test.ts` (`2/2` PASS: concurrent `APPROVE`+`APPROVE` and competing `APPROVE`+`REJECT` produce `200` + `409` and at most `1` `PayrollAdjustment`).
- **Remaining Limitations:** Pre-validation `rawJson.amount` read remains tracked under `API-02` (`OPT-01C`).

#### `LOGIC-02` (`P1`) — Attendance Regularisation Atomic Claim
- **Module:** Attendance (`src/app/api/attendance/regularisation/[id]/route.ts`)
- **Evidence:** `reg.status !== 'PENDING'` checked outside `$transaction`; `APPROVE`/`REJECT` update without `status: 'PENDING'` guard.
- **Business Risk:** Concurrent review requests can overwrite decisions, `Attendance`, and emit conflicting `AuditLog` entries.
- **Intended Correction:** Atomic `tx.attendanceRegularisation.updateMany({ where: { id, status: 'PENDING' }, data: ... })` inside `$transaction` throwing `409` if `count === 0`.
- **Dependencies:** None.
- **Status:** `DONE`
- **Files Changed:** `src/app/api/attendance/regularisation/[id]/route.ts`, `tests/integration/opt01b-logic-hardening.test.ts`
- **Tests & Verification Evidence:** `tests/integration/opt01b-logic-hardening.test.ts` + `tests/integration/l02-l03-l04-leave-attendance.test.ts` (`8/8` PASS: concurrent `APPROVE`+`APPROVE` and competing `APPROVE`+`REJECT` produce `200` + `409` and `1` `AuditLog`).
- **Remaining Limitations:** None.

#### `LOGIC-03` (`P1`) — Leave Application Advisory Lock & Company Timezone
- **Module:** Leave (`src/app/api/leaves/route.ts`)
- **Evidence:** `POST /api/leaves` lacks `pg_advisory_xact_lock` inside `$transaction` and uses server-local `setHours(0,0,0,0)` instead of company-timezone date keys.
- **Business Risk:** Concurrent `POST /api/leaves` calls can bypass balance/overlap checks; UTC 18:30–23:59 diverges from IST midnight.
- **Intended Correction:** Acquire `pg_advisory_xact_lock` for employee+company and compute `today`/`start`/`end` in company timezone.
- **Dependencies:** None.
- **Status:** `DONE`
- **Files Changed:** `src/app/api/leaves/route.ts`, `tests/app/api/leaves-balance.test.ts`, `tests/integration/opt01b-logic-hardening.test.ts`
- **Tests & Verification Evidence:** `tests/integration/opt01b-logic-hardening.test.ts` (`8/8` PASS × 2) + `l01-1-leave-corrections.test.ts` + `l01-2-leave-corrections.test.ts` + `leaves-balance.test.ts` (`14/14` PASS): removed `typeof tx.$queryRaw === 'function'` fallback so `pg_advisory_xact_lock` always executes; verified pre-midnight (`23:55 IST` → `201`) & post-midnight (`00:05 IST` → `400`) cutoffs, concurrent overlap (`201` + `409`), and post-lock balance revalidation (`201` + `400` on `1.00`d balance).
- **Remaining Limitations:** None.

#### `LOGIC-04` (`P2`) — Payroll Adjustment Atomic Delete Guard
- **Module:** Payroll (`src/app/api/payroll/adjustments/[id]/route.ts`)
- **Evidence:** `adjustment.status`/`appliedRun.status` checked outside `$transaction`; `update` lacks `status: 'PENDING'` guard.
- **Business Risk:** Concurrent drop + payroll run application can mark an applied adjustment `DROPPED`.
- **Intended Correction:** Atomic `tx.payrollAdjustment.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'DROPPED', appliedRunId: null } })` inside `$transaction` throwing `409` if `count === 0`.
- **Dependencies:** None.
- **Status:** `DONE`
- **Files Changed:** `src/app/api/payroll/adjustments/[id]/route.ts`, `src/app/api/payroll/route.ts`, `tests/app/api/attendance-late-punches.test.ts`, `tests/app/api/f9-adjustment-drop.test.ts`, `tests/app/api/part-e-late-punches-adjustments.test.ts`, `tests/integration/opt01b-logic-hardening.test.ts`
- **Tests & Verification Evidence:** `tests/integration/opt01b-logic-hardening.test.ts` (`8/8` PASS × 2) + `payroll-adjustments.test.ts` (`4/4` PASS) + `f9-adjustment-drop.test.ts` (`4/4` PASS) + `part-e-late-punches-adjustments.test.ts` (`5/5` PASS) + `attendance-late-punches.test.ts` (`6/6` PASS): added `FOR UPDATE` row locking (`lockPayrollRunRow` when `appliedRunId` present + `PayrollAdjustment` `FOR UPDATE`) in `DELETE`, and atomic `status: 'PENDING'` + `claimedAdjustments.count === pendingAdjustments.length` (`409` rollback) in `POST`/`PATCH /api/payroll`; verified `DELETE` vs `DELETE`, `DELETE` vs `POST /api/payroll`, and `DELETE` vs `LOCKED -> PROCESSED` finalization with consistent balances and `AuditLog`.
- **Remaining Limitations:** Hand-parsed JSON reason validation remains tracked under `API-02` (`OPT-01C`).

#### `LOGIC-05` (`P2`) — Attendance Override Payroll Lock & Stale OT Reset
- **Module:** Attendance (`src/app/api/attendance/route.ts`)
- **Evidence:** `PATCH /api/attendance` calls `assertAttendanceNotLocked` without `lockPayrollRunForDate`; explicit `body.status` overrides do not zero `nextOtMinutes` for `ABSENT`/`LOP`/`LEAVE`/`HOLIDAY`/`WEEK_OFF`.
- **Business Risk:** Manual edits can race with payroll locking, and non-working overrides retain stale `otMinutes > 0`.
- **Intended Correction:** Call `lockPayrollRunForDate` before `assertAttendanceNotLocked` and zero `nextOtMinutes` for non-working overrides.
- **Dependencies:** None.
- **Status:** `DONE`
- **Files Changed:** `src/app/api/attendance/route.ts`, `src/lib/attendance/lock.ts`, `tests/app/api/payroll-batch2-lock-revert.test.ts`, `tests/integration/opt01b-logic-hardening.test.ts`
- **Tests & Verification Evidence:** `tests/integration/opt01b-logic-hardening.test.ts` (`8/8` PASS × 2) + `concurrent-payroll-locking.test.ts` (`4/4` PASS) + `payroll-batch2-lock-revert.test.ts` (`7/7` PASS): removed `typeof tx.$queryRaw !== 'function'` fallback in `lockPayrollRunForDate`; verified all 5 non-working overrides (`ABSENT`, `LOP`, `LEAVE`, `HOLIDAY`, `WEEK_OFF`) zero `otMinutes`, working overrides (`PRESENT`, `WFH`, `HALF_DAY`) preserve `otMinutes`, `LOCKED` payroll run returns `409`, and IST month boundary (`2026-06-30T18:35:00Z` → July IST) is unaffected by June lock.
- **Remaining Limitations:** Unredacted `console.error` calls in `src/app/api/attendance/route.ts` remain tracked under `API-03` (`OPT-01C`).

---

### OPT-01C — API Quality, Validation & Logging Hygiene

#### `API-01` (`P2`) — `handle()` Malformed JSON `SyntaxError` Mapping
- **Module:** Core API (`src/lib/api-auth.ts`)
- **Evidence:** `handle()` does not catch `SyntaxError` from `await req.json()`, returning `500` instead of `400`.
- **Business Risk:** Malformed JSON requests trigger `500` and noisy `[API Error]` logs.
- **Intended Correction:** Replace stack-based `SyntaxError` guessing with explicit `parseJsonBody(req)` request-body parsing boundaries so malformed request JSON returns `400 { error: 'Invalid JSON body' }` while internal `SyntaxError`s remain `500`.
- **Dependencies:** None.
- **Status:** `DONE`
- **Files Changed:** `src/lib/api-auth.ts`, `src/app/api/announcements/route.ts`, `src/lib/announcements/service.ts`, `tests/lib/announcements/service.test.ts`, `tests/integration/opt01c-api-hardening.test.ts`, `tests/integration/opt01c-1-announcement-concurrency.test.ts`
- **Tests & Verification Evidence:** `opt01c-api-hardening.test.ts` (`5/5` PASS × 2) + `opt01c-1-announcement-concurrency.test.ts` (`2/2` PASS × 2) + `tests/lib/announcements/service.test.ts` (`11/11` PASS) + `sa03-owner-exclusions.test.ts` (`4/4` PASS) + `e07-lifecycle-notification-concurrency.test.ts` + Full Vitest (`250/250` files, `1,557/1,557` tests PASS): removed brittle stack-string `isRequestJsonSyntaxError` from `handle()`, kept explicit `parseJsonBody` boundary, and fixed `createAnnouncement` `Notification_userId_fkey` race using transactional `FOR KEY SHARE OF u` in `ORDER BY u."id" ASC` order.
- **Remaining Limitations:** Remaining legacy routes calling `await req.json()` directly (~164 routes) are intentionally left untouched to avoid a repository-wide rewrite and can adopt `parseJsonBody(req)` incrementally when touched.

#### `API-02` (`P2`) — Hand-Parsed JSON & Pre-Validation Property Read
- **Module:** Attendance / Companies / Payroll (`late-punches/[id]/resolve`, `companies`, `payroll/adjustments/[id]`)
- **Evidence:** `rawJson.amount` read before `validateBody()` throws `500` on `null` body; `companies` `PATCH` and `adjustments/[id]` `DELETE` hand-parse JSON.
- **Business Risk:** `500` on `null` body and inconsistent validation errors.
- **Intended Correction:** Use `validateBody` + `parseJsonBody`/strict JSON parsing and Zod rejection for `amount`.
- **Dependencies:** `LOGIC-01`, `LOGIC-04`.
- **Status:** `DONE`
- **Files Changed:** `src/app/api/attendance/late-punches/[id]/resolve/route.ts`, `src/app/api/companies/route.ts`, `src/app/api/payroll/adjustments/[id]/route.ts`, `tests/integration/opt01c-api-hardening.test.ts`
- **Tests & Verification Evidence:** `tests/integration/opt01c-api-hardening.test.ts` (`5/5` PASS × 2) + `companies-fixed.test.ts` (`8/8` PASS) + `f3-late-punch-amount.test.ts` (`1/1` PASS) + `f9-adjustment-drop.test.ts` (`4/4` PASS) + `batch2-real-routes.test.ts` (`6/6` PASS): `null`/malformed/invalid payloads return `400` with zero DB mutations, while valid requests remain unchanged.

#### `API-03` (`P2`) — Unredacted `console.*` Calls Bypassing `redactErrorForLog`
- **Module:** Attendance / Work Reports / Leaves / Payroll (`src/app/api/**`)
- **Evidence:** Direct `console.error(..., err)` / `console.warn(... emp.employeeCode ...)` calls bypass `src/lib/log-safe.ts`.
- **Business Risk:** Potential PII/DB error leakage in server logs.
- **Intended Correction:** Wrap errors with `redactErrorForLog(err)` and replace `employeeCode` with `emp.id`.
- **Dependencies:** None.
- **Status:** `DONE`
- **Files Changed:** `src/app/api/attendance/route.ts`, `src/app/api/attendance/regularisation/route.ts`, `src/app/api/work-reports/route.ts`, `src/app/api/leaves/[id]/route.ts`, `src/app/api/payroll/route.ts`, `tests/integration/opt01c-api-hardening.test.ts`
- **Tests & Verification Evidence:** `tests/integration/opt01c-api-hardening.test.ts` (`5/5` PASS × 2) + `tests/lib/log-safe.test.ts` (`10/10` PASS): verified `redactErrorForLog` usage on attendance/regularisation/work-report/leave/payroll error logs and `emp.id` (no `employeeCode`) in payroll skip warnings.

---

### OPT-01D — Oversized Payroll Route Extraction

#### `ARCH-01` (`P1`) — Extract `payroll/route.ts` Orchestration & Unify Manual-Line Detection
- **Module:** Payroll (`src/app/api/payroll/route.ts` → `src/lib/payroll/run-service.ts`)
- **Evidence:** 1,612 lines of `POST`/`PATCH` orchestration inline; drifted manual-line detection (`:960` vs `:1169-1178`); 3× repeated month-ended check.
- **Business Risk:** Untestable without HTTP; drift between `LOCKED` and `PROCESSED` transitions.
- **Intended Correction:** Extract `generatePayrollRun`, `transitionPayrollRun`, `transitionLegacyPayroll`, and shared `assertPayrollMonthEnded`; reuse `isManualPayrollLine` across both `LOCKED` and `PROCESSED` transitions; adopt `parseJsonBody` in `POST`/`PATCH`.
- **Dependencies:** `OPT-01B`, `OPT-01C`.
- **Status:** `DONE`
- **Files Changed:** `src/lib/payroll/run-service.ts`, `src/app/api/payroll/route.ts`, `tests/integration/opt01d-payroll-architecture.test.ts`
- **Tests & Verification Evidence:** `opt01d-payroll-architecture.test.ts` (`2/2` PASS × 2) + 11 payroll/concurrency suites (`53/53` PASS) + 6 contract/authz/leave/salary suites (`28/28` PASS) + `draft-recalc-locked-integrity.test.ts` (`3/3` PASS) + Full parallel Vitest (`251/251` files, `1,559/1,559` tests PASS): verified exact financial equivalence (`totalGross` `70000.00` → `72500.00`, `totalNet` `72291.67`), unified `isManualPayrollLine` preservation across `LOCKED` & `PROCESSED`, `assertPayrollMonthEnded` IST boundary, `transitionLegacyPayroll`, and `400` malformed JSON via `parseJsonBody`.
- **Remaining Limitations:** `163` remaining legacy direct `req.json()` call sites across `src/app/api/` (vs. `5` explicit `parseJsonBody` call sites) remain tracked as incremental migration backlog without a repo-wide rewrite. `K1–K9` CA-gated payroll decisions remain untouched.

---

### OPT-01E — Remaining Service & Registry Extractions

#### `ARCH-02` (`P1`) — Extract Employee `PATCH` Orchestration to `employment-service.ts`
- **Module:** Employees (`src/app/api/employees/route.ts`, `src/app/api/employees/[id]/employment/route.ts`)
- **Evidence:** Inline lock/transaction orchestration, assignment diffs, and scope sync in both `PATCH` handlers.
- **Business Risk:** Drift in self-edit, partial-scope, and primary-sync invariants.
- **Intended Correction:** Consolidate `PATCH` orchestration into `src/lib/employees/employment-service.ts`.
- **Dependencies:** `OPT-01D`.
- **Status:** `DONE`
- **Files Changed:** `src/lib/employees/employment-service.ts`, `src/app/api/employees/route.ts`, `src/app/api/employees/[id]/employment/route.ts`, `tests/integration/opt01e-employee-architecture.test.ts`
- **Tests & Verification Evidence:** `opt01e-employee-architecture.test.ts` (`4/4` PASS), `e03-employment-management.test.ts` (`10/10` PASS), `sa02-super-admin-owner.test.ts` (`7/7` PASS), `sa03-owner-exclusions.test.ts` (`4/4` PASS), `architecture-boundaries.test.ts` (`6/6` PASS), `employment-e03.test.ts` (`5/5` PASS) (`36/36` PASS) + `tsc --noEmit` + targeted `eslint`: extracted `validateCompanyManagerAssignment`, `updateEmployeeLegacy`, and `updateEmploymentAssignment`; converted `POST /api/employees`, `PATCH /api/employees`, and `PATCH /api/employees/[id]/employment` (`3` call sites) from `req.json()` to `parseJsonBody(req)`.
- **Remaining Limitations:** Legacy `req.json()` call sites in untouched routes remain tracked under `API-01`.

#### `ARCH-03` (`P2`) — Extract Leave Review Transaction to `review-runner.ts`
- **Module:** Leave (`src/app/api/leaves/[id]/route.ts`)
- **Evidence:** `APPROVED`/`REJECTED` transaction inline while `CANCELLED` uses `cancellation-runner.ts`.
- **Business Risk:** Breaks `*-runner.ts` separation and prevents runner-level testing.
- **Intended Correction:** Extract `executeLeaveReviewTransition` to `src/lib/leave/review-runner.ts`.
- **Dependencies:** `LOGIC-02` / `OPT-01B`.
- **Status:** `DONE`
- **Files Changed:** `src/lib/leave/review-runner.ts`, `src/lib/leave/index.ts`, `src/app/api/leaves/[id]/route.ts`, `tests/integration/opt01e-leave-architecture.test.ts`
- **Tests & Verification Evidence:** `opt01e-leave-architecture.test.ts` (`6/6` PASS), `leaves-race.test.ts` (`1/1` PASS), `leaves-balance.test.ts` (`14/14` PASS), `l01-4-leave-dependency.test.ts` (`4/4` PASS), `l02-l03-l04-leave-attendance.test.ts` (`5/5` PASS), `opt01b-logic-hardening.test.ts` (`8/8` PASS) (`38/38` PASS) + `tsc --noEmit` + targeted `eslint` (`exit 0`). Verified by `@verifier` (#28). Extracted `executeLeaveReviewTransition` and converted `PATCH /api/leaves/[id]` (`1` call site) from `req.json()` to `parseJsonBody(req)`.
- **Remaining Limitations:** Legacy `req.json()` call sites in untouched routes remain tracked under `API-01`.

#### `ARCH-04` (`P2`) — Extract Shared Attendance Punch Persistence Pipeline
- **Module:** Attendance (`src/app/api/attendance/route.ts`, `src/app/api/attendance/sync/route.ts`)
- **Evidence:** Duplicated shift/calendar/lock/classification/upsert pipeline.
- **Business Risk:** Drift between web punch and biometric sync writes.
- **Intended Correction:** Extract shared helper to `src/lib/attendance/punch-service.ts`.
- **Dependencies:** `LOGIC-05`.
- **Status:** `DONE`
- **Files Changed:** `src/lib/attendance/punch-service.ts`, `src/app/api/attendance/route.ts`, `src/app/api/attendance/sync/route.ts`, `tests/integration/opt01e-attendance-architecture.test.ts`
- **Tests & Verification Evidence:** `opt01e-attendance-architecture.test.ts` (`3/3` PASS live against `unihr_test:5433`), `attendance-sync-classify.test.ts` (`5/5` PASS), `attendance-self-punch-authz.test.ts` (`6/6` PASS), `f7-attendance-writers-lock.test.ts` (`2/2` PASS), `f5-late-punch-timezone.test.ts` (`1/1` PASS), `h4-timezone-midnight.test.ts` (`2/2` PASS), `h5-latepunch-concurrency.test.ts` (`1/1` PASS), `part-b-timezone.test.ts` (`3/3` PASS), `payroll-batch2-lock-revert.test.ts` (`7/7` PASS), and `tests/lib/attendance/*.test.ts` (`38/38` PASS across 5 files; `14/14` files, `68/68` tests PASS) + `npx tsc --noEmit` + targeted `eslint` (`exit 0`). Verified by `@verifier` (#34). Extracted `toClassificationPersistence`, `persistWebAttendancePunch`, and `persistBiometricPunch`; converted `PATCH /api/attendance` and `POST /api/attendance/sync` (`2` call sites) from `req.json()` to `parseJsonBody(req)`.
- **Remaining Limitations:** Legacy `req.json()` call sites in untouched routes remain tracked under `API-01`.

#### `ARCH-05` (`P2`) — Extract Per-Domain Exporters from `export/[type]/route.ts`
- **Module:** Export (`src/app/api/export/[type]/route.ts` → `src/lib/export/*`)
- **Evidence:** Single `GET` handler branches across 4 `EXPORT_TYPES` (`attendance`, `payroll` V2+LEGACY, `students`, `fees`).
- **Business Risk:** Cross-domain coupling on export changes.
- **Intended Correction:** Extract domain exporters into `src/lib/export/` registry.
- **Dependencies:** None.
- **Status:** `DONE`
- **Files Changed:** `src/lib/export/types.ts`, `src/lib/export/csv.ts`, `src/lib/export/attendance.ts`, `src/lib/export/payroll.ts`, `src/lib/export/students.ts`, `src/lib/export/fees.ts`, `src/lib/export/registry.ts`, `src/app/api/export/[type]/route.ts`, `tests/integration/opt01e-export-architecture.test.ts`
- **Tests & Verification Evidence:** `opt01e-export-architecture.test.ts` (`5/5` PASS before & after extraction) + 9 export/RBAC/isolation/sanitization suites (`10/10` files, `52/52` tests PASS) + `npx tsc --noEmit` + `npx eslint src/lib/export src/app/api/export tests/integration/opt01e-export-architecture.test.ts` (`exit 0`). Verified by `@verifier` (#15).
- **Remaining Limitations:** `parseJsonBody` N/A (`GET`-only route with no JSON request body). Separate domain export routes (`employees/export`, `fees/export/xlsx`, `students/export`, `placements/export`, `salary-structures/export`) remain untouched.

---

### OPT-02 & Later Review

#### `API-04` (`P2` → `OPT-02`) — Bounded Pagination on `GET` `findMany` Routes
- **Module:** Employees / Students / Fees (`src/app/api/{employees,students,fees}/route.ts`)
- **Evidence:** Unbounded `findMany` without `parsePaginationParams` or `take:`.
- **Business Risk:** Payload/query growth at scale.
- **Intended Correction:** Add backward-compatible pagination in `OPT-02` (owner approval required for default `pageSize` behavior).
- **Status:** `DONE (OPT-02)` — Verified via `tests/integration/opt02-api04-pagination.test.ts`, full Vitest (`260/260`, `1,607/1,607`), `next build` (`109/109`), and `N=150` payload benchmarks (`-83.4%` `/api/students`, `-83.3%` `/api/fees`, `-83.4%` `/api/employees`). `parsePaginationParams` preserved untouched for backward compatibility.

#### `ARCH-06` (`P3` → Later Review) — Modularize Monolithic `src/lib/validation.ts`
- **Module:** Validation (`src/lib/validation.ts`)
- **Evidence:** 1,399-line schema file imports `@/lib/institute/money`.
- **Business Risk:** Minor cross-domain coupling.
- **Intended Correction:** Co-locate domain schemas when touching those modules, keeping backwards-compatible re-exports.
- **Status:** `TRACKED (P3)`

---

## Reviewed / Rejected Findings

#### `API-05` (`REJECTED / DEFERRED`) — Response Envelope & `NextResponse` Consistency
- **Module:** `attendance/sync/route.ts:346-351`, `internal/jobs/salary-effective-notifications/route.ts:19`, `dashboard/owner-financials/route.ts:32`
- **Rationale:** M2M endpoints intentionally return flat payloads (changing them breaks callers/contracts), and `NextResponse.json` vs `Response.json` in `owner-financials` is purely stylistic.
