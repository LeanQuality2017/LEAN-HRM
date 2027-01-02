# LEAN CUBE HRMS — Master Pending Work & Permanent Development Backlog

**2026-12-31 | OPT-04N.3 pre-commit corrections & verification complete (local, uncommitted; stop for Codex/Owner review)**

- Closed `authz-matrix.test.ts` param & 5xx gap (exact `404`/`400` + simulated-5xx self-test), hardened sanitized fetch-call counters across 4 integration suites, enforced literal `'true'` opt-in for Playwright Company Mail with isolated `company-mail` project / stripped provider creds / CI step / `npm run test:e2e:company-mail`, added SA-05 owned-session cleanup (`0` leaked across 2 runs) and accessible mobile table scroll regions + hints on Company Mail.
- Fresh `unihr_test:5433` results: focused Vitest `5/5` (`28/28`) × 2; SA-05 Playwright `4/4` × 2; full Vitest `306/306` (`1,914/1,914`); `git diff --check`, untracked check, `prisma validate`, `tsc`, `eslint .`, `next build` (all flags off, `113/113`) exit `0`. Non-mail 64-spec Playwright not re-run in N.3 (historical N.1/N.2 `65` specs).
- Separate out-of-scope note: `MEDIUM` `src/app/api/employee-drafts/[id]/photo/route.ts:87` missing `Content-Type` validation before `req.formData()` (`500` on JSON POST).
- **49 findings = 28 VERIFIED + 20 OPEN (17 Owner/CA decisions + 3 schema gated) + 1 ON HOLD (`FIN-09`).** No staging, commits, push, or PR. Base `3e14864`.

**2026-12-31 | OPT-04M Follow-Up verified locally | FIN-46 Month-Boundary Loaders + Missing PayrollRun 404**

- **FIN-46 (Month-Boundary Loaders):** Widened `loadAttendanceSummary()`, `loadBatchAttendanceInputs()`, and `getUnresolvedAttendanceExceptions()` by ±1 day with `businessDateKey()` period filtering (`filterAttendancesToPeriod()`) and `timeZone` propagation across `run-service.ts`. Verified single/batch/late-marks/payroll/recalc/F&F parity across IST, NY DST, year-end, leap day, and shared employees (`opt04m-followup-fin46-boundary.test.ts`).
- **Missing PayrollRun 500 -> 404 (`src/app/api/payroll/route.ts`):** Explicit `runId` lookup returns `404` without falling through to `transitionLegacyPayroll()`; empty/whitespace/conflicting dual-id returns `400`; `paymentAuditCompany()` isolated for explicit `runId` (`opt04m-followup-missing-run.test.ts`).
- **Verification (`unihr_test:5433`, mail flags `false`):** Affected + OPT-04M `6/6` (`30/30`) × 2; regressions `82/82` (`512/512`, after fixing stale `$queryRaw`/`$executeRaw` mocks in 5 unit tests); Playwright `11/11` (`4.5m`); `prisma validate`, `tsc`, `eslint .`, `diff check`, `next build` (`ENABLE_PAYROLL=false`) exit `0`.
- **49 findings = 28 VERIFIED + 20 OPEN (17 Owner/CA decisions + 3 schema gated) + 1 ON HOLD (`FIN-09`).** Actionable unblocked: `0`. Stop before consolidated closure. Local only, base `3e14864`.

**2026-12-30 | OPT-04M verified locally | FIN-31, FIN-46, FIN-47, FIN-49**

- **FIN-31:** Added `businessDateKey()` (`src/lib/shared/timezone.ts`) + `timeZone?: string` across `computeLop()`, `computePayslip()`, `run-service.ts`, `recalculate-draft.ts`, and `final-salary.ts` (`TZ=America/New_York` `7/7` + live DB generate/recalc/F&F parity).
- **FIN-46:** Fixed negative-TZ `utcDateKey(existing.date)` & `LATE` `isLop=false` reset in `PATCH /api/attendance`; switched `summarizeAttendance()`, `lock.ts`, `computeMonthlyLateMarkSummary()`, and `GET /api/attendance/late-marks` to `businessDateKey()`.
- **FIN-47:** Reused request-local `company.timezone` across 7 route files (attendance `3→1`, regularisation `3→1`, holidays POST/PATCH `2→1`, overrides DELETE `2→1`, encashment `1→0` extra, exceptions `1→0` extra).
- **FIN-49:** Idempotent same-status early return under `lockPayrollPeriod -> lockPayrollRunRow FOR UPDATE` in `transitionPayrollRun()` (and `!hasAmountEdit` no-op in `transitionLegacyPayroll()`).
- **Verification (`unihr_test:5433`, mail flags `false`):** Affected `23/23` × 2. Regressions `274/277` caught real M4 row-lock bug (fixed) + stale `f6` mock (fixed); post-fix `6/6` (`34/34`) + confirmation `5/5` (`27/27`). Playwright `11/11` (`2.7m`, `1440px`/`1280px`/`390px`). `prisma validate`, `tsc`, `diff check`, `eslint .`, `next build` (`113/113`, `ENABLE_PAYROLL=false`) all exit `0`. Separate note: `PATCH /api/payroll?runId=missing_run` without `id=` returns `500` instead of `404` (left out of scope).
- **49 findings = 28 VERIFIED + 20 OPEN (17 Owner/CA decisions + 3 schema gated) + 1 ON HOLD (`FIN-09`).** Actionable unblocked: `0`. Stop before consolidated closure. Local only, base `3e14864`.

**2026-12-30 | OPT-04L verified locally | FIN-37, FIN-38, FIN-39**

- Payroll and settlement payment step-up events use server-derived company IDs. Legacy ownership uses the payroll period and all assignments. Unresolved/ambiguous owners stay unscoped. Prior transition, salary and line-item writes were already scoped. Historical rows were not changed.
- Late-punch approval/rejection and LOCKED payroll exception changes log actor, company and state changes in the write transaction without reasons or salary amounts. DRAFT recalculation keeps its existing audit.
- Every carry-forward credit has a transactional ledger audit. The run summary is best effort. Injected failures verified rollback of the queue adjustment, attendance edit and second carry-forward pair. The first pair and audit survived, retry did not duplicate them.
- Isolated unihr_test:5433, both mail flags false. Before fixes 48/56 passed. First post-fix 55/56 (test expected PRESENT on a deliberately absent day). Added separate existing-row coverage. Final affected 56/56 twice. Regressions 83/88 then 87/88 with stale mocks. After updating the employee assignment fixture, 6/6 targeted and 21 files 88/88 on the full targeted rerun. Playwright 15/15 including setup and warmup, one worker, zero retries, desktop and mobile. Prisma validate, TypeScript, ESLint, diff check and Next build 113/113 passed.
- 49 findings = 24 verified + 4 actionable + 17 decision pending + 3 schema gated + FIN-09 on hold. Stop before OPT-04M (FIN-31, FIN-46, FIN-47, FIN-49). Full-repository tests remain for consolidated closure. Local only, base 3e14864.

**2026-12-30 | OPT-04K verified locally | FIN-13, FIN-29, FIN-45**

- Pending encashments reserve days by employee, company, leave type and leave year. Leave, encashment and carry-forward share the employee/company transaction lock. Approval protects other reservations in the SQL balance guard, including mixed-type deductions. Rejection releases the reservation.
- Balance API preserves pending leave and adds pendingEncashment, encashed and lapsed as two-decimal strings. Year is optional, otherwise one four-digit value in 2000-2100 (same bounds as carry-forward). The UI shows total pending and uses the full reservation sum regardless of the history page.
- Submission checks ACTIVE employee and assignment after waiting. The existing approval guard already checks attributed months. A Jan/Feb sandwich regression confirms 409 and no approval under a locked adjacent period.
- On unihr_test:5433 four failures reproduced in 15 tests, then 15/15 passed. Expanded suite 17/17 twice. Regressions initially 165/167. Fixed the outdated payroll revert fixture and reran 22 files (165/165). Authz matrix passed 2/2 on the initial run only. Playwright 6/6 including setup and warmup, 1440px and 390px, one worker without retries. Prisma validate, TypeScript, ESLint, diff check and Next build (113/113) passed.
- Safety note for J and K: the authz matrix internally overrides ENABLE_COMPANY_MAIL to true in its test worker despite the false caller flag. EMAIL_ENABLED remained false. Playwright ran with both flags false and no seed or migration. E2E logged an unexpected end of JSON input. Full-repo suites and API contract suite deferred to closure.
- 49 findings = 21 verified + 7 actionable + 17 pending decisions + 3 schema gated + FIN-09 on hold. No payout policy changes. Stop before OPT-04L (FIN-37, FIN-38, FIN-39). Local edits only, base 3e14864.

**2026-12-30 | OPT-04J verified locally | FIN-24, FIN-42, FIN-26**

- Fee collection locks the same account as settlement and reads status and charges under lock. An active pending or confirmed refund blocks parent void. New refunds remain disabled.
- Manual adjustments lock each candidate company period inside the write transaction. Locked December rolls forward to January. The maximum amount is 9999999999.99 (Decimal(12,2)). Invalid TDS inputs use PayrollCalculationError. F&F returns 422 for an unsupported regime. No tax policy changes.
- Isolated unihr_test on 127.0.0.1:5433, both caller mail flags false (see K note on authz override). Before fixes, 4/14 failed (late receipt, parent void, wrong month, TDS 500). After fixes, 14/14 twice and 90/90 related tests. Playwright 15/15 including setup and warmup, one worker, no retries, desktop and mobile. Prisma validate, tsc, ESLint, diff check and Next build (113/113) passed. Playwright honors explicit mail disablement. E2E_REQUIRE_EXISTING_FIXTURES=1 prevents setup migrations and seeds.
- 49 findings = 18 verified + 10 actionable + 17 decision pending + 3 schema gated + FIN-09 on hold. Stop before OPT-04K (FIN-13, FIN-29, FIN-45). Full-repo suites remain for consolidated closure. Local edits only, base 3e14864.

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
| **OPT-04** | Payroll, leave & financial integrity (`OPT-04A` read-only audit COMPLETE `2026-12-29` @ `3e14864`: `49` deduplicated findings — `5` CRITICAL, `19` HIGH, `18` MEDIUM, `7` LOW; `K1–K9` kept PENDING CA sign-off. **`OPT-04B`–`OPT-04D.3` VERIFIED:** `FIN-01`, `FIN-02`, `FIN-03`, `FIN-04`, `FIN-12`, `FIN-19`, `OPT-04C.3` cancellation lock consistency, & `OPT-04D.3` legacy payroll payment/company isolation closure; `#38` `lockPayrollRunRow` follow-up **CLOSED**. `OPT-04D.3`: 8 pre-fix failures incl. `40P01` deadlock fixed in `run-service.ts`/`backdated-exit.ts` — affected suites **5 files / 31 tests × 2 PASS**, verifier Vitest **23/23 (`148/148`)**, Playwright **20/20** (`1440px`/`1280px` & `390px`; `play01` video not run), `prisma validate`/`tsc`/`eslint .`/`diff --check`/`next build` (`113/113`) exit `0`; residual notes: `LOW` `DRAFT` edit vs V2 lock order, `LOW` multi-co `updateMany` order, `INFO` no clear/ack flag yet on `hasBackdatedExitReviewAudit`. **15/49 verified (`FIN-01, 02, 03, 04, 06, 07, 08, 11, 12, 19, 20, 21, 22, 23, 32`), 1 ON HOLD (`FIN-09`, E), 33 open (`A: 13` unblocked across 4 batches `OPT-04J`–`OPT-04M`, `B: 0`, `C: 17` Owner/CA-gated, `D: 3` schema-gated). `OPT-04I` Follow-Up (`FIN-23` Legacy Reverse Overlap + Deterministic Concurrency) VERIFIED (2026-12-30): confirmed & fixed standalone legacy `Payroll` → F&F double-pay (`refreshOverlapState` under `lockPayrollPeriod`, `resolveLegacyCompanyScope` in `eligibility.ts`, exact foreign mirror ignored, ambiguous ownership `409`, manual items preserved, `overlap-review` `legacyPayrollId`) and replaced `Promise.race` barrier in `opt04i-fin23-fin22.test.ts` (`10/10` × 2, `3.56s`/`5.22s`) with `Proxy(tx)` + real `pg_locks` checks; regressions `29/29` (`158/158`), Playwright `15/15` (`2.1m`), `prisma validate`/`tsc`/`eslint .`/`diff --check`/`next build` (`113/113`, `1m18s`) exit `0`; `FIN-23` & `FIN-22` retained `VERIFIED`, 49-finding inventory unchanged. `OPT-04I` (`FIN-23` + `FIN-22`) VERIFIED (2026-12-30):** shared `lockPayrollPeriod` advisory lock across payroll & F&F, `survivingLines` + released adjustments on settled removal, `freshLines.length > 0` overlap gate, HR self-create/self-prepare `403` (incl. idempotent & shared-company); affected `5/5` × 2, regressions `29/29` (`139/139`), Playwright `15/15` (`3.5m`), `prisma validate`/`tsc`/`eslint .`/`diff --check`/`next build` (`113/113`, `1m38s`) exit `0`.  `OPT-04H` (`FIN-20` + `FIN-21`) VERIFIED (2026-12-30): single-active-case F&F guard (`409`), `lockEmployeeLifecycle -> lockFullAndFinalCaseRow` (`FOR UPDATE`), conditional `allowedStatuses` `updateMany`, early `PAID` immutability, pre-write transition checks, `AuditLog.companyId`; affected `4/4` × 2, regressions `18/18` (`85/85`), Playwright `12/12` (`3.4m`), `prisma validate`/`tsc`/`eslint .`/`diff --check`/`next build` (`113/113`, `23s`) exit `0`.  `OPT-04G` (`FIN-11` + `FIN-32`) VERIFIED (2026-12-30): revert reconciliation + `serializeMoney()` + global lock order; `POST /api/payroll/[id]/recalculate` (`DRAFT`-only, `228`/`340` authz matrix) + UI confirmation dialog (`1440px`/`390px`); affected `2/2` (`6/6` × 2), regressions `34/34` (`208/208`), Playwright `5/5`, `prisma validate`/`tsc`/`eslint .`/`diff --check`/`next build` (`113/113`) exit `0`.  `OPT-04F` (`FIN-08` ONLY) VERIFIED (2026-12-30): prior-FY TDS aggregation restricted to `PAID` (`PRIOR_TDS_ELIGIBLE_RUN_STATUSES`), shared helper delegation, Apr–Mar bounds, dedup, `Decimal`; affected `2/2` (`8/8` × 2), regressions `27/27` (`243/243`), `prisma validate`/`tsc`/`eslint .`/`diff --check`/`next build` (`113/113`) exit `0`. CA decisions pending: `PROCESSED` vs `PAID` & transfer TDS; `FIN-09` held untouched.  Separate E2E server log: unexpected end of JSON in /api/leave-types/[id], pending investigation.) | **OPT-04M VERIFIED locally (28 verified, 20 open, FIN-09 on hold). Actionable unblocked: 0. Consolidated closure next** | P0/P1 | `docs/audits/OPT-04-FINANCIAL-INTEGRITY-AUDIT.md`, `docs/OPT-04-FINDINGS-TRACKER.md`, `docs/HRMS-OPTIMIZATION-ROADMAP.md` |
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

## 3. Owner-Approved Financial & Leave Decisions (2026-12-29 / 2026-12-30)

- **`OPT-04C.2` / `FIN-12` (Cross-Month Sandwich LOP Attribution, 2026-12-29):**
  - Deduct each confirmed `APPROVED` sandwich LOP date (`deductionBreakdown.days` with `counted === true && chargeTarget === 'LOP'`) in its respective payroll month using company timezone and actual business dates (e.g., Jan 31 + Feb 1 → `1.00` LOP day in January and `1.00` in February), regardless of leave submission or approval month.
  - Never automatically modify `LOCKED`, `PROCESSED`, or `PAID` payroll (cross-month approval/cancel hitting finalized months returns `409` with tx rollback).
  - Preserve existing LOP formulas, historical policy snapshots, and approved leave policies; fail closed (`PayrollCalculationError`) on ambiguous legacy aggregate rows rather than guessing dates.
- **`OPT-04D.1` / `FIN-01` & `OPT-04D.2` / `FIN-19` (Payroll Edit & Backdated Exit Policy, 2026-12-30):**
  - `DRAFT` payroll permits authorized manual edits.
  - `LOCKED`, `PROCESSED` and `PAID` payroll prohibit direct manual edits.
  - Backdated exits affecting `DRAFT` payroll require recalculation.
  - `LOCKED`/`PROCESSED` payroll requires payment blocking and review.
  - `PAID` payroll requires `SUPER_ADMIN` notification and manual recovery review.
  - No automatic salary recovery or historical payment modification.

## 4. Safe to Defer Post-Deployment (With Feature Gates OFF)

1. `ENABLE_PAYROLL=true` & CA rules `K1–K9` + `P8` bank/ECR/24Q exports
2. `ENABLE_INSTITUTE=true` & Institute rules `T2.1–T2.5`, `T5.13`
3. `ENABLE_COMPANY_MAIL=true` & Live Zoho OAuth/domain integration
4. `EMAIL_ENABLED=true` & Production SMTP/Resend email delivery (use manual `/activate` links initially)
5. Production S3 object storage (`S3_*`, if document upload workflows remain disabled at launch)
6. Automated cron schedulers (`applyDueEmploymentChanges`, `applyDueExitChanges`, `salary-effective-notifications`)
7. `OPT-05`–`OPT-07` visual/motion polish, `ARCH-06`, incremental `parseJsonBody`, `TUT-02`–`TUT-05` interactive mission expansions, and Prisma CLI `devDependencies`/major upgrade (`GHSA-7589-6fvf-x4pw` absent from runtime).
