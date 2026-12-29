# LEAN CUBE HRMS — Master Pending Work & Permanent Development Backlog

**Reconciled:** 2026-12-29 (`OPT-03C` PR Readiness Verification — **GO** for Owner PR approval)
**Canonical Baseline:** `origin/main @ df18f48` (PR #61) + `feat/opt03-security-privacy` (`0` behind / `0` ahead; zero commits/pushes)
**Authority Precedence:** Owner-approved decisions > `AGENTS.md` > `.agents/rules/ENGINEERING_PLAYBOOK.md` > verified repository source & test results.

## Classification Key

- **COMPLETED** — Implemented in repository; pending final verification or release.
- **VERIFIED** — Implemented and verified against isolated tests/gates (`unihr_test:5433`).
- **IN PROGRESS** — Currently under active execution or final verification in `OPT-02`.
- **PENDING** — Queued technical/documentation work awaiting execution in a future approved phase.
- **OWNER HOLD** — Blocked on explicit Owner, Management, or Chartered Accountant (CA) policy decision. Do not implement or invent rules.
- **RELEASE BLOCKER** — Mandatory prerequisite before any production deployment.
- **POST-DEPLOYMENT** — Safe to defer until after core HRMS production go-live (gated OFF by default).

---

## 1. Consolidated Backlog Inventory

| ID / Area | Item | Status | Priority | Owner / Reference |
| --- | --- | --- | :---: | --- |
| **API-04** | Bounded server-side pagination (`employees`, `students`, `fees`, `students/lookup`, export caps) | **VERIFIED** *(OPT-02; `N=150` payloads `-83%`, `parsePaginationParams` preserved)* | P1 | `docs/OPT-01-FINDINGS-TRACKER.md`, `docs/OPT-02-PERFORMANCE-AUDIT.md` |
| **OPT-02 DB Indexes** | Candidate composite indexes (`LeaveRequest`, `Notification`, `DailyWorkReport`, `Employee`, `Student`, `Document`, `JobOpening`, `JobApplication`, `User`, `AuditLog`) | **PENDING** *(requires separate Owner schema/migration approval)* | P2 | `docs/OPT-02-PERFORMANCE-AUDIT.md` |
| **ARCH-06** | Modularize 1,399-line `src/lib/validation.ts` into domain schemas with re-exports | **PENDING** | P3 | `docs/OPT-01-FINDINGS-TRACKER.md` |
| **API-01 Legacy** | Incremental `parseJsonBody(req)` adoption across remaining legacy direct `req.json()` routes (~157 routes) | **PENDING** | P3 | `docs/OPT-01-FINDINGS-TRACKER.md` |
| **DEP-02 Git** | Reconcile, commit, and merge `DEP-02` rehearsal/backup/first-install docs into `main` | **IN PROGRESS** *(carried into `feat/opt02-performance` pending Owner PR)* | P1 | `docs/DEP-02-MIGRATION-REHEARSAL.md` |
| **Hosting & Network** | VPS provisioning (Hostinger/DO vs GoDaddy), Airtel Dedicated Static Public IPv4 or WireGuard/Tailscale VPN, `OFFICE_ALLOWED_CIDRS`, `TRUSTED_PROXY_MODE` | **RELEASE BLOCKER** | P0 | `docs/DEP-01C-HOSTING-COMPATIBILITY.md`, `docs/OFFICE-NETWORK-ACCESS.md` |
| **DNS, TLS & Proxy** | DNS (`hrms.leanqualitysolutions.com`), Caddy TLS termination, verified `X-Forwarded-For`/`X-Real-IP` overwrite, HSTS | **RELEASE BLOCKER** | P0 | `deploy/Caddyfile`, `docs/OWNER-INPUT-REQUIRED.md` |
| **Production Secrets** | `POSTGRES_PASSWORD` (URL-safe), `NEXTAUTH_SECRET`, `MFA_ENCRYPTION_KEY`, `BIOMETRIC_API_KEY`, one-off `SUPER_ADMIN` bootstrap creds | **RELEASE BLOCKER** | P0 | `docs/PRODUCTION-ENV-CHECKLIST.md`, `docs/OWNER-INPUT-REQUIRED.md` |
| **Encrypted Off-Host Backups** | Provision encrypted off-host destination, retention, monitoring/alerting (`scripts/backup.ps1` local-only today) | **RELEASE BLOCKER** | P0 | `docs/DATABASE-BACKUP-AND-RECOVERY.md` |
| **Prod DB Migration Window** | Approve maintenance window, preflight SQL checks, and apply 20 pending migrations (from baseline 36) / fresh install | **RELEASE BLOCKER** | P0 | `docs/PRODUCTION-MIGRATION-PLAN.md`, `docs/PRODUCTION-FIRST-INSTALL.md` |
| **Prod Photo/Doc Storage** | S3-compatible bucket (`S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION`), encryption/lifecycle, signed upload/download check (`mock-storage.ts` is non-prod) | **POST-DEPLOYMENT** *(or **RELEASE BLOCKER** if live uploads enabled at launch)* | P1 | `docs/OWNER-INPUT-REQUIRED.md`, `docs/RELEASE-READINESS-CHECKLIST.md` |
| **Production SMTP / Email** | Resend/SMTP (`RESEND_API_KEY`, `EMAIL_FROM`), SPF/DKIM/DMARC, bounce handling, `EMAIL_ENABLED=true` live send check (controls activation emails too) | **POST-DEPLOYMENT** *(manual `/activate` link works with `EMAIL_ENABLED=false`)* | P1 | `docs/OWNER-INPUT-REQUIRED.md` |
| **Employee Activation Email Delivery** | Automated email dispatch for `E02B` activation invitations (gated on `EMAIL_ENABLED=true`) | **POST-DEPLOYMENT** | P2 | `docs/context/EMPLOYEES.md` |
| **Live Zoho Company Mail** | Zoho OAuth credentials, `COMPANY_MAIL_ALLOWED_DOMAINS`, `COMPANY_MAIL_ENCRYPTION_KEY`, live OAuth/sync smoke test (`ENABLE_COMPANY_MAIL=false` today) | **POST-DEPLOYMENT** / **OWNER HOLD** | P2 | `docs/COMPANY-MAIL-PRODUCTION-CONFIG.md` |
| **E05 Bank & Statutory** | PAN, UAN, ESIC numbers, bank account capture & approval workflow (explicitly removed from current scope) | **OWNER HOLD** | — | `docs/HRMS-TRACKER.md` |
| **E06 Doc Verification** | Mandatory checklists, HR verification/rejection/resubmission, doc version history, onboarding doc completion | **OWNER HOLD** | — | `docs/HRMS-TRACKER.md` |
| **Payroll CA Rules K1–K10** | `K1`–`K9` CA sign-off (working days, OT, PF ceiling, ESI continuation, PT Feb, missing attendance, encashment, gratuity, bonus); `K10` TDS statutory confirmed (revalidate FY); `ENABLE_PAYROLL=false` until signed off | **OWNER HOLD** | P1 | `docs/PAYROLL-DECISIONS.md` |
| **Institute Decisions T2.1–T2.5** | Official GST rates/GSTIN (`T2.1`), archived-seat release (`T2.2`), `earlyInterviewReason` (`T2.3`), post-`JOINED` re-referral/offer edit locks (`T2.4`–`T2.5`), `T5.13` assessment fields; `ENABLE_INSTITUTE=false` until signed off | **OWNER HOLD** | P1 | `docs/OWNER-INPUT-REQUIRED.md`, `docs/RELEASE-READINESS-CHECKLIST.md` |
| **HR / Leave / Settlement Policy** | `T3.2` 2-hr cancel anchor, probation leave, 240m half-day gross/net, web vs biometric cutoff alignment, F&F asset/leave blocks, `LEAVE_ACCRUAL_LEDGER_START` cutover, `LEGACY_PERSON_NAMES` (`auth.ts`), reset-password inactive policy | **OWNER HOLD** | P2 | `docs/OWNER-INPUT-REQUIRED.md`, `docs/LEAVE-ACCRUAL-CUTOVER-RUNBOOK.md` |
| **OPT-03** | Authorization, privacy & defensive security (`OPT03-A01`–`A05`, `F01`–`F08`, `OPT-03B.4A`–`4G`, `OPT-03C`: session isolation, `e2e/fixtures.ts` `context` override, `session-lifecycle-guard.tsx` single-session logout, `student-history-view.ts` `DOCUMENT_SOFT_DELETE`, dead `cleanupWarnings` removal, startup `500`/`503` docs, `59` migrations, `227` routes/`339` methods, `278/278` Vitest / `1,717/1,717`, build `113/113`, Docker `builder`/`runner`/healthcheck, uninterrupted Playwright **`185/185`**, `0` failed/`0` skipped/`0` flaky in `28.0m`) | **VERIFIED (`OPT-03C` GO for PR; future doc restore holds preserved)** | P1 | `docs/OPT-03-FINDINGS-TRACKER.md`, `docs/HRMS-OPTIMIZATION-ROADMAP.md` |
| **OPT-04** | Payroll, leave & financial integrity deep verification (`Decimal` precision, F&F overlap, carry-forward edges, CA-gated `K1–K9` if signed off) | **PENDING** | P1 | `docs/HRMS-OPTIMIZATION-ROADMAP.md` |
| **OPT-05** | UI consistency & design system sweep across all `(app)` pages (`DESIGN-SYSTEM.md`, `UI-GUIDELINES.md`, `antislop.md`) | **PENDING** | P2 | `docs/HRMS-OPTIMIZATION-ROADMAP.md` |
| **OPT-06** | Responsive design (`1440px`/`390px`) & WCAG 2.2 AA accessibility sweep (keyboard traps, focus, ARIA, contrast); includes `OPT-03B.2B` mobile (`390px`) first-login welcome guide overlapping `[data-tour="tutorial-start"]` on first visit and `CI-62B` note `e2e/salary-zone.spec.ts:143-151` async onboarding-dialog click intercept race (tutorials untouched) | **PENDING** | P2 | `docs/HRMS-OPTIMIZATION-ROADMAP.md` |
| **OPT-07** | Motion, loading skeletons, press feedback & `prefers-reduced-motion` refinement | **PENDING** | P3 | `docs/HRMS-OPTIMIZATION-ROADMAP.md` |
| **OPT-08** | Full workflow regression expansion (end-to-end cross-role Playwright & concurrency/boundary expansion) | **PENDING** | P2 | `docs/HRMS-OPTIMIZATION-ROADMAP.md` |
| **OPT-09** | Final production readiness, Docker/Compose/env/backup/migration dry-run & release sign-off | **PENDING** | P0 | `docs/HRMS-OPTIMIZATION-ROADMAP.md` |
| **Tutorial Coverage (`TUT-02`–`TUT-05`)** | Upgrade remaining 6 navigation-only missions (`mission-mark-attendance`, `mission-review-salary-zone`, `mission-update-profile`, `mission-employee-lifecycle`, `mission-ybw-institute-flow`, `super-admin-fresh-start`) where desired, plus gated `TUT-05` clean `unihr_demo:5434` handover | **PENDING** / **OWNER HOLD** (`TUT-05`) | P3 | `docs/TUTORIAL-COVERAGE.md`, `docs/TUT-05-CLEANUP-PLAN.md` |
| **Prisma CLI Advisories (`DEP-REVIEW-01`)** | Resolved via narrowly scoped nested override `"@prisma/config@6.19.3": { "effect": "3.22.1" }` (`effect@3.21.0` → **`3.22.1`**; `GHSA-7589-6fvf-x4pw` patched; `npm audit --json`, `--omit=dev --audit-level=high`, and `--audit-level=high` all report **`0` vulnerabilities**; `prisma` remains in `devDependencies` and excluded from Docker `runner` / `.next/standalone`; verified via `npm ci`, Prisma generate/validate/migrate status, Vitest `278/278`, build `113/113`, Docker `builder`/`runner`) | **RESOLVED (PR #62)** | — | `docs/OPT-03-FINDINGS-TRACKER.md`, `docs/DEP-02-MIGRATION-REHEARSAL.md` |
| **Post-Launch Exports (`P8`) & Cron** | Bank payout CSV, PF ECR, Form 24Q exports; scheduled `applyDueEmploymentChanges`, `applyDueExitChanges`, `salary-effective-notifications` cron; legacy `DEMO-GRP-001` cutover | **POST-DEPLOYMENT** | P3 | `docs/ROADMAP.md`, `docs/SA-02-OWNER-TRANSITION-AND-MAIL.md` |
| **Tooling & Docs Hygiene** | Fix `package.json` `start` script (`bun` -> `node`), add missing `.env.example` vars (`SALARY_JOB_SECRET`, `SALARY_NOTIFICATIONS_FROM`, `SUPER_ADMIN_*`), `.github/workflows/*.yml` secret hygiene, confirm CI after PR push | **PENDING** | P3 | `docs/OWNER-INPUT-REQUIRED.md` |

---

## 2. Owner-Approved Security & Storage Decisions (2026-12-28)

- **`OPT03-F05` (Student Lookup):** Authorized staff may search students by name, ID (`code`), mobile (`phone`), and email within permitted institute scope (picker returns minimal fields without `phone`/`email`).
- **`OPT03-F06` (Session Lifecycle):** 30-minute inactivity logout, 12-hour absolute session lifetime, active device list, and Logout All Devices for all roles including `SUPER_ADMIN`.
- **`OPT03-F07` (Audit Log):** Company-specific audit history, Success/Failure tracking, archival support, and **no automatic permanent deletion** *(implemented in `OPT-03B.4C` & hardened in closure)*.
- **`S3` (Object Storage):** Soft deletion, **no permanent object deletion** *(implemented in `OPT-03B.4D`; live S3 `DELETE` remains `SKIPPED_LIVE_S3`; restore permissions/UI remain future approved work)*.
- **Salary Exports:** On-demand generation without permanent binary archival.
- **Dependency Advisories:** Verify compatible fixes; **no automatic merges**.

## 3. Safe to Defer Post-Deployment (With Feature Gates OFF)

1. `ENABLE_PAYROLL=true` & CA rules `K1–K9` + `P8` bank/ECR/24Q exports
2. `ENABLE_INSTITUTE=true` & Institute rules `T2.1–T2.5`, `T5.13`
3. `ENABLE_COMPANY_MAIL=true` & Live Zoho OAuth/domain integration
4. `EMAIL_ENABLED=true` & Production SMTP/Resend email delivery (use manual `/activate` links initially)
5. Production S3 object storage (`S3_*`, if document upload workflows remain disabled at launch)
6. Automated cron schedulers (`applyDueEmploymentChanges`, `applyDueExitChanges`, `salary-effective-notifications`)
7. `OPT-05`–`OPT-07` visual/motion polish, `ARCH-06`, incremental `parseJsonBody`, `TUT-02`–`TUT-05` interactive mission expansions, and Prisma CLI `devDependencies`/major upgrade (`GHSA-7589-6fvf-x4pw` absent from runtime).
