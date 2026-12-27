# LEAN CUBE HRMS — Optimization & Quality Roadmap

**Created:** 2026-12-25 (`SK-01`)
**Source Baseline:** `feat/demo02-tut08` (branched from `feat/super-admin-owner-pr @ 25c7316`), `unihr_demo:5434` (`55` migrations), `unihr_test:5433` (`1,542/1,542` Vitest, `154/156` Playwright).
**Rule:** Execute **ONE** approved phase at a time (`SK-01` → `TUT-08.1` → `OPT-01`..`OPT-09`) and **STOP** for Owner review between phases. Never override Owner decisions, `AGENTS.md`, or `.agents/rules/ENGINEERING_PLAYBOOK.md`.

---

## Preliminary Application Review Inventory (Phase 3 Baseline)

### Confirmed Defects
- **`e2e/e02d-employee-profile.spec.ts:280`:** Strict-mode locator `getByText('Mee-390px')` matches both header display name and Personal tab `<dd>` (queued for `TUT-08.1`).
- **`e2e/l01-1-leave-corrections.spec.ts:16`:** Transient `#email` login timeout at `390px` observed during full sequential Playwright run (queued for `TUT-08.1`).

### Security or Privacy Concerns
- **Process-local rate limiting (`src/lib/rate-limit.ts`):** Suitable for single-instance demo/dev; multi-instance production requires distributed backing (queued for `OPT-03` / `OPT-09`).
- **Session management & notification preferences (`SA-01` E24):** No active session-list/revocation or per-user notification preference UI yet (queued for `OPT-03`).
- **Audit retention cascade:** Baseline `AuditLog` user relations cascade on delete; immutable/archival retention review queued for `OPT-03`.

### Performance Opportunities
- **Playwright & Vitest execution time:** Full Playwright (`--workers=1`) runs ~25.7m and Vitest evaluates 995 modules across isolated workers (`203s`); route/query hot paths, N+1 checks, and list pagination bounds queued for `OPT-02` & `OPT-08`.
- **Dashboard & directory query indexes / payload size:** Audit heavy list/export endpoints and dashboard aggregations for redundant queries (`OPT-02`).

### UI / UX Improvements
- **Cross-module UI consistency (`OPT-05`):** Verify uniform use of `PageHeader`, `EmptyState`, table/drawer patterns, and `antislop.md` compliance across all 44 `(app)` pages.
- **Responsive & a11y sweep (`OPT-06`):** Audit keyboard focus traps, ARIA labels, contrast, and `390px` mobile layouts outside the already-verified tutorial and SA-02–SA-05 surfaces.
- **Motion & loading polish (`OPT-07`):** Standardize skeleton/loading states, button press feedback, and `prefers-reduced-motion` across non-tutorial drawers/forms without adding decorative motion to frequent workflows.

### Test Coverage Gaps
- **Interactive mission browser coverage (`TUT-08.1`):** Expand browser E2E coverage for `MissionPanel` Practice/Explore edge cases (unsaved-form guard, missing-target notice) alongside the 2 remaining Playwright failures.
- **Concurrency & boundary regressions (`OPT-04`, `OPT-08`):** Verify any remaining edge cases in leave carry-forward, F&F settlement overlap, and statutory calculations.

### Already Compliant (Preserve Untouched Unless Defect Found)
- **Auth & Tenant Isolation:** `requireAuth()`, `handle()`, `getAdministeredCompanyIds()`, `getEmployedCompanyIds()`, `assertCompanyInScope()`, `216` routes / `328` methods verified in `authz-matrix-manifest.test.ts`.
- **Owner Identity & Exclusions (SA-02–SA-04.1):** Independent `User`-only `SUPER_ADMIN`, `FOR UPDATE` last-active owner guard, `EXCLUDE_OWNER_EMPLOYEE_WHERE`, masked Owner financials (`no-store`), `resolveDisplayName`, `getTimeZoneGreeting`.
- **Company Mail Security (SA-05/SA-05.1/SA-07):** Nullable `employeeId` migration, atomic sync leases, domain policy enforcement on callback/send/sync/refresh, `ENABLE_COMPANY_MAIL=false` default.
- **Tutorial Core (TUT-01–TUT-08):** Account-scoped progress, `MutationObserver` target readiness, Explore/Practice dual modes, mobile overflow guards.

### Owner Decisions Required (Deferred — Do Not Invent)
- **CA-Gated Payroll Rules (`docs/PAYROLL-DECISIONS.md`):** `K1`–`K9` (working-days divisor, OT multiplier, PF ceiling proration, ESI continuation, PT Feb apportionment, missing-attendance policy, encashment divisor, gratuity rounding, statutory bonus base). `ENABLE_PAYROLL` stays `false` in production until CA sign-off.
- **Live Company Mail Credentials & Domains:** Zoho OAuth client, approved domain map (`COMPANY_MAIL_ALLOWED_DOMAINS`), `COMPANY_MAIL_ENCRYPTION_KEY`, and production `ENABLE_COMPANY_MAIL=true` timing.
- **Legacy Owner Cutover (`docs/SA-02-OWNER-TRANSITION-AND-MAIL.md`):** Timing to transition/disable legacy `DEMO-GRP-001` linkage on `unihr_demo` after clean independent owner verification.
- **Attendance Web vs. Biometric Cutoff Alignment:** Owner policy confirmation if cutoffs are unified.

---

## Sequential Execution Queue

| Phase | Title | Scope | Applicable Skills | Existing Evidence | Dependencies | Acceptance Criteria & Verification | Status | Owner Approval |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **SK-01** | Permanent Skill Integration & Routing | Skill inventory, `.agents/rules/PROJECT_SKILLS.md`, preliminary review, roadmap & tracker | `headroom`, `prompt-engineering-patterns` | Verified skill dirs across `X:\LEAN-HRM`, `~/.agents/skills`, worktree | None | Routing doc, roadmap, tracker, `CURRENT-TASK.md` created; zero `src/`/DB changes | **DONE** (2026-12-25) | Completed |
| **TUT-08.1** | Tutorial Refinement & 2 Remaining Playwright Failures | Fix `e02d-employee-profile.spec.ts:280` strict-mode locator, stabilize `l01-1-leave-corrections.spec.ts:13`, polish mobile `MissionPanel` & copy, verify `157/157` Playwright | `systematic-debugging`, `webapp-testing`, `emil-design-eng`, `verification-before-completion` | `157/157` Playwright PASS, `1,542/1,542` Vitest PASS, `tut08-1-walkthrough` | SK-01 | `157/157` Playwright green on `unihr_test:5433`; `tsc`, `eslint`, `prisma validate`, `next build` pass | **DONE** (2026-12-26) | Completed |
| **OPT-01A** | Backend Quality & Architecture Audit | Read-only `/swarm` audit of route/service/domain separation, business logic consistency, and API reliability | `architecture-patterns`, `nodejs-backend-patterns`, `api-and-interface-design`, `systematic-debugging`, `verification-before-completion` | `docs/audits/OPT-01-BACKEND-ARCHITECTURE-AUDIT.md` (`15` confirmed, `1` rejected) | TUT-08.1 | Verified findings report, prioritized correction batches, tracker updated; zero `src/`/DB changes | **DONE** (2026-12-26) | Completed |
| **OPT-01** | Backend Quality & Architecture | Execute approved `OPT-01` batches (`OPT-01B`/`OPT-01B.1`, `OPT-01C`/`OPT-01C.1`, `OPT-01D`, `OPT-01E`, `OPT-01F`, incl. deterministic transaction-interleaving verification, full-repo Playwright, `npm run build`, Docker smoke test, and hygiene inspection) tracked in [`docs/OPT-01-FINDINGS-TRACKER.md`](OPT-01-FINDINGS-TRACKER.md) | `nodejs-backend-patterns`, `architecture-patterns`, `api-and-interface-design`, `anti-slop` | `docs/audits/OPT-01-BACKEND-ARCHITECTURE-AUDIT.md`, `256/256` Vitest (`1,583/1,583`), `161/165` initial Playwright (`e07` `2/2` + `l01-1` `2/2` PASS on rerun; `rbac-and-scoping` `1` failure on populated `unihr_test`), `103/103` build, Docker smoke PASS | OPT-01A | Clean layering, concurrency/timezone/API/logging/service extractions verified, no contract drift (`api-contract.test.ts`), full Vitest + build pass | **DONE (OPT-01B..OPT-01F COMPLETE)** | Completed (13/15 findings fixed; `API-04` -> `OPT-02`, `ARCH-06` -> P3) |
| **DEP-01B** | Release Candidate Reconciliation & Verification | Phases 1–6 complete (`dep01b` recovery backup + SHA-256, `unihr_test` orphan cleanup + `opt01*` teardowns, CI run `51910983150` root-caused & fixed in `api-contract.test.ts`, clean `release/hrms-core-readiness` worktree from `56ad2a0`, Phase 5 Steps 1–11 PASS, `DEP-01C` requirements documented) | `verification-before-completion`, `systematic-debugging`, `prisma-orm-setup` | `256/256` Vitest (`1,583/1,583`), `165/165` uninterrupted Playwright (`23.5m`), `103/103` `npm run build`, Docker smoke PASS, `git diff --check` PASS, `unihr_test:5433` = 3 companies (`LKE`/`LQS`/`YBW`) | OPT-01 | Clean release candidate passes full Vitest, full Playwright (`--workers=1`), `next build`, Docker smoke, and hygiene checks | **DONE (Phases 1–6 COMPLETE)** | Ready for Phase 7 PR & Owner review |
| **DEP-01C** | Hosting, Network Access & Remote Owner MFA | Hosting audit, office-network-only access (`COMPANY_ADMIN`/`HR`/`EMPLOYEE`), remote `SUPER_ADMIN` MFA-verified session gate, RFC 6238 TOTP MFA + local `qrcode@^1.5.4` PNG QR, `pendingExpiresAt` expiry, additive migration (`56` on `unihr_test:5433`), integration/E2E tests | `security-audit`, `api-security-testing`, `nodejs-backend-patterns`, `verification-before-completion` | `release/office-network-owner-mfa` (reconciled on `origin/main @ a3f1e8f`), `56` migrations on `unihr_test:5433`, full Vitest `259/259` (`1,601/1,601`), Playwright `166/167` + `e07` rerun `4/4`, `tsc`/`eslint`/`diff` PASS, `108/108` build, Docker smoke PASS | DEP-01B | Confirmed hosting/IPv4/MFA policy; zero hardcoded observed IPs; office-network & MFA enforcement verified on `unihr_test:5433` | **DONE (DEP-01C.3 — PR ready; Airtel/hosting/prod config pending)** | Owner PR review + Airtel/hosting confirmation |
| **OPT-02** | Database & Performance Optimization | Review Prisma queries for N+1, missing indexes, unbounded lists, unnecessary client JS, and slow SSR loaders | `prisma-orm-setup`, `nodejs-backend-patterns`, `verification-before-completion` | `prisma/schema.prisma` (`55` migrations), `docs/context/PROJECT-MAP.md` | OPT-01 | Measurable query/render improvement, additive-only migrations if any (owner-approved), full Vitest + build pass | **PENDING** | Required (especially for any migration) |
| **OPT-03** | Authorization, Privacy & Defensive Security | Audit RBAC, tenant scoping, PII/salary redaction, rate limiting, `AuditLog` retention, session controls (`SA-01` E24) | `api-security-testing`, `security-audit`, `systematic-debugging` | `authz-matrix.test.ts` (`216` routes/`328` methods), `api-auth.ts` | OPT-02 | Zero authz/scope bypasses, `authz-matrix` & privacy tests pass, full Vitest + build pass | **PENDING** | Required before start |
| **OPT-04** | Payroll, Leave & Financial Integrity | Verify `Prisma.Decimal` precision, `serializeMoney()`, transactional balance/payroll locks, F&F overlap guards (`K1–K9` only if CA-confirmed) | `api-security-testing`, `architecture-patterns`, `verification-before-completion` | `tests/lib/payroll/*`, `tests/lib/leave/*`, `docs/PAYROLL-DECISIONS.md` | OPT-03 | Zero float money/day math, all financial & concurrency tests pass | **PENDING** | Required (CA sign-off for `K1–K9`) |
| **OPT-05** | UI Consistency & Design System | Align all `(app)` pages with `DESIGN-SYSTEM.md`, `UI-GUIDELINES.md`, `antislop.md`, and `shadcn` primitives | `frontend-design`, `ui-ux-pro-max`, `shadcn`, `anti-slop` | `docs/ui/*`, `antislop.md`, `src/components/ui/*` | OPT-04 | Consistent LEAN CUBE styling, zero design-system drift, build + Playwright UI checks pass | **PENDING** | Required before start |
| **OPT-06** | Responsive Design & Accessibility | Full `1440px` & `390px` audit, keyboard navigation, focus management, ARIA labels, contrast, `0px` horizontal overflow | `ui-ux-pro-max`, `emil-design-eng`, `webapp-testing` | `1440px`/`390px` Playwright specs | OPT-05 | Zero horizontal overflow, keyboard-operable dialogs/drawers/tables, Playwright pass | **PENDING** | Required before start |
| **OPT-07** | Motion, Loading & Interaction Refinement | Refine loading states, skeletons, press feedback, and `prefers-reduced-motion` across interactive workflows | `emil-design-eng`, `gsap-core`, `anti-slop` | `src/components/tutorial/*` patterns | OPT-06 | Smooth `transform`/`opacity` transitions, zero layout shift, reduced-motion compliant | **PENDING** | Required before start |
| **OPT-08** | End-to-End Workflow & Regression Verification | Full cross-role E2E regression (`SUPER_ADMIN`, `COMPANY_ADMIN`, `HR`, `EMPLOYEE`), non-destructive demo walkthrough | `webapp-testing`, `verification-before-completion` | `e2e/*.spec.ts`, `tests/**` | OPT-07 | `100%` Vitest + `100%` Playwright pass on `unihr_test:5433`, clean demo walkthrough on `:3001` | **PENDING** | Required before start |
| **OPT-09** | Production Readiness & Deployment Review | Verify `DEPLOY.md`, Docker/Compose, env checklists, feature gates, backups, migration dry-run, PR/release readiness | `verification-before-completion`, `prisma-orm-setup`, `security-audit` | `DEPLOY.md`, `docs/COMPANY-MAIL-PRODUCTION-CONFIG.md`, `docs/RELEASE-READINESS-CHECKLIST.md` | OPT-08 | Complete release checklist verified; production gates/secrets confirmed by Owner | **PENDING** | Required before release |
