# Leave, Attendance, Shifts & Calendar

**Last verified revision:** `feat/demo02-tut08` + OPT-01B (`LOGIC-01`, `LOGIC-02`, `LOGIC-03`, `LOGIC-05`) + OPT-01E (`ARCH-03`, `ARCH-04`) (2026-12-26).

## Purpose
Handles daily web/biometric attendance punches, shift resolution, late-mark/LOP escalation, regularisation approvals, working calendars (holidays, week-off, Saturday rules, overrides), leave types, decimal leave balances, calendar-aware sandwich deductions, monthly accrual/carry-forward, cancellation, and encashment.

## Key Entry Points
- **Attendance (`src/lib/attendance/`):** `classify.ts` (`classifyDay()`), `resolveShift.ts` (`resolveShiftForDate()`), `punch-service.ts` (`toClassificationPersistence()`, `persistWebAttendancePunch()`, `persistBiometricPunch()`), `companyScope.ts`, `late-marks.ts`, `lock.ts`, `timezone.ts`.
- **Calendar & config (`src/lib/`):** `calendar/*`, `shifts/*`, `holidays/*`, `shared/timezone.ts` (`startOfZonedDay`, `toZonedParts`, `zonedDateKey`, default `Asia/Kolkata`).
- **Leave (`src/lib/leave/`):** pure domain `accrual.ts`, `calendar.ts`, `carry-forward.ts`, `errors.ts`; transactional DB runners `accrual-runner.ts`, `calendar-runner.ts`, `cancellation-runner.ts`, `carry-forward-runner.ts`, `preview-runner.ts`, `review-runner.ts`.
- **Pages:** `/attendance`, `/calendar`, `/leaves`, `/leaves/approvals`, `/settings/{shifts,holidays,week-off,leave-types,leave-accrual}`.
- **APIs:** `/api/attendance/**` (incl. `sync`, `late-marks`, `late-punches`, `regularisation`), `/api/calendar/**`, `/api/shifts/**`, `/api/shift-assignments`, `/api/holidays/**`, `/api/leave-types/**`, `/api/leaves/**` (incl. `preview`, `balance`, `[id]/cancel`), `/api/leave/{accrual,carry-forward,encashment}/**`.

## Dependencies
- `Attendance` is unique on `(employeeId, date)` and `(employeeId, companyId, date)`.
- Pure calculations in `src/lib/leave/` contain zero DB imports; DB orchestration lives in `*-runner.ts`.
- Bulk runners (`accrual`, `carry-forward`) are manually triggered via authenticated APIs (no in-repo cron).

## Business Rules & Permissions
- **Owner exclusion (SA-03/SA-03.1):** `SUPER_ADMIN` owners are excluded from biometric sync, late-mark default target, personal regularisation (`403`), shift assignments (`403`), leave balance (`403`), encashment (`403`), leave accrual/carry-forward/admin balance lists, and personal `/leaves` nav.
- **Emergency on-behalf leave:** `POST /api/leaves` allows `SUPER_ADMIN` **only** with an explicit non-owner `employeeId` and mandatory reason; the old arbitrary `findFirst()` fallback is removed (`403` without target).
- **Approvals:** `/leaves/approvals` is restricted to `SUPER_ADMIN` and `COMPANY_ADMIN` (HR cannot approve/reject). Self-approval is blocked by `userId`. All balance deductions/reversals run inside `db.$transaction()` using `Decimal(6,2)`.
- **Calendar & classification:** All day classifications go through `classifyDay()` and `resolveShiftForDate()`. All three companies default to Sunday weekly off (`weeklyOffDays = [0]`). Saturday and mixed-policy overrides are `SUPER_ADMIN`-only.
- **Biometric sync:** `POST /api/attendance/sync` uses machine key `x-api-key` (`BIOMETRIC_API_KEY`).

## Important Tests
- `tests/integration/l02-l03-l04-leave-attendance.test.ts`, `tests/integration/sa03-owner-exclusions.test.ts`, `tests/integration/sa03-1-closure.test.ts`, `tests/integration/opt01e-leave-architecture.test.ts`, `tests/integration/opt01e-attendance-architecture.test.ts`
- `tests/lib/leave/{calendar,l01-1-sandwich,l02-l04}.test.ts`, `tests/lib/attendance/resolve-shift.test.ts`, `tests/lib/calendar/week-off.test.ts`
- `tests/app/api/leaves-balance.test.ts`

## Pending Decisions & Docs
- See `docs/LEAVE-ACCRUAL-CUTOVER-RUNBOOK.md` before live accrual cutover.
- Web vs. biometric device cutoff alignment remains an owner policy item if revised.
