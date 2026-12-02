# UniHR — Unified Multi-Company HRMS

**UniHR** is an enterprise multi-company Human Resource Management System (HRMS) and educational institute pipeline designed for a group of three organizations:
- **LeanQuality Solutions India Pvt. Ltd. (`LQS`)**: IT services and software engineering enterprise.
- **Lean K (KEI) Services (I) Pvt. Ltd. (`LKE`)**: Business operations and consulting enterprise.
- **Ybroworlld Placement Institute (`YBW`)**: Training institute managing both commercial staff and an educational student pipeline (courses, batches, fees, assessments, and corporate placements).

---

## 🚀 Key Features

- **Multi-Tenant / Multi-Company Separation**: Unified login across all group entities with strict database isolation via `UserCompanyScope` (administrative rights) and `EmployeeCompanyAssignment` (employment link).
- **Attendance & Shift Classification**: Deterministic, multi-timezone classification engine (`classifyDay`) evaluating punch windows, grace periods, overnight shifts, overtime, and holiday calendars.
- **Biometric Machine Sync**: Secure machine-to-machine sync (`POST /api/attendance/sync`) via constant-time API key verification, idempotent compound upserts, and row-level batch isolation.
- **Leave Management & Balances**: Transactional leave requests, balance tracking with carry-forward, pure accrual rules, and automatic attendance record generation.
- **Statutory Payroll Engine v2**: Arbitrary-precision financial calculations using `Prisma.Decimal` (TDS regimes, PF, ESI, professional tax, LOP deductions) and PDF payslip generation.
- **Institute Management Pipeline**: Full Ybroworlld Placement Institute workflow covering student admissions, course enrollments, batch scheduling, fee payments/receipts, assessments, and corporate placements.
- **Daily Work Reports (EODs)**: Structured daily work submissions with manager review and feedback loops.
- **Recruitment (ATS)**: Job openings, applicant tracking, and status pipeline.
- **Performance & Reviews**: Key Performance Indicators (KPIs), manager/employee reviews, and ratings.
- **Immutable Audit Logging**: Append-only audit trail logging actors, operations, entities, and metadata snapshots atomically within transactions.

---

## 🛠️ Tech Stack

- **Framework:** Next.js 16 (App Router with Turbopack, standalone output)
- **UI & Styling:** React 19, Tailwind CSS 4, shadcn/ui (Radix primitives)
- **Language:** TypeScript 5.9 (strict mode, zero `any`)
- **Database & ORM:** PostgreSQL 16, Prisma ORM 6
- **Authentication:** NextAuth.js v4 (credentials JWT session with live database user validation)
- **Password Security:** Native salted `scrypt` hashing via `node:crypto`
- **Testing:** Vitest (unit & integration testing) and Playwright (end-to-end testing)

---

## 🏁 Quick Start & Setup

### 1. Prerequisites
- **Node.js**: `20.x` or `22.x` (LTS)
- **PostgreSQL**: `16`

### 2. Installation & Database Setup
```bash
# Clone repository
git clone https://github.com/LeanQuality2017/LEAN-HRM.git
cd LEAN-HRM

# Install dependencies
npm install

# Configure environment variables
cp .env.example .env
# Edit .env to set valid DATABASE_URL, NEXTAUTH_SECRET, and BIOMETRIC_API_KEY

# Deploy database migrations and generate Prisma Client
npx prisma migrate deploy
npx prisma generate

# (Optional) Seed demo data (triple-guarded; requires explicit flag)
ALLOW_DEMO_SEED=true npm run seed
```

### 3. Run Development Server
```bash
npm run dev
# UniHR runs on port 3001 -> http://localhost:3001
```

---

## 🧪 Quality Verification Gates

UniHR enforces strict engineering quality standards. Before committing or presenting work, all quality gates must pass with zero errors:

```bash
# 1. Prisma schema integrity
npx prisma validate

# 2. Strict TypeScript typecheck (0 errors)
npx tsc --noEmit

# 3. Code formatting & linting (0 errors)
npx eslint .

# 4. Automated regression & isolation test suite
npm test

# 5. Production build check
npx next build
```

---

## 📖 Documentation & Architecture Sitemap

All project documentation is organized under the [`docs/`](docs/README.md) directory. Consult [`docs/README.md`](docs/README.md) for the complete documentation index and category sitemap.

- 🗺️ **[Living Project Roadmap](docs/ROADMAP.md)**: Single source of truth for active priorities, completed milestones (P1–P6), upcoming backlog (P7–P10), and owner change log.
- 📘 **[Developer Handover Guide](docs/DEVELOPER-HANDOVER.md)**: Complete architecture map, tenant scoping rules, attendance classification engine, payroll v2, and API directory.
- ⚖️ **[Payroll Statutory Decisions Register](docs/PAYROLL-DECISIONS.md)**: K1–K10 business rules (LOP divisor, OT multiplier, PF/ESI caps, PT slabs, TDS regimes).
- 🎨 **[UI Guidelines](docs/ui/UI-GUIDELINES.md)**: Primary UniHR UI standard for tables, forms, modals, accessibility, and visual consistency.
- 🚢 **[Deployment Guide](DEPLOY.md)**: Docker Compose orchestration, PostgreSQL 16 containerization, and production settings.
- 🤖 **[Agent Context & Guardrails](AGENTS.md)**: Canonical project instructions, core non-negotiable rules, and safety guardrails.
- 📐 **[Engineering Playbook](.agents/rules/ENGINEERING_PLAYBOOK.md)**: Mandatory Stage 0–9 engineering workflow and approval gates.
- 🧠 **[Claude Guidelines](CLAUDE.md)**: Compatibility guide directing Claude agents to `AGENTS.md` and engineering disciplines.

---

## 🔒 Security & Multi-Tenancy Invariants

1. **Administrative Authority vs. Employment Link**: `UserCompanyScope` governs administrative rights; `EmployeeCompanyAssignment` governs employment. Never substitute one for the other.
2. **Server-Side Authorization Everywhere**: All route handlers enforce live sessions and tenant boundaries via `requireAuth()` and `assertCompanyInScope()`.
3. **Financial Precision**: Floating-point math is strictly forbidden for money. All financial calculations use `Prisma.Decimal` and `serializeMoney()`.
4. **Machine-to-Machine Security**: Biometric punch sync (`POST /api/attendance/sync`) requires constant-time API key verification (`crypto.timingSafeEqual`).
