# LEAN CUBE Tutorial & Mission Coverage Matrix (TUT-04.1 — Option A)

Generated strictly from verified source definitions (`src/lib/tutorial/`), `src/lib/nav.ts`, and `src/lib/page-guard.ts`.

**Totals:** **39 spotlight tours** (`1` Super Admin dashboard + `3` role dashboards + `35` module tours) and **19 missions** (**13 deep interactive missions** + **6 navigation/readiness missions**) = **58 learning items**.

## Classification Summary

| Category | Count | Items |
| --- | --- | --- |
| Spotlight-only tours | 39 | 4 role dashboards + 35 module tours |
| Deep interactive missions (`depth: 'interactive'`) | 13 | `register-first-employee`, `mission-employment-masters`, `mission-shift-holiday-setup`, `mission-accounts-provisioning`, `mission-course-batch-setup`, `mission-student-registration`, `mission-fee-collection`, `mission-placement-workflow`, `mission-apply-leave`, `mission-leave-approvals`, `mission-submit-work-report`, `mission-recruitment-pipeline`, `mission-admin-payroll-readiness` |
| Navigation/readiness missions (`depth: 'navigation'`) | 6 | `super-admin-fresh-start` (Option A), `mission-mark-attendance`, `mission-review-salary-zone`, `mission-update-profile`, `mission-employee-lifecycle`, `mission-ybw-institute-flow` |

## Option A Fresh Start Order (`super-admin-fresh-start`)

Assumes **`LQS`, `LKE`, and `YBW`** companies, approved system settings/role definitions, and **one active `SUPER_ADMIN` login** are preserved (no company creation UI added):
1. `/companies` — Review preserved `LQS`, `LKE`, `YBW` records
2. `/settings/employment` — Departments, designations & locations
3. `/settings/shifts` — Verify shifts & defaults
4. `/settings/week-off` — Verify week-off & Saturday rules
5. `/settings/holidays` — Verify holidays
6. `/settings/leave-types` — Verify leave types
7. `/settings/leave-accrual` — Review leave accrual rules
8. `/employees/register` — Register first employee *before* provisioning logins
9. `/accounts` — Provision Company Admin & HR logins (`SUPER_ADMIN` only; `UserCompanyScope` ≠ `EmployeeCompanyAssignment`)
10. `/settings/payroll` — Review payroll policy & salary structures
11. `/audit` — Verify audit trail

## Verification Evidence (TUT-07)
- **Full link & target audit (`node scratch/audit.mjs`):** **0 missing routes**, **0 unknown targets**, **0 missing nav items** (only `/profile` intentionally accessed from the header user menu).
- **Defects discovered & fixed:**
  1. `/settings/leave-types` (`Leave Types`, `SUPER_ADMIN` only) added to `Settings` group **before** `/settings/leave-accrual` + `CalendarX` icon in `NAV_ICONS` (`src/components/app-shell.tsx`).
  2. `/employees/lifecycle` (`Employees` group, `FileCheck2`) and `/calendar` (`Attendance` group, `CalendarCheck`) added to `src/components/app-shell.tsx` `sections` and `NAV_ICONS`.
  3. Submenu `<Link>` elements in `ShellNavLinks` now emit `data-tour={tourTargetForNavLabel(page.label)}` and listen for `unihr:tutorial-reveal-nav` to auto-expand collapsed sidebar sections and scroll items into view.
  4. `super-admin-fresh-start.ts` Step 4 stale target `nav-week-off` corrected to `nav-week-off-policy`.
  5. Removed hardcoded `CL, SL, PL` leave-code wording from `super-admin-fresh-start.ts` Step 6 and `module-tours.ts` (`settings-leave-types-tour`).
- **Dual Learning Modes & Persistence:** Explore Mode (`just watch`, zero data edits/submissions, auto-navigation) + Practice Mode (`learn by doing`, real validation, honest `Next` never falsely completes unperformed steps). Per-mode `v3` localStorage keys with transparent `v2 -> v3` migration into Practice Mode (`src/lib/tutorial/progress.ts`).
- **Tutorial unit suite (`npx vitest run tests/lib/tutorial/`):** **7/7 files, 49/49 tests passed** (`6.35s`).
- **Full Vitest (`npm test`, `unihr_test:5433`):** **232/233 files, 1,471/1,472 tests passed** (`196.31s`). 1 unrelated pre-existing CUID regex flake in `tests/integration/salary-templates-phase08b4d4a.test.ts:292` (random CUID `cmy033ni60007nfn43y8u30sb` matched `/6000/`).
- **Playwright TUT-06 + TUT-07 (`unihr_test:5433`, `.playwright/next-e2e`, port `3002`):** `tut06-onboarding.spec.ts` **4/4 passed**; `tut07-dual-modes.spec.ts` **2/2 passed** (`1440×900` & `390×844`, `0` console errors, `0px` horizontal overflow).
- **Static & build gates:** `npx tsc --noEmit` exit `0`, `npx prisma validate` exit `0`, `npx eslint` on all touched files exit `0`, isolated `npx next build` exit `0` (`101/101` pages, Next.js 16.4.5 Turbopack).

## Remaining Gaps / Disclosures
- Full 140+ test Playwright regression (`~36m`) was not re-run end-to-end inside this turn; targeted TUT-06 & TUT-07 specs passed 100%.
- Pre-existing unrelated CUID regex assertion in `tests/integration/salary-templates-phase08b4d4a.test.ts:292` was left untouched (out of TUT-07 scope).
- `unihr_demo:5434` (`http://localhost:3001`) was left running untouched; its `.demo/next` runtime bundle was not rebuilt or restarted in this turn to preserve the owner's live demo state until requested.
- `mission-employee-lifecycle` remains a guided navigation mission (3 screens) to avoid mutating live lifecycle status records.

## TUT-08 UX Refinement & Verification (2026-12-25)
- **Fixes applied:**
  1. Strict account/company scoping for spotlight tour completion in `src/components/tutorial/tutorial-provider.tsx` (removed cross-account `legacyCompletionKey` reads/writes; clears active overlays on identity change).
  2. Bounded DOM-readiness waiting (`MutationObserver` + `rAF`) for cross-route tour launches (`tutorial-provider.tsx`) and lazy/tabbed step targets (`use-tutorial-stage.ts`).
  3. `OnboardingDialog` mode sync with `preferredMode` (`practice` default) and `max-h-[calc(100dvh-1.5rem)] overflow-y-auto` mobile overflow protection (`onboarding-dialog.tsx`).
  4. `MissionPanel` footer separation between `Restart` and `Exit Guide` (`X` icon + divider in `mission-panel.tsx`).
  5. Friendly non-technical copy in `super-admin-fresh-start.ts` (removed `(Option A)` and raw `/route` strings from user-facing instructions).
- **Verification:** `e2e/tut08-ux-refinement.spec.ts` **4/4** (`1440px` & `390px` across `SUPER_ADMIN`, `COMPANY_ADMIN`, `HR`, `EMPLOYEE`, cross-account isolation, and cross-route Learning Center launch); Full Vitest **247/247 files, 1,542/1,542 tests PASS**; Full Playwright **154/156 PASS** (all `tut06`, `tut07`, `tut08` green).
