# UniHR Living Project Roadmap & Execution Plan

**Document Purpose:** This is the single living source of truth for the active implementation plan, completed milestones, work orders, and backlog priorities for UniHR.  
**Rule for Agents & Developers:** Whenever the Owner changes, adds, or reprioritizes any plan or directive, this document must be updated immediately to preserve alignment across all sessions.

---

## 🚦 Active Priorities & Next Tasks

### Current Phase Focus: P7 — Front-End Portals & Workflows
The backend engines for authentication, biometric sync, payroll v2, and attendance classification are fully operational. The current priority is delivering clean, accessible front-end screens and workflows.

| Work Order ID | Scope & Objective | Status | Focus Area | Route / Files |
| --- | --- | :---: | --- | --- |
| **WO-UI-SHIFTS** | HR Front-End visual screen for Shift & Holiday management | ✅ **DONE** (2026-12-02) | Shifts & Holidays | `src/app/(app)/settings/shifts/`, `src/app/(app)/settings/holidays/`, `src/app/(app)/settings/week-off/` |
| **WO-UI-REG** | Employee Portal request modal + Manager approval card | ✅ **DONE** (2026-12-02) | Attendance Regularisation | `src/app/(app)/attendance/` |
| **WO-FEE-LEDGER** | Fee receipting, cheque clearing/voiding, and document sequences | ✅ **IMPLEMENTED (pending owner review)** | Institute Fees | `src/app/api/fees/`, `src/lib/institute/fee-ledger.ts`, `docs/reports/BATCH-3B1-VERIFICATION.md` |

---

## 📋 Upcoming Backlog Priorities

| Phase | Module / Area | Focus & Deliverables | Status | Target |
| :---: | --- | --- | :---: | :---: |
| **P8** | **Bank Payout & Statutory Returns** | 1-click HDFC/ICICI/SBI bulk payout CSV, PF ECR text file, Form 24Q TDS export | 📋 **BACKLOG** | `src/app/api/payroll/export/`, `src/app/api/payroll/statutory/` |
| **P9** | **Full & Final Settlement (F&F)** | Resignation workflow, asset clearances, leave encashment, relieving letters | 📋 **BACKLOG** | `src/app/(app)/payroll/settlement/` |
| **P10** | **Production Go-Live & Hardening** | Redis distributed rate limiting, Sentry monitoring, opening production feature gates | 📋 **BACKLOG** | Infrastructure & Config |

---

## 📜 Historical Milestones & Completed Work Orders

### Completed Phase Milestones (P1–P6)

| Phase | Module / Area | Focus & Deliverables | Status | Tests Passed |
| :---: | --- | --- | :---: | :---: |
| **P1** | Security & Auth | Scrypt passwords, rate limiting, atomic audit logs, Zod validation | ✅ **COMPLETED** | 25 |
| **P2** | Biometric Sync | Constant-time machine API key, row-level batch isolation, idempotent upserts | ✅ **COMPLETED** | 5 |
| **P3** | Financial Precision | Decimal money math, minor units, formula injection sanitization | ✅ **COMPLETED** | 13 |
| **P4** | Attendance & Shifts | Multi-timezone classification, shift resolver, holiday calendar, regularisation APIs | ✅ **COMPLETED** | 35 |
| **P5** | Leave Balances | Transactional balance checks, accrual pure engine, terminal state checks | ✅ **COMPLETED** | 32 |
| **P6** | Payroll Engine v2 | Statutory PF/ESI/PT/TDS rules, payslip PDF generation, run resilience | ✅ **COMPLETED** | 72 |

### Completed Work Orders

| Work Order ID | Scope & Objective | Status | Completion Date | Evidence File / Route |
| --- | --- | :---: | :---: | --- |
| **WO-ATT-BASE** | Attendance compound unique key `[employeeId, companyId, date]` | ✅ Done | 2026-11-20 | `prisma/migrations/20261121_attendance_foundation` |
| **WO-ATT-ENGINE** | Pure shift classifier `classifyDay` + multi-timezone math | ✅ Done | 2026-11-20 | `src/lib/attendance/classify.ts` |
| **WO-ATT-SHIFT** | Shift resolver cascade `resolveShiftForDate` | ✅ Done | 2026-11-20 | `src/lib/attendance/resolveShift.ts` |
| **WO-ATT-SYNC** | Biometric sync classification parity with web punch | ✅ Done | 2026-11-20 | `src/app/api/attendance/sync/route.ts` |
| **WO-ATT-ADMIN** | Admin CRUD for Shifts and Holidays with default shift lock | ✅ Done | 2026-11-21 | `src/app/api/shifts/`, `src/app/api/holidays/` |
| **WO-ATT-REG** | Attendance Regularisation / Missed Punch Workflow (OD-A1..A6, M1 Fix) | ✅ Done | 2026-11-21 | `src/app/api/attendance/regularisation/` |
| **OD-P1-CYCLE** | Dynamic Payroll Calendar Engine (Leap-year Feb 28/29, 26th-25th & 1st-End) | ✅ Done | 2026-11-21 | `src/lib/payroll/cycle.ts` |

---

## 🔄 Plan Change Log

*When the Owner modifies priorities or changes a decision, record the change here:*

| Date | Changed By | Change Description & Rationale | Affected Files / Roadmap Impact |
| --- | --- | --- | --- |
| **2026-12-04** | Agent | **Super-Admin Announcement Edit & Archive**: Added `SUPER_ADMIN`-only `PATCH /api/announcements/[id]` and `POST /api/announcements/[id]/archive` with additive migration `20261204133000_add_announcement_archive` (`archivedAt`, `archivedById`, `updatedAt`), `ANNOUNCEMENT_UPDATE` / `ANNOUNCEMENT_ARCHIVE` audit logging in `db.$transaction()`, `archivedAt: null` filtering across `GET /api/announcements`, `/announcements`, and `/dashboard`, and `Edit` / `Archive` confirmation dialogs in `AnnouncementRowActions` visible only to `SUPER_ADMIN`. Verified with `npm run preflight` (80 unit files / 530 tests, 14 integration files / 87 tests), `npx prisma validate`, `npm run build`, and `48/48` Playwright E2E tests (`ENABLE_DEMO_MODULES=true`). | `prisma/schema.prisma`, `prisma/migrations/20261204133000_add_announcement_archive/`, `src/lib/constants.ts`, `src/lib/validation.ts`, `src/app/api/announcements/route.ts`, `src/app/api/announcements/[id]/route.ts`, `src/app/api/announcements/[id]/archive/route.ts`, `src/app/(app)/announcements/page.tsx`, `src/app/(app)/announcements/row-actions.tsx`, `src/app/(app)/dashboard/page.tsx`, `tests/integration/announcement-edit-archive.test.ts`, `e2e/announcement-edit-archive.spec.ts` |
| **2026-12-04** | Agent | **Secure Employee Document Download**: Added `GET /api/documents/[id]/download` (`src/lib/documents/access.ts`, `src/lib/s3.ts`), omitted `fileKey` from `GET /api/documents`, added `DOCUMENT_DOWNLOAD` audit action (no `fileKey` or signed URLs logged), added local signed mock storage (`src/lib/documents/mock-storage.ts`, `PUT /api/documents/mock-upload`) for non-production S3-free runs, and added per-row `View`/`Download` actions in `EmployeeDocumentsPanel`. Verified with `npm run preflight` (80 unit files / 530 tests, 13 integration files / 82 tests), `npx prisma validate`, `npm run build`, and `45/45` Playwright E2E tests (`ENABLE_DEMO_MODULES=true`). | `src/app/api/documents/[id]/download/route.ts`, `src/app/api/documents/route.ts`, `src/app/api/documents/mock-upload/route.ts`, `src/app/api/documents/presign/route.ts`, `src/lib/documents/access.ts`, `src/lib/documents/constants.ts`, `src/lib/documents/mock-storage.ts`, `src/lib/s3.ts`, `src/lib/constants.ts`, `src/components/employee-documents.tsx`, `tests/lib/document-storage.test.ts`, `tests/integration/employee-document-download.test.ts`, `e2e/employee-documents.spec.ts` |
| **2026-12-03** | Agent | **Employee Documents Upload/View UI**: Added Operations Ledger `EmployeeDocumentsPanel` reusing `GET /api/documents` and `POST /api/documents/presign` with browser-safe constants (`src/lib/documents/constants.ts`), wired into `/employees` (`EmployeeDocumentsButton` dialog for scoped HR/Admin) and `/profile` (`My Documents` self-service card for employees). No storage keys, private URLs, download, or edit/delete actions exposed (backend supports list/presign-PUT only). Verified with `npm run preflight`, `npx prisma validate`, `npm run build`, and `44/44` Playwright E2E tests. | `src/lib/documents/constants.ts`, `src/lib/s3.ts`, `src/components/employee-documents.tsx`, `src/app/(app)/employees/actions.tsx`, `src/app/(app)/employees/page.tsx`, `src/app/(app)/profile/page.tsx`, `tests/integration/employee-documents-scope.test.ts`, `e2e/employee-documents.spec.ts` |
| **2026-12-03** | Agent | **Super-Admin-Only Account & Password Control + Session Revocation**: Restricted login provisioning (`POST /api/users`), password resets (`POST /api/users/reset-password`, `POST /api/auth/change-password`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`), and `/accounts` ledger UI to `SUPER_ADMIN` only. Added `User.tokenVersion` (`20261203170000_add_user_token_version`) checked in NextAuth `session` callback so password resets atomically revoke existing sessions for the target user only without exposing `tokenVersion` on client sessions. `HR`/`COMPANY_ADMIN` employee creation creates unprovisioned profiles (`passwordHash: ''`, `isActive: false`); self-service password UI removed from `/profile`, `/login`, and `/forgot-password`. Verified with `npm run preflight`, `npx prisma validate`, `npm run build`, and `42/42` Playwright E2E tests. | `prisma/schema.prisma`, `prisma/migrations/20261203170000_add_user_token_version/`, `src/lib/auth.ts`, `src/lib/page-auth.ts`, `src/app/(app)/layout.tsx`, `src/app/api/auth/clear-session/route.ts`, `src/lib/account.ts`, `src/lib/nav.ts`, `src/lib/page-guard.ts`, `src/components/app-shell.tsx`, `src/app/(app)/accounts/`, `src/app/api/users/`, `src/app/api/auth/`, `src/app/api/employees/route.ts`, `src/app/(app)/employees/`, `src/app/(app)/profile/profile-forms.tsx`, `src/app/login/page.tsx`, `src/app/forgot-password/page.tsx`, `tests/app/api/superadmin-account-control.test.ts`, `e2e/superadmin-account-control.spec.ts` |
| **2026-12-03** | Agent | **Payroll Adjustments (#42) Manual Workflow**: Added scoped `GET`/`POST /api/payroll/adjustments` (server-derived next eligible payroll period, rejecting client-supplied `targetMonth`/`targetYear`), hardened `DELETE /api/payroll/adjustments/[id]` to reject `APPLIED`/`DROPPED` adjustments and audit `type`/`amount`/`reason`, added Operations Ledger adjustment table + Create/Cancel dialogs on `/payroll` (visible to `SUPER_ADMIN` and `COMPANY_ADMIN` only, without manual period inputs), and verified historical-run isolation, single-application, and revert release with `11` integration suites (`68` tests) and `39/39` Playwright E2E tests. | `src/app/api/payroll/adjustments/route.ts`, `src/app/api/payroll/adjustments/[id]/route.ts`, `src/lib/validation.ts`, `src/lib/constants.ts`, `src/app/(app)/payroll/adjustments-section.tsx`, `src/app/(app)/payroll/page.tsx`, `tests/integration/payroll-adjustments.test.ts`, `e2e/phase12-payroll-adjustments.spec.ts` |
| **2026-12-03** | Agent | **Phase 12 Access & Workflow Hardening**: Blocked HR role edits in UI/API, enabled HR scoped `/companies` access, enabled personal punch for `COMPANY_ADMIN`/`HR`/`MANAGER`/`EMPLOYEE` (excluding `SUPER_ADMIN`), routed `EMPLOYEE`/`MANAGER` leave requests exclusively to `HR`/`COMPANY_ADMIN` and `HR`/`COMPANY_ADMIN` leave requests exclusively to `SUPER_ADMIN`, routed `MANAGER`/`HR` regularisation to `SUPER_ADMIN`, enabled `MANAGER` `/payroll` nav, allowed `COMPANY_ADMIN` revert for `LOCKED`/`PROCESSED` runs before `PAID`, removed duplicate `Provision User` modal, updated student `Contact Email` label, and included `LOCKED` payroll status in `assertAttendanceNotLocked`. | `src/app/api/employees/route.ts`, `src/app/(app)/employees/`, `src/lib/page-guard.ts`, `src/app/api/attendance/`, `src/app/(app)/attendance/page.tsx`, `src/app/(app)/dashboard/page.tsx`, `src/app/api/leaves/`, `src/app/(app)/leaves/`, `src/lib/nav.ts`, `src/app/api/payroll/[id]/revert/route.ts`, `src/app/(app)/payroll/payroll-runs-section.tsx`, `src/app/(app)/companies/[id]/drilldown-client.tsx`, `src/app/(app)/institute/students/`, `src/lib/attendance/lock.ts` |
| **2026-12-02** | Owner | **Student portal login removed (locked decision)**: Students have NO portal login (office-use only, HR-managed records in `/institute/students`). Existing `STUDENT` `User` rows stay in DB but `authorize()` rejects `STUDENT`, `POST /api/students` no longer creates `User` rows, Add Student form removes password field, `nav.ts` and `dashboard/page.tsx` drop `STUDENT` access/branch. | `src/lib/auth.ts`, `src/app/api/students/route.ts`, `src/app/(app)/institute/students/actions.tsx`, `src/lib/nav.ts`, `src/app/(app)/dashboard/page.tsx`, `e2e/` |
| **2026-12-02** | Agent | Completed P7 Operations Ledger UI polish across Phases 1–9 (`2f15b9c`..`0d94a87`) on `feat/p7-ui-ux`, marking `WO-UI-REG` (`eb4f1a2`) and `WO-UI-SHIFTS` (`9b3ba26`) DONE. Verified with `33/33` Playwright E2E and `npm run preflight` (`ALL GATES PASSED`). | `docs/ui/DESIGN.md`, `src/app/(app)/`, `e2e/phase1..phase9` |
| **2026-11-30** | Agent | Batch 3B-1 Fee Ledger Integrity implemented on `fix/p1-audit-remediation`. Receipt sequences, refund/void/cheque, Decimal money, DELETE 405. Pending owner review. No merge/push. Batch 3B-2 not started. | `src/lib/institute/fee-ledger.ts`, `src/app/api/fees/`, `docs/reports/BATCH-3B1-VERIFICATION.md` |
| **2026-11-21** | Owner | Applied Owner Directive **WO-ATT-REG Amendment (M1 Fix)**: Full escalation chain & self-approval gates (Manager self-approval -> 403; HR approving own request -> 403 unless Super Admin; Manager request approved by HR of company). | `src/app/api/attendance/regularisation/[id]/route.ts`, `tests/app/api/attendance-regularisation.test.ts` |
| **2026-11-21** | Owner | Applied **OD-A1 Window Amendment (Ruling 10B)**: Enforced fixed 30-day window for regularisation across all companies; updated schema default and route gate. | `prisma/schema.prisma`, `src/app/api/attendance/regularisation/route.ts` |
| **2026-11-21** | Owner | Applied **OD-P1 Binding Directive (Payroll Calendar Engine)**: Zero hardcoding of 28/29/30/31 days; dynamic `date-fns` calendar engine supporting `1ST_TO_MONTH_END` and `26TH_TO_25TH` cycles with automatic leap-year February (28/29) handling across month boundaries. | `src/lib/payroll/cycle.ts`, `src/lib/payroll/index.ts`, `tests/lib/payroll/cycle.test.ts` |
| **2026-11-21** | Owner | Formally created `docs/ROADMAP.md` as the centralized living execution plan for UniHR. | `docs/ROADMAP.md`, `README.md`, `docs/README.md` |
| **2026-11-21** | Owner | Approved `WO-ATT-REG`: Implemented Missed Punch Regularisation API (OD-A1 date window, OD-A3 payroll lock, OD-A5 daily limit). Recalculation runs inside transaction with audit log. | `src/app/api/attendance/regularisation/`, `tests/app/api/attendance-regularisation.test.ts` |
| **2026-11-21** | Owner | Step 4.6 completed: Added Shift & Holiday Admin APIs with referential integrity check on delete and single default shift enforcement. | `src/app/api/shifts/`, `src/app/api/holidays/`, `tests/app/api/shifts-holidays.test.ts` |
| **2026-11-20** | Owner | Step 4.5 completed: Routed biometric sync (`POST /api/attendance/sync`) through `classifyDay()` matching web check-in. | `src/app/api/attendance/sync/route.ts` |
| **2026-11-20** | Owner | Step 4.4 completed: Added additive classification fields (`lateMinutes`, `earlyExitMinutes`, `otMinutes`, `isLop`, `shiftId`, `classifiedAt`) to `Attendance`. | `src/app/api/attendance/route.ts` |
