# Payroll, Salary Structures, SalaryZone & F&F Settlement

**Last verified revision:** `feat/super-admin-owner @ 2d29476` + SA-02–SA-05 (2026-12-24).

## Purpose
Runs monthly payroll calculations, company pay-rule versioning, salary structure proposals/templates/revisions/exports, private employee SalaryZone payslips, salary-effective notifications, and Full & Final (F&F) exit settlements.

## Key Entry Points
- **Payroll engine (`src/lib/payroll/`):** `engine.ts` (`computePayslip`), `run-service.ts` (`generatePayrollRun`, `transitionPayrollRun`, `transitionLegacyPayroll`, `assertPayrollMonthEnded`), `attendance.ts`, `rate.ts`, `statutory.ts`, `statutory-config.ts`, `tds.ts`, `money.ts` (`serializeMoney`), `state-machine.ts`, `inputs.ts`, `exceptions.ts`, `readiness.ts`, `recalculate-draft.ts`, `integrity.ts`, `policy.ts`, `cycle.ts`.
- **Salary & self-service (`src/lib/payroll/`):** `salary-structure.ts`, `salary-structure-api.ts`, `salary-directory.ts`, `salary-export.ts`, `salary-export-config.ts`, `salary-visibility.ts`, `salary-zone.ts`, `salary-zone-notifications.ts`, `employee-payslips.ts`, `pdf-builder.ts`, `payslip-doc.ts`.
- **Settlement (`src/lib/settlement/`):** `case-access.ts`, `case-service.ts`, `final-salary.ts`, `line-items.ts`, `period.ts`, `state.ts`, `totals.ts`, `view.ts`, `labels.ts` + pure math in `src/lib/payroll/settlement.ts`.
- **Pages:** `/payroll`, `/payroll/[id]/slip`, `/payroll/settlement`, `/payroll/settlement/[id]`, `/salary-zone`, `/salary-zone/payslips/[id]/print`, `/settings/payroll`, `/settings/payroll/salary-structures`.
- **APIs:** `/api/payroll/**`, `/api/payroll/settlement/**`, `/api/salary-structures/**`, `/api/salary-zone/**`, `/api/settings/payroll`, `/api/internal/jobs/salary-effective-notifications` (bearer secret ≥32 chars).

## Dependencies
- Strictly gated behind `isPayrollEnabled()` (`ENABLE_PAYROLL="true"`; OFF by default in production). SalaryZone stays available independently to eligible non-owner staff.
- Uses `Prisma.Decimal` + `ROUND_HALF_UP` (ESIC uses `ROUND_CEIL`) from `src/lib/shared/money.ts`; never `Number`/`parseFloat` or fabricated derived money.

## Business Rules & Permissions
- **Forward-only policy:** `CompanyPayRuleVersion` schedules future-effective rules (demo aligned to `FIXED_30` / `BASIC` / `otMultiplier: 0.00` effective `2027-01-01`). Never retroactively rewrites past runs.
- **Separation of duties:** Salary proposal submitter/preparer cannot approve their own proposal. Payroll finalisation blocks self-finalisation (preserving sole-Super-Admin escape hatch). F&F advances `DRAFT → PREPARED → APPROVED → PAID` with `SUPER_ADMIN` password step-up for `PAID` and overlap protection against monthly runs. HR prepares F&F cases without viewing salary/settlement amounts.
- **Owner exclusion (SA-03/SA-03.1):** `SUPER_ADMIN` owners are excluded from payroll runs, legacy upsert, exception scans, readiness `activeEmployees`, active/scheduled salary exports (`403` if explicitly selected; historical exports read-only), SalaryZone nav, payslip/salary-paid/revision notifications, and F&F subject creation (`403`).
- **Privacy:** Mask amounts by default in UI; never log monetary payloads or return raw numbers from APIs.

## Important Tests
- `tests/lib/payroll/*` (`tds`, `settlement`, `state-machine`, `money-serialization`, `rate`, `cycle`, `integrity`, `eligibility`, `lop-rounding-policy`, `payslip-rounding`, `f8-mid-month-proration`)
- `tests/integration/salary-zone-phase08b4d4c.test.ts`, `tests/integration/sa03-1-closure.test.ts`, `tests/integration/full-and-final-settlement.test.ts`
- `tests/app/api/payroll-production-gate.test.ts`, `e2e/play01-payroll-visual.spec.ts`

## Pending Decisions (CA-Gated — See `docs/PAYROLL-DECISIONS.md`)
- **PENDING CLIENT CA CONFIRMATION:** `K1` working-days basis/divisor · `K2` OT multiplier & hourly basis · `K3` PF ceiling proration · `K4` ESI contribution-period continuation (`ROUND_CEIL` confirmed) · `K5` PT February apportionment (unknown-state hard error confirmed) · `K6` missing-attendance policy · `K7` leave encashment divisor · `K8` gratuity part-year rounding · `K9` statutory bonus calculation base.
- **Confirmed statutory:** `K10` TDS FY 2025-26/2026-27 slabs, Section 87A ₹12L rebate, surcharge caps, Section 288A/B rounding.
- Operational production payroll activation (`ENABLE_PAYROLL=true`) remains OFF until owner/CA sign-off.
