# PHASE 09A — Complete HRMS Master Gap Audit & Architecture Inventory

- **Project:** LEAN CUBE HRMS
- **Workspace:** `X:\LEAN-HRM`
- **Branch / Baseline:** `main @ bbda4f23f3ba655f4b98202775fd057f26a49275` (`bbda4f2`)
- **Audit Date:** 2026-12-20
- **Audit Type:** Read-only, evidence-based architecture, feature, database, role, gate, and test inventory
- **Excluded from counts:** `node_modules`, `.next`, `.git`, `local-backup`, `.playwright`, third-party skill source code

---

## 1. Executive Summary

Independent recount matches the previous structural baseline exactly:

| Metric | Previous Baseline | Verified Count | Delta / Notes |
| --- | --- | --- | --- |
| Page routes (`page.tsx`) | 42 | **42** | 37 authenticated `(app)` pages + 5 public/auth pages (including `/` root redirect); 6 dynamic routes |
| Layout files (`layout.tsx`) | 4 | **4** | Root, `(app)`, `(app)/payroll`, `(app)/institute` |
| Loading files (`loading.tsx`) | 15 | **15** | 22 authenticated pages still lack route-level `loading.tsx` |
| Error boundaries (`error.tsx`) | 1 | **1** | Only `src/app/(app)/payroll/settlement/error.tsx` |
| API route files (`route.ts`) | — | **129** | Grouped across 40 `/api/*` segments |
| API HTTP methods exported | — | **202** | GET/POST/PATCH/PUT/DELETE across all 129 files |
| Client components (`'use client'`) | — | **129** | Includes `src/components/` and co-located `*-client.tsx` |
| App Router server files (`src/app/**/*.tsx`) | — | **60** | Non-client TSX files under `src/app/` |
| Shared UI primitives (`src/components/ui/`) | — | **22** | shadcn/ui + Radix primitives |
| React hooks (`src/hooks/` / `use*.ts`) | — | **2** | Standalone hook modules |
| Prisma models | — | **68** | Plus `_prisma_migrations` bookkeeping table (= 69 DB tables post-08B.4G) |
| Prisma migrations | 36 | **36** | 36 applied, 0 pending, 0 failed on `unihr-db` |
| Empty files in `src/` | — | **0** | No zero-byte source files |
| `UniHR` branding references in `src/` | — | **26** | Residual legacy branding |

**Architecture classification:** **Single-repository modular monolith** (Next.js 16.4.5 App Router + React 19.3.1 + TypeScript 5.9.3 + Tailwind 4 + shadcn/ui + PostgreSQL 16 + Prisma 6.19.3 + NextAuth v4 JWT credentials). There are no workspace packages or separate deployable microservices; domain logic is organized into `src/lib/<domain>/` modules consumed by App Router Server Components and API Route Handlers. Local Docker HTTPS uses `caddy:2-alpine` (`deploy/Caddyfile.local` + `docker-compose.local-https.yml`) bound to `127.0.0.1:3443`.

---

## 2. Architecture Diagram

```mermaid
flowchart TB
  subgraph Clients["Clients (Loopback / Browser)"]
    BDev["Browser -> http://localhost:3001 (next dev)"]
    BDocker["Browser -> https://unihr-docker.localhost:3443"]
  end

  subgraph Edge["Edge / Proxy Layer"]
    Caddy["Caddy 2 Local HTTPS (unihr-local-proxy)\nTLS internal CA | X-Forwarded-Proto: https"]
    ProxyMW["Next.js Proxy Middleware (src/proxy.ts)\nCSP nonce | JWT redirect | checkPageAccess()"]
  end

  subgraph App["Next.js 16 Modular Monolith"]
    Pages["42 App Router Pages\n37 (app) + 5 public/auth"]
    Layouts["4 Layouts\nroot, (app), payroll gate, institute gate"]
    APIs["129 API Route Files (202 methods)\nrequireAuth/requireCompanyMailActor + Zod + handle()"]
    Domain["Domain Services (src/lib/*)\nattendance, leave, payroll, settlement,\ninstitute, documents, company-mail, assets, training"]
    Gates["Feature Gates (src/lib/feature-gates.ts)\nENABLE_PAYROLL, ENABLE_INSTITUTE,\nENABLE_DEMO_MODULES, ENABLE_COMPANY_MAIL"]
    Auth["NextAuth v4 (src/lib/auth.ts)\nscrypt | JWT + live tokenVersion check"]
  end

  subgraph Data["Persistence & External"]
    PG["PostgreSQL 16 (unihr-db)\n68 Prisma models | 36 migrations"]
    S3["Document Storage (src/lib/s3.ts)\nPresigned upload / mock local dev"]
    Mail["Email / Zoho Mail (src/lib/mail.ts,\nsrc/lib/company-mail/*)"]
    Cron["External Scheduler (DISABLED)\nPOST /api/internal/jobs/salary-effective-notifications"]
  end

  BDev --> ProxyMW
  BDocker --> Caddy --> ProxyMW
  ProxyMW --> Layouts --> Pages
  ProxyMW --> APIs
  Pages --> Domain
  APIs --> Domain
  Pages --> Gates
  APIs --> Gates
  APIs --> Auth
  Domain --> PG
  Domain --> S3
  Domain --> Mail
  Cron -. "503 until secret & cutoff set" .-> APIs
```

---

## 3. Complete Page Inventory (42 Routes)

Status legend:
- `VERIFIED` — Auth/guard/DB/runtime verified in this environment
- `IMPLEMENTED BUT NOT VERIFIED` — Code and routes exist, not end-to-end verified in browser for all states
- `PARTIAL` — Working implementation exists, but known approved requirements are missing or incomplete
- `GATED` — Implemented behind a feature flag that is OFF in Docker production mode (`ENABLE_PAYROLL`, `ENABLE_INSTITUTE`, `ENABLE_COMPANY_MAIL`)

### 3.1 Public & Authentication (5)

| Route | Source File | Roles | Loading / Error | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| `/` | `src/app/page.tsx` | All | — | VERIFIED | Authenticated redirects: `SUPER_ADMIN -> /companies`, others `-> /dashboard`; unauthenticated `-> /login` |
| `/login` | `src/app/login/page.tsx` | Public | — | VERIFIED | Credentials login; HTTPS enforced in production (`src/lib/auth.ts`) |
| `/forgot-password` | `src/app/forgot-password/page.tsx` | Public | — | IMPLEMENTED BUT NOT VERIFIED | Backed by `POST /api/auth/forgot-password` + `PasswordResetToken` |
| `/reset-password` | `src/app/reset-password/page.tsx` | Public | — | IMPLEMENTED BUT NOT VERIFIED | Backed by `POST /api/auth/reset-password` |
| `/offline` | `src/app/offline/page.tsx` | Public | — | IMPLEMENTED BUT NOT VERIFIED | PWA offline fallback |

### 3.2 Core (7)

| Route | Source File | Roles | Loading / Error | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| `/dashboard` | `src/app/(app)/dashboard/page.tsx` | All 4 | `loading.tsx` | VERIFIED | Role-aware dashboard; pending visual redesign per `docs/HRMS-TRACKER.md` |
| `/companies` | `src/app/(app)/companies/page.tsx` | SA, CA, HR | — | VERIFIED | Company list (`LQS`, `LKE`, `YBW`) |
| `/companies/[id]` | `src/app/(app)/companies/[id]/page.tsx` | SA, CA, HR | — | IMPLEMENTED BUT NOT VERIFIED | Dynamic company detail view |
| `/employees` | `src/app/(app)/employees/page.tsx` | SA, CA, HR | `loading.tsx` | PARTIAL | Search works, but no dedicated employee profile route, no server-side pagination on page (`src/app/(app)/employees/page.tsx`), no education/work-history CRUD UI |
| `/accounts` | `src/app/(app)/accounts/page.tsx` | SA only | — | IMPLEMENTED BUT NOT VERIFIED | Account provisioning & password reset |
| `/profile` | `src/app/(app)/profile/page.tsx` | All 4 | — | IMPLEMENTED BUT NOT VERIFIED | Self-service profile & password change |
| `/audit` | `src/app/(app)/audit/page.tsx` | SA, CA, HR | — | VERIFIED | Audit log viewer backed by `GET /api/audit` |

### 3.3 Attendance & Schedule Settings (4)

| Route | Source File | Roles | Loading / Error | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| `/attendance` | `src/app/(app)/attendance/page.tsx` | All 4 | `loading.tsx` | PARTIAL | Includes regularisation & late-punch queue; missing 3-late-marks-per-half-day rule, 4-hour half-day rule, and 2-hour cancellation workflow |
| `/settings/shifts` | `src/app/(app)/settings/shifts/page.tsx` | SA, CA, HR | `loading.tsx` | IMPLEMENTED BUT NOT VERIFIED | Shift CRUD + assignments |
| `/settings/holidays` | `src/app/(app)/settings/holidays/page.tsx` | SA, CA, HR | `loading.tsx` | IMPLEMENTED BUT NOT VERIFIED | Holiday CRUD |
| `/settings/week-off` | `src/app/(app)/settings/week-off/page.tsx` | SA, CA, HR | `loading.tsx` | IMPLEMENTED BUT NOT VERIFIED | Configurable week-off policy & overrides |

*Note:* Regularisation has no standalone page route; it is embedded in `/attendance` and backed by `/api/attendance/regularisation` and `/api/attendance/regularisation/[id]`.

### 3.4 Leave (3)

| Route | Source File | Roles | Loading / Error | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| `/leaves` | `src/app/(app)/leaves/page.tsx` | All 4 | `loading.tsx` | PARTIAL | Apply/list/cancel leave; missing sandwich rules and probation restrictions |
| `/leaves/approvals` | `src/app/(app)/leaves/approvals/page.tsx` | SA, CA | `loading.tsx` | VERIFIED | HR correctly redirected to `/dashboard` |
| `/settings/leave-accrual` | `src/app/(app)/settings/leave-accrual/page.tsx` | SA, CA, HR | `loading.tsx` | IMPLEMENTED BUT NOT VERIFIED | Accrual rules & ledger runner |

### 3.5 Payroll & Salary (8)

| Route | Source File | Roles | Loading / Error | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| `/payroll` | `src/app/(app)/payroll/page.tsx` | All 4 (when enabled) | — | GATED | Gated by `ENABLE_PAYROLL` in `src/app/(app)/payroll/layout.tsx` |
| `/payroll/[id]/slip` | `src/app/(app)/payroll/[id]/slip/page.tsx` | Scoped | — | GATED | Gated by `PayrollLayout` |
| `/payroll/settlement` | `src/app/(app)/payroll/settlement/page.tsx` | SA, HR | `loading.tsx`, `error.tsx` | GATED | Only page with a route `error.tsx` |
| `/payroll/settlement/[id]` | `src/app/(app)/payroll/settlement/[id]/page.tsx` | SA, HR | — | GATED | Full & Final case detail |
| `/settings/payroll` | `src/app/(app)/settings/payroll/page.tsx` | SA, CA | `loading.tsx` | IMPLEMENTED BUT NOT VERIFIED | Policy versions & readiness tabs (outside `/payroll/layout.tsx` gate) |
| `/settings/payroll/salary-structures` | `src/app/(app)/settings/payroll/salary-structures/page.tsx` | SA, CA | — | IMPLEMENTED BUT NOT VERIFIED | Directory, proposals, templates drawer, drafts, archive/restore |
| `/salary-zone` | `src/app/(app)/salary-zone/page.tsx` | All 4 | — | VERIFIED | Self-service salary view; intentionally independent of `ENABLE_PAYROLL` |
| `/salary-zone/payslips/[id]/print` | `src/app/(app)/salary-zone/payslips/[id]/print/page.tsx` | Scoped | — | IMPLEMENTED BUT NOT VERIFIED | Printable payslip view |

*Note:* Salary Templates and Salary History are embedded tabs/drawers inside `/settings/payroll/salary-structures` and `/salary-zone`. Salary Notification delivery is backend-only (`POST /api/internal/jobs/salary-effective-notifications`, currently disabled returning `503`).

### 3.6 Institute (`YBW`, 8)

All `/institute/**` pages are gated by `ENABLE_INSTITUTE` + `YBW` scope in `src/app/(app)/institute/layout.tsx` (OFF in Docker prod mode; ON in `.env.development.local`).

| Route | Source File | Roles | Loading / Error | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| `/institute/students` | `src/app/(app)/institute/students/page.tsx` | SA, CA, HR (YBW) | `loading.tsx` | GATED (Docker) / PARTIAL | Rich directory with server pagination, filters, export |
| `/institute/students/new` | `src/app/(app)/institute/students/new/page.tsx` | SA, CA, HR (YBW) | `loading.tsx` | GATED (Docker) / IMPLEMENTED BUT NOT VERIFIED | Multi-step registration + draft saving |
| `/institute/students/drafts/[draftId]` | `src/app/(app)/institute/students/drafts/[draftId]/page.tsx` | SA, CA, HR (YBW) | `loading.tsx` | GATED (Docker) / IMPLEMENTED BUT NOT VERIFIED | Resume draft workflow |
| `/institute/students/[id]` | `src/app/(app)/institute/students/[id]/page.tsx` | SA, CA, HR (YBW) | `loading.tsx` | GATED (Docker) / IMPLEMENTED BUT NOT VERIFIED | Profile, educations, skills, certs, fees, assessments, docs, history |
| `/institute/courses` | `src/app/(app)/institute/courses/page.tsx` | SA, CA, HR (YBW) | — | GATED (Docker) / IMPLEMENTED BUT NOT VERIFIED | Courses & batches |
| `/institute/assessments` | `src/app/(app)/institute/assessments/page.tsx` | SA, CA, HR (YBW) | — | GATED (Docker) / IMPLEMENTED BUT NOT VERIFIED | Assessments & results |
| `/institute/fees` | `src/app/(app)/institute/fees/page.tsx` | SA, CA, HR (YBW) | — | GATED (Docker) / **PARTIAL (POLICY CONFLICT)** | HR currently has fee access and refunds exist (`POST /api/fees/refund`), conflicting with owner policy (Admin-only collection + refund prohibition) |
| `/institute/placements` | `src/app/(app)/institute/placements/page.tsx` | SA, CA, HR (YBW) | — | GATED (Docker) / PARTIAL | Basic placement CRUD; missing external candidates, multi-interview history, referrals, offer lifecycle |

### 3.7 Other Modules (7)

| Route | Source File | Roles | Loading / Error | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| `/recruitment` | `src/app/(app)/recruitment/page.tsx` | SA, CA, HR | — | IMPLEMENTED BUT NOT VERIFIED | Jobs & applications |
| `/performance` | `src/app/(app)/performance/page.tsx` | All 4 | — | IMPLEMENTED BUT NOT VERIFIED | Reviews & KPIs |
| `/training` | `src/app/(app)/training/page.tsx` | SA, CA, HR | — | IMPLEMENTED BUT NOT VERIFIED | Employee training (independent of Institute gate) |
| `/assets` | `src/app/(app)/assets/page.tsx` | SA, CA, HR | — | IMPLEMENTED BUT NOT VERIFIED | Asset register, issue/return |
| `/announcements` | `src/app/(app)/announcements/page.tsx` | All 4 | — | IMPLEMENTED BUT NOT VERIFIED | Create, update, archive |
| `/company-mail` | `src/app/(app)/company-mail/page.tsx` | All 4 | — | GATED | Controlled by `ENABLE_COMPANY_MAIL` |
| `/work-reports` | `src/app/(app)/work-reports/page.tsx` | All 4 | — | IMPLEMENTED BUT NOT VERIFIED | Daily EOD reports & comments |

---

## 4. API and Backend Mapping (129 Route Files / 202 Methods)

| API Segment | Files | Methods | Primary Auth Guard | Notes |
| --- | --- | --- | --- | --- |
| `/api/students` | 19 | 26 | `requireAuth` | Directory, export, profile sub-resources, archive/restore, correct-id, resume-readiness |
| `/api/payroll` | 14 | 19 | `requireAuth` | Runs, exceptions, PDF, revert, adjustments, F&F settlement |
| `/api/salary-structures` | 14 | 19 | `requireAuth` | Proposals, submit/approve/reject, compare, copy, export, history, preview, templates + archive/restore |
| `/api/company-mail` | 9 | 9 | `requireCompanyMailActor` | Own-mailbox OAuth connect/disconnect/sync/send/messages/attachments |
| `/api/attendance` | 6 | 11 | `requireAuth` / biometric key | Punches, sync, regularisation, late-punches queue |
| `/api/auth` | 5 | 6 | Public / NextAuth | `[...nextauth]`, change-password, clear-session, forgot/reset |
| `/api/documents` | 5 | 5 | `requireAuth` (except dev mock-upload) | Presign, download, expiring list, mock-upload |
| `/api/salary-zone` | 5 | 5 | `requireAuth` | Personal salary, history, payslips list/PDF, structure PDF |
| `/api/assets` | 4 | 6 | `requireAuth` | CRUD, issue, return |
| `/api/fees` | 4 | 7 | `requireAuth` | CRUD, cheque, void, **refund** (policy conflict with refund prohibition; HR currently included) |
| `/api/student-drafts` | 4 | 7 | `requireAuth` | Draft CRUD, doc delete, submit |
| `/api/announcements` | 3 | 4 | `requireAuth` | List, create, patch, archive |
| `/api/leaves` | 3 | 4 | `requireAuth` | List, create, balance, approve/reject/cancel |
| `/api/calendar` | 2 | 5 | `requireAuth` | Overrides & week-off |
| `/api/employees` | 2 | 4 | `requireAuth` | List/create/patch, quick-profile |
| `/api/holidays` | 2 | 5 | `requireAuth` | CRUD |
| `/api/shifts` | 2 | 5 | `requireAuth` | CRUD |
| `/api/training` | 2 | 3 | `requireAuth` | List/create/patch |
| `/api/users` | 2 | 2 | `requireAuth` | Create user, reset password |
| `/api/work-reports` | 2 | 3 | `requireAuth` | List/create/patch |
| Single-file segments (20) | 20 | 45 | `requireAuth` (except `health`, `internal/jobs`) | `applications` (3), `assessments` (4), `assignments` (3), `audit` (1), `batches` (4), `companies` (2), `courses` (4), `enroll` (1), `export/[type]` (1), `health` (1), `internal/jobs/salary-effective-notifications` (1), `jobs` (3), `kpis` (3), `leave/accrual` (2), `notifications` (2), `placements` (4), `profile` (1), `reviews` (3), `settings/payroll` (2), `shift-assignments` (2) |

**Routes not calling `requireAuth` directly (verified non-gaps unless noted):**
- Public/auth: `/api/health`, `/api/auth/[...nextauth]`, `/api/auth/clear-session`, `/api/auth/forgot-password`, `/api/auth/reset-password`
- Dedicated wrapper: all 9 `/api/company-mail/*` routes use `requireCompanyMailActor()` (`src/lib/company-mail/authz.ts`)
- Machine auth: `POST /api/internal/jobs/salary-effective-notifications` (Bearer secret; returns `503` when disabled)
- Dev mock upload: `PUT /api/documents/mock-upload` (development storage path)

---

## 5. Database Model Mapping (68 Prisma Models)

All 68 models exist in `prisma/schema.prisma` and match PostgreSQL `unihr` with **zero schema drift** (`prisma migrate diff` exit `0`).

| Domain | Models (Count) | Fresh-Dev Populated Rows | Classification |
| --- | --- | --- | --- |
| Core / Tenant / Auth | `Company`, `Department`, `User`, `Employee`, `EmployeeCompanyAssignment`, `UserCompanyScope`, `PasswordResetToken`, `EmailLog`, `AuditLog`, `Notification`, `Announcement`, `Document`, `DocumentSequence` (13) | `Company` (3), `User` (13), `Employee` (13), `EmployeeCompanyAssignment` (13), `UserCompanyScope` (9); others 0 | Active core schema; zero-row tables reflect fresh dev data |
| Attendance & Calendar | `Attendance`, `Shift`, `EmployeeShiftAssignment`, `Holiday`, `AttendanceRegularisation`, `CalendarOverride`, `LatePunchQueue`, `AttendanceSummary` (8) | `Shift` (3); others 0 | Active schema; `AttendanceSummary` feeds payroll |
| Leave | `LeaveType`, `LeaveAccrualRule`, `LeaveBalance`, `LeaveAccrualRun`, `LeaveAccrualLedger`, `LeaveRequest` (6) | `LeaveType` (9), `LeaveBalance` (26), `LeaveAccrualLedger` (26); others 0 | Active schema |
| Payroll & Salary | `Payroll`, `CompanyPayRule`, `CompanyPayRuleVersion`, `SalaryNotificationDelivery`, `SalaryStructure`, `SalaryComponent`, `SalaryStructureProposal`, `SalaryProposalComponent`, `SalaryTemplate`, `EmployeeSalaryRevision`, `StatutoryProfile`, `PayrollRun`, `PayrollLine`, `PayrollAdjustment`, `FullAndFinalCase`, `FullAndFinalLineItem` (16) | All 0 (fresh dev) | New 08B.4G tables present & empty; `Payroll` / `PayrollRun` / `FullAndFinal*` gated by `ENABLE_PAYROLL`; `SalaryNotificationDelivery` gated by scheduler config |
| Work Reports / ATS / Performance | `DailyWorkReport`, `WorkReportComment`, `JobOpening`, `JobApplication`, `PerformanceReview`, `KPI` (6) | All 0 | Active modules; fresh dev empty |
| Institute (`YBW`) | `Student`, `StudentEducation`, `StudentCareerPreference`, `StudentSkill`, `StudentCertification`, `StudentDraft`, `Course`, `Batch`, `StudentEnrollment`, `FeePayment`, `Assessment`, `AssessmentResult`, `Placement` (13) | `Student` (1); others 0 | Gated in Docker prod mode (`ENABLE_INSTITUTE`); enabled in `.env.development.local` |
| Company Mail | `CompanyMailOAuthState`, `CompanyMailAccount`, `CompanyMailMessage` (3) | All 0 | Gated by `ENABLE_COMPANY_MAIL` |
| Assets & Training | `Asset`, `AssetAssignment`, `EmployeeTraining` (3) | All 0 | Active modules; fresh dev empty |

---

## 6. Role and Permission Matrix

Active roles: `SUPER_ADMIN` (1), `COMPANY_ADMIN` (6), `HR` (3), `EMPLOYEE` (3). Legacy `MANAGER` role: **0 accounts**, **0 code references in `src/`**. `Employee.managerId` reporting hierarchy remains intact (`9/13` employees). Students have no portal authentication.

| Module | `SUPER_ADMIN` | `COMPANY_ADMIN` | `HR` | `EMPLOYEE` | Notes / Discrepancies |
| --- | --- | --- | --- | --- | --- |
| Companies (`LQS`, `LKE`, `YBW`) | All | Scoped | Scoped | Redirect | Verified |
| Accounts (`/accounts`) | Full | Redirect | Redirect | Redirect | Verified |
| Employees (`/employees`) | All | Scoped | Scoped | Redirect (`/api/employees` returns `[]`) | Verified |
| Attendance (`/attendance`) | All | Scoped | Scoped | Own | Verified |
| Leave Approvals (`/leaves/approvals`) | All | Scoped | Redirect | Redirect | Verified |
| Payroll Settings & Salary Structures | All | Scoped | Redirect | Redirect | Outside `/payroll` gate |
| SalaryZone (`/salary-zone`) | Own | Own | Own | Own | Independent of `ENABLE_PAYROLL` |
| Full & Final (`/payroll/settlement`) | Gated | Redirect | Gated | Redirect | Nav shows `SUPER_ADMIN`, `HR` only |
| Institute Fees (`/institute/fees`, `/api/fees`) | Gated/All | Gated/YBW | **Currently allowed** | Redirect | **Discrepancy:** owner tracker mandates removing HR collection rights and disabling refunds |
| Audit Log (`/audit`) | All | Scoped | Scoped | Redirect | Verified |

---

## 7. Feature-Gate Matrix

Source: `src/lib/feature-gates.ts` (fail-closed: only case-insensitive `'true'` enables a flag).

| Flag / Setting | Local Dev (`:3001`) | Docker Prod-Mode (`:3443`) | Intended Production | Effective Behavior |
| --- | --- | --- | --- | --- |
| `ENABLE_PAYROLL` | Unset (OFF) | Unset (OFF) | Explicit opt-in after CA rules & simulation | Gates `/payroll/**` layout and operational payroll APIs |
| `ENABLE_INSTITUTE` | `true` (`.env.development.local`) | Unset (OFF) | Explicit opt-in for `YBW` | Gates `/institute/**` layout & Institute APIs |
| `ENABLE_DEMO_MODULES` | Unset (OFF) | Always `false` in `NODE_ENV=production` | Always `false` | Dev-only shortcut |
| `ENABLE_COMPANY_MAIL` | Unset (OFF) | Unset (OFF) | Explicit opt-in | Gates `/company-mail` |
| `SALARY_JOB_SECRET` + `SALARY_NOTIFICATIONS_FROM` | Unset (OFF) | Unset (OFF) | External secret + future cutoff date | Job endpoint returns `503 {"error":"Job disabled"}` |

---

## 8. Module Completion Status (Checklist-Based)

Counts reflect verified requirements against the owner checklist in `docs/HRMS-TRACKER.md` and Section 8 of the Phase 09A brief (denominator = tracked checklist items per module; no arbitrary percentages).

| Module | Verified | Impl. Not Verified | Partial | Missing | Gated | Total Items |
| --- | --- | --- | --- | --- | --- | --- |
| Auth & Session (Docker HTTPS + dev) | 4 | 2 | 0 | 0 | 0 | 6 |
| Employees | 1 | 1 | 2 | 5 | 0 | 9 |
| Attendance & Leave | 1 | 3 | 1 | 4 | 0 | 9 |
| Student Management (`YBW`) | 0 | 1 | 2 | 4 | (Docker) | 7 |
| Student Finance (`YBW`) | 0 | 0 | 2 | 8 | (Docker) | 10 |
| Payroll & Salary | 2 | 4 | 1 | 2 | 1 | 10 |

---

## 9. Missing Business Workflows (Cross-Reference)

### Employee Management
- **Partial:** Basic employee CRUD & company-wise assignments exist; search works on `/employees`.
- **Missing:** Dedicated `/employees/[id]` profile page, educational qualifications, employment history, full document lifecycle, database-level pagination on `/employees`, and sample spreadsheet field mapping.

### Attendance & Leave
- **Partial:** Shifts, holidays, week-off policy, regularisation, accrual rules & ledger exist.
- **Missing (no hits in `src/`):** Three late marks = one half-day rule, four-hour half-day eligibility, sandwich leave rules, two-hour cancellation workflow, probation leave restrictions. `LEAVE_ENCASHMENT` exists only as a F&F line category constant (`src/lib/constants.ts:28`), not a standalone workflow.

### Student Management (`YBW`)
- **Partial:** Directory, registration, drafts, profile, documents, resume readiness, archive/restore exist.
- **Missing:** External placement candidates, shared candidate details, multiple interview history, company referrals, full offer received/accepted/declined/joined lifecycle.

### Student Finance (`YBW`)
- **Policy conflict / active gap:** `src/app/api/fees/route.ts` and `src/app/api/fees/refund/route.ts` still grant `ROLES.HR` access and support `REFUND` (`src/lib/institute/fee-ledger.ts`).
- **Missing:** Individual per-student course fee overrides, custom discounts, flexible installments, manual due dates, overdue tracking, manual GST dropdown, collections dashboard, receipt printing enhancements.

### Payroll & Salary
- **Verified/Implemented:** Company policy versions, salary structures/proposals/templates/drafts/archive, SalaryZone, notification delivery ledger (`0` rows, scheduler disabled).
- **Missing/Pending:** Approved CA rules for PF/ESI/PT/TDS, annual CTC breakdown after statutory config, payroll simulation & reconciliation, operational activation (`ENABLE_PAYROLL`).

---

## 10. Technical Debt Inventory

- **Empty source files:** `0`.
- **Oversized files (> 800 lines, top 10):**
  1. `src/app/api/payroll/route.ts` (1,845 lines)
  2. `src/lib/institute/student-directory.ts` (1,610 lines)
  3. `src/components/institute/students/student-directory-client.tsx` (1,373 lines)
  4. `src/app/(app)/settings/payroll/salary-structures/configure-salary-drawer.tsx` (1,292 lines)
  5. `src/lib/validation.ts` (1,203 lines)
  6. `src/components/institute/students/profile-edit/career-skills-edit-drawers.tsx` (1,201 lines)
  7. `src/lib/payroll/salary-structure.ts` (1,197 lines)
  8. `src/lib/payroll/salary-export.ts` (1,148 lines)
  9. `src/components/institute/students/profile-edit/overview-edit-drawers.tsx` (1,144 lines)
  10. `src/app/(app)/salary-zone/salary-zone-client.tsx` (1,045 lines)
- **Error boundaries:** Only 1 `error.tsx` across 37 authenticated pages (`src/app/(app)/payroll/settlement/error.tsx`).
- **Loading skeletons:** 15 `loading.tsx` files across 37 authenticated pages.
- **Branding:** `26` remaining `UniHR` occurrences inside `src/`.
- **Deprecated config:** `package.json#prisma` triggers Prisma 7 deprecation warning (migrate to `prisma.config.ts` in a future maintenance task).
- **Local artifacts:** `.playwright/` is `1.86 GB` (now excluded from Docker context via `.dockerignore`, retained locally).

---

## 11. Test Coverage Audit

| Suite Location | Files | Approx. Test Cases (`it`/`test`) | Notes |
| --- | --- | --- | --- |
| `tests/app/api` | 46 | 228 | API route handler coverage |
| `tests/lib/payroll` | 25 | 242 | Strongest unit coverage in repo |
| `tests/lib` (root) | 17 | 136 | Shared helpers & core lib |
| `tests/lib/institute` | 12 | 58 | Fee ledger, scope, student views |
| `tests/lib/attendance` | 5 | 38 | Classification, locks, shifts |
| `tests/lib/settlement` | 6 | 33 | F&F calculations |
| `tests/lib/leave` | 2 | 27 | Accrual rules |
| `tests/app/settings` | 5 | 21 | Settings routes |
| `tests/lib/assets` | 1 | 18 | Asset register |
| `tests/app/dashboard` | 3 | 14 | Dashboard |
| `tests/lib/calendar` & `training` & `announcements` & `shared` & `shifts` & `employees` & `scripts` & `unit/api` | 10 | 72 | Focused unit tests |
| **`tests/integration`** | **43** | **219** | Matches previous reported baseline exactly |
| **`e2e` (Playwright)** | **31** | **81** | ~81 static `test()` calls (previous baseline 88 includes dynamic/parameterized cases) |

**Key gaps:** No automated coverage for unimplemented policies (sandwich leave, 3-late-marks half-day, probation restrictions, custom discounts/GST), limited `error.tsx` coverage, and no mobile-viewport visual audit across all 37 app pages.

---

## 12. Recommended Next Development Order (Phase 09B+)

Aligned with `docs/HRMS-TRACKER.md`:
1. **Student Finance policy alignment** — Remove `HR` collection rights & disable refunds in UI/API, preserve history, add custom fee/discount/installment/GST/receipts/dashboard.
2. **Employees expansion** — Map sample spreadsheet fields, add `/employees/[id]` profile, education/work history, docs lifecycle, and DB-level pagination.
3. **Attendance & Leave policies** — Clarify exact owner rules (3 late marks, 4-hr half-day, sandwich, 2-hr cancel, carry-forward/encashment, probation) before implementation.
4. **Student Placement pipeline** — External candidates, shared details, unlimited interviews, referrals, offer lifecycle.
5. **Statutory Payroll & Simulation** — CA-approved PF/ESI/PT/TDS rules, annual CTC breakdown, simulation/reconciliation, then separate owner approval for `ENABLE_PAYROLL`.
6. **UI/UX & Resilience pass** — Add missing `loading.tsx` / `error.tsx` boundaries, clean up 26 `UniHR` branding strings, and execute page-by-page redesign.
