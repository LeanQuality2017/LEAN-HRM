# UniHR (LEAN-HRM) — Developer Handover & System Architecture Guide

**Version:** 2.2 (Verified Architecture & Multi-Company Baseline)  
**Target Audience:** Any incoming software engineer, technical lead, or auditor.  
**Objective:** Provide a 100% complete, zero-ambiguity understanding of the UniHR platform from first principles.

---

## 1. Executive Project Overview

**UniHR** is a unified multi-company Human Resource Management System (HRMS) built for a commercial group of three interconnected companies:
1. **LeanQuality Solutions India Pvt. Ltd. (`LQS`)**: Standard software & IT services enterprise (formerly `ALPHA`).
2. **Lean K (KEI) Services (I) Pvt. Ltd. (`LKE`)**: Standard consulting and operations enterprise (formerly `BETA`).
3. **Ybroworlld Placement Institute (`YBW`)**: A training and placement institute that manages both conventional employees (instructors/staff) and a full educational pipeline (students, courses, batches, fees, assessments, and corporate placements).

### Core System Capabilities
- **Multi-Tenant / Multi-Company Separation**: Unified login for all employees, HR, and executives across group companies with strict cryptographic and database tenant isolation.
- **Attendance & Shift Classification Engine**: Real-time evaluation of web and biometric punches against shift windows, grace periods, overnight cutoffs, overtime, and holiday schedules.
- **Leave Management & Balances**: Transactional leave requests, balance tracking with carry-forward, accrual rules, and automatic LEAVE attendance record generation.
- **Payroll Engine v2**: Deterministic statutory payroll (TDS regimes, PF, ESI, professional tax) calculated strictly using `Prisma.Decimal` arbitrary-precision arithmetic.
- **Recruitment (ATS)**: Job openings, applicant tracking, and status pipeline.
- **Performance & Reviews**: Key Performance Indicators (KPIs), manager/employee reviews, and ratings.
- **Work Reports**: Daily End-of-Day (EOD) work reports reviewed and commented on by reporting managers.
- **Institute Pipeline**: Student admissions, course enrollments, batch management, fee receipts, assessments, and corporate placements.
- **Audit & Governance**: Append-only transactional audit logging for all mutations and sensitive actions.

---

## 2. Technology Stack & Operational Baseline

| Layer | Technology | Version | Rationale & Rules |
| --- | --- | --- | --- |
| **Framework** | Next.js (App Router, Turbopack) | `16.4.5` | Standalone server output; App Router Route Handlers and Server Components. |
| **UI Library** | React | `19.3.1` | Modern server-component architecture. |
| **Language** | TypeScript | `5.9.3` | Strict type checking (`strict: true`, zero `any`, zero `@ts-ignore`). |
| **Styling** | Tailwind CSS + shadcn/ui | `4.3.3` | Functional, clean enterprise UI without bloated animations. |
| **Database** | PostgreSQL | `16` | Relational storage with foreign key constraints, check constraints, and compound unique keys. |
| **ORM** | Prisma ORM | `6.19.3` | Explicit schema migrations, strong typing, and transactional client. |
| **Authentication** | NextAuth.js | `4.24.15` | JWT session credentials provider; role and employeeId stored in session token. |
| **Password Hashing** | Node.js `node:crypto` (`scrypt`) | Native | Built-in salted scrypt hashing (`N=16384, r=8, p=1`). No external native dependencies. |
| **Validation** | Zod | `4.6.7` | Strict runtime schema parsing on every mutation endpoint via `validateBody()`. |
| **Testing** | Vitest & Playwright | `5.1.1` / `1.65.1` | Automated unit, integration, and end-to-end regression test suites. |

---

## 3. Domain Model & Database Schema

The schema is defined in `prisma/schema.prisma` across **48 models** (including Company, User, UserCompanyScope, Employee, EmployeeCompanyAssignment, Attendance, LeaveRequest, Payroll, Student, Course, Batch, StudentEnrollment, FeePayment, DocumentSequence, Assessment, Placement, AuditLog).

### Key Architectural Distinctions: Scope vs. Assignment
One of the most critical domain invariants in UniHR is the distinction between **administrative authority** and **employment link**:
- **`UserCompanyScope` (Administrative Authority)**: Dictates which companies a user is authorized to manage or view (e.g. an HR admin scoped to manage LQS and LKE).
- **`EmployeeCompanyAssignment` (Employment Link)**: Dictates which company an employee is formally employed by, their designation, joining date, and whether it is their primary employment.
- **Helper Contract (`src/lib/api-auth.ts`)**:
  - `getScopedCompanyIds(auth)`: Returns `null` for `SUPER_ADMIN` (unrestricted group-wide access), or `string[]` for scoped admins.
  - `assertCompanyInScope(companyId, scopedIds)`: Throws `ApiError(403, 'Forbidden: company out of scope')` if an admin attempts cross-tenant manipulation.

```
+-----------------------------------------------------------------------------------------+
|                                    DOMAIN ENTITIES                                      |
+-----------------------------------------------------------------------------------------+
|                                                                                         |
|   +-------------------+          +--------------------+          +------------------+   |
|   |      Company      |<---------| UserCompanyScope   |--------->|       User       |   |
|   |  (LQS/LKE/YBW)    |          | (Admin Authority)  |          | (Login / Auth)   |   |
|   +-------------------+          +--------------------+          +------------------+   |
|             ^                                                              ^            |
|             |                                                              |            |
|             |  +------------------------------+                            |            |
|             +--|  EmployeeCompanyAssignment   |                            |            |
|                |  (Employment Relationship)   |                            |            |
|                +------------------------------+                            |            |
|                               ^                                            |            |
|                               |                                            |            |
|                     +-------------------+                                  |            |
|                     |     Employee      |----------------------------------+            |
|                     | (Staff Profile)   |                                               |
|                     +-------------------+                                               |
|                               |                                                         |
|         +---------------------+---------------------+--------------------+              |
|         |                     |                     |                    |              |
|         v                     v                     v                    v              |
|  +--------------+      +--------------+      +--------------+     +--------------+      |
|  |  Attendance  |      | LeaveRequest |      |   Payroll    |     | DailyWorkRep |      |
|  |  (Punches)   |      |  & Balances  |      | (Engine v2)  |     |   (EODs)     |      |
|  +--------------+      +--------------+      +--------------+     +--------------+      |
|         |                                           |                                   |
|         v                                           v                                   |
|  +--------------+                            +--------------+                           |
|  | Shift/Holiday|                            |SalaryStruct/ |                           |
|  |  Engine      |                            |StatutoryProf |                           |
|  +--------------+                            +--------------+                           |
+-----------------------------------------------------------------------------------------+
```

---

## 4. Completed Engineering Roadmap (P1–P6 & Attendance Engine)

### Phase 1: Security Hardening & Zero-Trust Governance
1. **API Rate Limiting (`src/lib/rate-limit.ts`)**:
   - Durable atomic PostgreSQL-backed login rate limiter (`LoginRateLimit` table via `isLoginRateLimitedDb()` / `recordFailedLoginDb()`, using `INSERT ... ON CONFLICT ("key") DO UPDATE`):
     - Protects login (`src/lib/auth.ts`) and password step-up verification (`src/lib/api-auth.ts`): 5 failed attempts per `email + IP` per rolling 15 minutes.
     - Legacy in-memory helpers (`isLoginRateLimited`, `recordFailedLogin`) remain exported only for unit tests (zero production callers).
2. **Immutable Audit Logging (`src/lib/audit.ts`)**:
   - Centralized `logAudit()` function writing to `AuditLog`.
   - Records actor, action (from `AUDIT_ACTIONS`), entity, entityId, timestamp, and metadata snapshot.
   - Executes inside database transactions atomically alongside mutations.
3. **Strict Validation Pipeline (`src/lib/validation.ts`)**:
   - Every POST, PATCH, and mutation route parses untrusted input through Zod schemas using `validateBody()`.
   - Rejects unpadded time strings, malformed dates, invalid numbers, and unknown enum values with structured 400 errors.

### Phase 2: Biometric Sync Architecture (`/api/attendance/sync`)
- **Machine-to-Machine Authentication**: Protected via `x-api-key` header matching `process.env.BIOMETRIC_API_KEY`.
- **Timing-Safe Comparison**: Uses `crypto.timingSafeEqual` to prevent timing attacks.
- **Batch Processing with Individual Failure Isolation**: A batch of up to 500 punches is processed row-by-row; individual punch failures are captured in `errors[]` without aborting the batch.
- **Compound Uniqueness & Idempotent Upsert**:
  - Identified by `@@unique([employeeId, companyId, date])`.
  - Re-running punches does not duplicate records; merges non-null checkIn/checkOut and updates classification.

### Phase 3: Financial Precision, Exports & Security
- **Arbitrary Precision Money (`src/lib/payroll/money.ts`)**:
  - `Number` and `parseFloat` are strictly forbidden for financial calculations.
  - All currency calculations use `Prisma.Decimal` and Minor Unit conversions.
  - API serialization uses `serializeMoney()` ensuring money is transferred safely.
- **Formula Injection Mitigation**:
  - All CSV exports (`/api/export/[type]`) sanitize cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` by prefixing a single quote (`'`).

### Phase 4: Attendance & Shift Classification Engine
The attendance engine was migrated from hardcoded threshold checks to a pure, deterministic multi-timezone engine:
1. **Pure Classifier (`src/lib/attendance/classify.ts`)**:
   - Pure function `classifyDay({ dateKey, isHoliday, isWeekoff, punches, shift, timeZone })`.
   - Evaluates:
     - `lateMinutes`: Grace threshold calculation (`startTime + graceMinutes`).
     - `earlyExitMinutes`: Punch-out before `endTime`.
     - `otHours`: Calculated beyond shift duration.
     - `isLop`: Marked true if absent without an approved leave.
     - Status: `PRESENT`, `LATE`, `HALF_DAY`, `ABSENT`, `ON_LEAVE`, `HOLIDAY`, `WEEK_OFF`.
2. **Shift Resolution Cascade (`src/lib/attendance/resolveShift.ts`)**:
   - Checks active `EmployeeShiftAssignment` covering the target date.
   - Falls back to the company's default shift (`isDefault = true`).
   - Throws `ShiftResolutionError` if neither is configured.
3. **Additive Schema Migration**:
   - Added `lateMinutes`, `earlyExitMinutes`, `otMinutes`, `isLop`, `shiftId`, and `classifiedAt` to `Attendance`.
4. **Admin Shift & Holiday Configuration APIs**:
   - `/api/shifts` & `/api/shifts/[id]`:
     - Creates/edits shifts with regex-enforced 24-hr `HH:mm` format.
     - Rejects `startTime === endTime`.
     - Enforces exactly one `isDefault` shift per company by automatically unsetting previous defaults inside a transaction.
     - Referential integrity: `DELETE /api/shifts/[id]` returns 400 if any employee assignment references that shift.
   - `/api/holidays` & `/api/holidays/[id]`:
     - Creates/edits holidays with dates normalized to UTC midnight.
     - Enforces compound uniqueness on `[companyId, date]`.
     - Supports year-based filtering (`/api/holidays?companyId=...&year=2026`).

---

## 5. API Route Directory & Contract Map

All **51 route handlers** are located in `src/app/api/` and strictly wrapped with `requireAuth()` and `handle()`.

| Endpoint Group | Route Paths | Authorized Roles | Description |
| --- | --- | --- | --- |
| **Auth** | `/api/auth/[...nextauth]`, `forgot-password`, `reset-password`, `change-password` | Public / Authenticated | Authentication, credential resets, and password changes. |
| **Companies** | `/api/companies`, `/api/companies/[id]`, `/api/companies/[id]/delete` | Super Admin / Scoped Admin | Company lifecycle, settings, and scoping. |
| **Employees** | `/api/employees`, `/api/employees/[id]`, `/api/assignments` | HR / Company Admin | Employee profiles, onboarding, and company assignments. |
| **Attendance** | `/api/attendance`, `/api/attendance/sync`, `/api/attendance/regularisation` | Staff / Admin / Biometric Machine | Punches, biometric sync, and missed punch regularisations. |
| **Shifts & Holidays**| `/api/shifts`, `/api/shifts/[id]`, `/api/holidays`, `/api/holidays/[id]` | Staff (GET) / HR (Mutations) | Shift catalog, defaults, and holiday schedules. |
| **Leaves** | `/api/leaves`, `/api/leaves/[id]`, `/api/leaves/balance` | Employee / Manager / HR | Leave applications, transactional approvals, and balance queries. |
| **Payroll** | `/api/payroll`, `/api/payroll/[id]`, `/api/payroll/[id]/pdf`, `/api/payroll/export` | HR / Admin / Employee (own) | Payroll generation, state machine transitions, PDF payslips, and exports. |
| **Institute** | `/api/students`, `/api/courses`, `/api/batches`, `/api/fees`, `/api/assessments` | Institute Admin / HR | Students, courses, batches, fee payments, and assessments. |
| **Work Reports** | `/api/work-reports`, `/api/work-reports/[id]` | Employee / Manager | Daily EOD reports and manager reviews. |
| **Recruitment** | `/api/jobs`, `/api/applications` | HR / Recruiter | Job openings and applicant tracking. |
| **Performance** | `/api/performance`, `/api/kpis` | HR / Manager / Employee | Reviews, ratings, and KPI tracking. |
| **Governance** | `/api/audit`, `/api/export/[type]`, `/api/health` | Admin / System | Transactional audit trails, data exports, and health liveness. |

---

## 6. Local Development & Operational Setup

### Prerequisites
- **Node.js**: `20.x` or `22.x` (LTS)
- **PostgreSQL**: `16` (Running locally on default port 5432 or Docker container)

### Setup Steps
```bash
# 1. Install dependencies
npm install

# 2. Configure Environment (.env)
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/unihr_dev?schema=public"
NEXTAUTH_SECRET="your-long-random-secret-key-32-chars-min"
NEXTAUTH_URL="http://localhost:3001"
BIOMETRIC_API_KEY="test-biometric-key-change-in-prod"
STORAGE_PROVIDER="LOCAL" # or "S3"
SMTP_DEV_NOOP="true"     # Logs email dispatch to stdout without SMTP

# 3. Apply Migrations & Generate Prisma Client
npx prisma migrate deploy
npx prisma generate

# 4. (Optional) Disposable Demo Dataset
# Seed is triple-guarded and will ONLY run if ALLOW_DEMO_SEED=true
ALLOW_DEMO_SEED=true npm run seed

# 5. Start Development Server (UniHR runs on port 3001)
npm run dev
```

---

## 7. Verification Discipline & Test Suite

UniHR enforces strict quality and correctness gates before any work is committed.

### 7.1 Run the preflight first (cold, honest gates)

A warm `.next/types` directory plus `tsconfig.tsbuildinfo` makes `npx tsc --noEmit` report green on code that does not actually typecheck. That has produced false "all gates pass" reports in this repo before. `scripts/preflight.mjs` wipes the cache first, so what it prints is real:

```powershell
npm run preflight
npm run preflight:full
npm run preflight -- --fast
```

### The 5 Standard Quality Commands
```bash
# 1. Schema integrity
npx prisma validate

# 2. Type-checking (Zero TypeScript errors required)
npx tsc --noEmit

# 3. Linter (Zero ESLint warnings or errors required)
npx eslint .

# 4. Automated Regression & Unit Test Suite
npm test

# 5. Production Build
npx next build
```

### 7.3 Integration test environment

The integration suites are fail-closed: they assert `current_database()` is `unihr_test` and `current_user` is `unihr_tester`, and refuse to run otherwise.

```powershell
Copy-Item .env.test.example .env.test   # once, then fill in real values
```

`.env.test` is gitignored. `.env.test.example` is committed and holds placeholders only. Some Prisma commands read `DATABASE_URL` even when you mean the test database, so set both in the same shell session before migrating:

```powershell
$env:DATABASE_URL      = "<test url>"
$env:TEST_DATABASE_URL = "<test url>"
npx prisma migrate deploy
npx vitest run tests/integration
```

`npm run preflight` skips the integration suite, and says so, when `TEST_DATABASE_URL` is not set.

---

## 8. Summary for the Incoming Developer

1. **Multi-Tenancy is Strict**: Always scope Prisma queries with `getScopedCompanyIds(auth)` and `assertCompanyInScope(companyId, scopedIds)`. Never query tenant data without scoping.
2. **Never Use Floating-Point for Money**: Always use `Prisma.Decimal` and `serializeMoney()`.
3. **Attendance is Engine-Driven**: Never write hardcoded punch status checks or cutoff hours. Always pass punches through `classifyDay()` and resolve shifts via `resolveShiftForDate()`.
4. **Transactions are Mandatory for Multi-Step Writes**: Leave approvals, payroll processing, shift default flips, and company onboarding must always be wrapped in `db.$transaction()`.
5. **Quality Gates Must Pass**: Before presenting any feature or patch, run `prisma validate`, `tsc --noEmit`, `eslint .`, `npm test`, and `next build`.
