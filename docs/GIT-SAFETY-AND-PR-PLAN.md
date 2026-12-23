# GIT-01 — Working Tree Safety Backup, Git Audit & PR Plan

**Date:** 2026-12-23
**Mode:** SAFETY BACKUP & READ-ONLY GIT AUDIT (no Git stage, commit, push, PR, merge, stash, reset, clean, checkout, rebase, or DB changes)
**Verified Baseline:**
- **Branch:** `feat/employee-scoped-details` (tracking `origin/main`)
- **HEAD:** `f9673d54d54f8952f48d33aefe0640fccd847734` (`f9673d5`)
- **Remote:** `origin` → `https://github.com/LeanQuality2017/LEAN-HRM.git`
- **Upstream divergence:** `0 behind / 0 ahead` (`git rev-list --left-right --count origin/main...HEAD` = `0 0`)
- **Latest merged PR on `origin/main`:** PR #55 — `fix(institute): restrict fee writes, reconcile totals and improve salary navigation (09D) (#55)`
- **Pending entries (collapsed `git status --porcelain=v1`):** `409` (`176` tracked modified + `233` untracked top-level entries) — **matches** previously known baseline.
- **Pending entries (expanded `git status --porcelain=v1 -uall`):** `701` individual file entries.
- **Read-only `git fetch --all --prune`:** pruned 3 deleted remote-tracking branches (`origin/feat/company-payroll-configuration`, `origin/feat/salary-effective-notifications`, `origin/fix/phase-09d-business-corrections`).

---

## 1. External Private Local Recovery Backup (Verified)

Created **outside** `<REPO_ROOT>` with zero modifications to the working tree:

| Field | Value |
| --- | --- |
| **Backup Root** | `<PRIVATE_BACKUP_ROOT>\git01-20261223-222227` |
| **Working-Tree Files Copied** | `701` (matches `git status --porcelain=v1 -uall` exactly) |
| **Total Payload Size** | `9,126,429` bytes (~8.7 MB) |
| **Deleted / Skipped Entries** | `0` deleted / `0` skipped |
| **Binary-Safe Tracked Patch** | `tracked-working-tree.patch` (`1,421,950` bytes) |
| **Manifest & Checksums** | `manifest.json` (SHA-256 + byte length + Git status for every file) |
| **Git State Metadata** | `HEAD.txt`, `BRANCH.txt`, `git-status-uall.txt`, `git-status-collapsed.txt` |
| **Private Local Config (Separate)** | `private-local-config/` — `.env`, `.env.demo`, `.env.development.local` (`env-manifest.json`; **no secret values printed**) |
| **Integrity Verification** | Re-hashed every copied file against live working tree: **`VERIFY_HASH_MISMATCHES=0`** |

**Excluded from backup by design:** `node_modules/`, `.next/`, `.demo/`, `.playwright/`, `playwright-report/`, `test-results/`, `coverage/`, `out/`, `build/`.

### Recovery Instructions (Read-Only Reference — Do NOT Run Unless Needed)
1. **Verify integrity before restoring:** Compare SHA-256 hashes in `manifest.json` against files under `working-tree/`.
2. **Restore a single file:** Copy `<PRIVATE_BACKUP_ROOT>\git01-20261223-222227\working-tree\<rel-path>` back to `<REPO_ROOT>\<rel-path>`.
3. **Restore all tracked modifications cleanly on a fresh checkout of `f9673d5`:** Run `git apply --binary tracked-working-tree.patch` and copy untracked files from `working-tree/`.
4. **Restore local environment files:** Manually copy `.env`, `.env.demo`, `.env.development.local` from `private-local-config/` if needed.

---

## 2. Classification of All 701 Expanded Pending Entries

| Category | Count | Notes |
| --- | ---: | --- |
| **Employee management (E01–E08)** | 82 | Activation (E02B), registration (E02C), profile/change requests (E02D), employment/transfers/probation (E03), education/experience (E04), lifecycle/resignation/exit (E07), directory/export (E08). |
| **Leave and attendance (L01–L04)** | 56 | Leave calendar/sandwich (L01/L01.1), late marks (L02), cancellation reconciliation (L03), carry-forward/encashment (L04), holiday/shift/override updates. |
| **Student, training & placement** | 70 | Batch 1A training/placement foundation, Batch 2B placement workflow, enrollment history, external candidates, student certificates. |
| **Student finance** | 26 | Batch 3 fee accounts, charges, installments, reminders, XLSX export, receipt PDF. |
| **Tutorial framework (TUT-01–TUT-07.1)** | 30 | Spotlight tours, dual-mode Explore/Practice missions, onboarding dialog, Learning Hub, module guide pill fix. |
| **Demo environment tooling** | 6 | `scripts/demo/*` (`start-demo.ps1`, `stop-demo.ps1`, `smoke-demo.mjs`, `browser-check-demo.mjs`, `visual-walkthrough-demo.mjs`) and `scripts/seed-demo.ts`. |
| **Tests & automation (unit/integ/e2e)** | 122 | Vitest unit + integration suites and Playwright E2E specs across all above phases. |
| **Documentation & tracker** | 17 | `docs/HRMS-TRACKER.md`, `docs/ROADMAP.md`, `docs/RELEASE-READINESS-CHECKLIST.md`, `docs/SUPER-ADMIN-OWNER-AUDIT.md`, handover docs. |
| **Local tooling / skills / config** | 220 | Includes **214 third-party/vendor files under `.agents/`** (`hyperframes`: 88, `security-audit`: 78, `firebase-data-connect`: 17, `prisma-orm-setup`: 9, etc.) + root config (`eslint.config.mjs`, `.gitignore`, `.dockerignore`, `next.config.ts`, `tsconfig.json`, `package*.json`). |
| **Backend hardening & shared core** | 72 | Auth, session, rate limit, `api-auth.ts`, `page-auth.ts`, `page-guard.ts`, `constants.ts`, `validation.ts`, `nav.ts`, `app-shell.tsx`, `dashboard/page.tsx`, `audit`, `documents`, `company-mail`, `payroll/settlement`, `proxy.ts`. |
| **Total** | **701** | Verified exact sum from `git-status-uall.txt`. |

---

## 3. Repository Hygiene & Exclusions

- **Hygiene scan result:** `0` secrets, `.env*`, `.pem`, `.key`, `.dump`, PDFs, screenshots, videos, `.log`, or `playwright/.auth/` files in `git status`. All 18 `.sql` entries are legitimate `prisma/migrations/*/migration.sql` files.
- **`.gitignore` verification (`git check-ignore -v`):**
  - `.env`, `.env.demo`, `.env.development.local` → ignored (lines 34–35)
  - `local-backup/` → ignored via `local-*` (line 50)
  - `.demo/` → ignored (line 96)
  - `hrms students sample/` → ignored (line 93)
  - `playwright/.auth/` → ignored (line 86)
  - `preflight.log`, `*.log` → ignored (lines 53, 90)
- **Must stay OUTSIDE application PRs:**
  - All `.agents/skills/**` vendor files (`214` entries) — especially `.agents/skills/security-audit/*.cjs`, which previously broke repo-wide `npx eslint .`.
  - Root untracked scratch/handover notes (`LEAN-CUBE-Antigravity-Backend-Handover.md`, `LEAN-CUBE-Handover-E02B.md`, `T1.5-SUMMARY.md`) unless intentionally committed in a docs PR.

### Isolated Hygiene Fixes Applied in GIT-01
1. **`eslint.config.mjs`:** Added `".agents/skills/**"` to `ignores` so third-party skill `.cjs` scripts no longer trigger `@typescript-eslint/no-require-imports` errors while keeping 100% of `src/`, `tests/`, and `e2e/` lint coverage intact.
2. **`.gitignore`:** Removed the extra trailing blank line at EOF flagged in `git diff .gitignore`.

---

## 4. Migration Dependencies & Shared-File Coupling

### 18 Uncommitted Migrations (Strict Chronological Order — Preserve Checksums!)
1. `20261221121500_add_user_must_change_password` (Core Auth)
2. `20261221122500_add_login_rate_limit` (Core Auth)
3. `20261221123800_add_employee_activation_workflow` (E02B)
4. `20261221134000_add_employee_registration_e02c` (E02C)
5. `20261221153000_add_employee_profile_change_request` (E02D)
6. `20261221161000_add_employee_profile_correction` (E02D)
7. `20261221170000_add_employment_management_e03` (E03)
8. `20261221184500_add_employee_education_work_experience_e04` (E04)
9. `20261221193000_add_employee_lifecycle_e07` (E07)
10. `20261221201500_add_withdrawal_previous_status_e071` (E07.1)
11. `20261222120000_l01_leave_request_deductible_days` (**DESTRUCTIVE** — drops legacy `"days"` column; requires backup + reconciliation per `docs/RELEASE-READINESS-CHECKLIST.md`)
12. `20261222180000_l01_1_leave_sandwich_and_types` (L01.1)
13. `20261222200000_l02_l03_l04_leave_attendance` (L02–L04)
14. `20261222210000_batch1a_training_and_placement_foundation` (Institute Batch 1A)
15. `20261222220000_batch2b_placement_management` (Institute Batch 2B)
16. `20261222233000_placement_external_candidate_source` (Institute Placements)
17. `20261223001000_enrollment_history` (**Index replacement** — replaces unique constraint with partial unique index)
18. `20261223010000_batch3_student_finance` (Institute Batch 3 Finance)

### Core Shared Files (Cannot Be Blindly Split Without Breaking Builds)
- `prisma/schema.prisma` (contains models for **all** 18 migrations)
- `src/lib/constants.ts`, `src/lib/validation.ts`, `src/lib/nav.ts`
- `src/lib/api-auth.ts`, `src/lib/page-auth.ts`, `src/lib/page-guard.ts`, `src/proxy.ts`
- `src/app/(app)/dashboard/page.tsx`, `src/components/app-shell.tsx`

---

## 5. Recommended PR Sequence (Smallest Practical, Buildable Steps)

Because `prisma/schema.prisma` and the 10 shared core files tie features together, **artificial per-file splitting would produce broken intermediate builds**. Use this **6-PR dependency-ordered sequence** (excluding `.agents/skills/**` vendor files):

| Order | Branch Name | Title | Scope | Approx Files | Depends On | Required Verification |
| ---: | --- | --- | --- | ---: | --- | --- |
| **1** | `chore/hygiene-eslint-gitignore` | `chore: exclude .agents/skills from eslint and clean .gitignore` | `eslint.config.mjs`, `.gitignore`, `.dockerignore` (optional), `docs/GIT-SAFETY-AND-PR-PLAN.md`, `docs/SUPER-ADMIN-OWNER-AUDIT.md` | ~5 | None (`origin/main`) | `npx eslint .` exit `0`, `git diff --check` exit `0` |
| **2** | `feat/core-auth-and-employee-e01-e08` | `feat(employees): auth hardening and employee management E01-E08` | Migrations #1–#10 + core auth/hardening + E01–E08 routes/UI/libs + E01–E08 unit/integ/E2E tests | ~140 | PR #1 | `tsc`, `eslint`, `prisma validate`, `next build`, Vitest E01–E08, Playwright employee specs |
| **3** | `feat/leave-attendance-l01-l04` | `feat(leave): calendar-aware leaves, sandwich policy and attendance L01-L04` | Migrations #11–#13 + L01–L04 routes/UI/runners + L01–L04 unit/integ/E2E tests (**note destructive migration #11**) | ~80 | PR #2 | `tsc`, `eslint`, `prisma validate`, `next build`, Vitest L01–L04, Playwright leave specs |
| **4** | `feat/institute-training-placement-finance` | `feat(institute): training, placement pipeline and student finance (Batches 1A-3)` | Migrations #14–#18 + Institute/training/placement/finance routes/UI/libs + matching unit/integ/E2E tests | ~130 | PR #2 | `tsc`, `eslint`, `prisma validate`, `next build`, Vitest institute/finance, Playwright institute specs |
| **5** | `feat/tutorial-framework-tut01-tut07` | `feat(tutorial): spotlight tours and dual-mode interactive missions (TUT-01 to TUT-07.1)` | `src/lib/tutorial/`, `src/components/tutorial/`, minimal `app-shell.tsx`/`page-header.tsx`/`dialog.tsx` `data-tour` hooks + tutorial unit/E2E tests | ~40 | PR #2–#4 | `tsc`, `eslint`, `next build`, Vitest `tests/lib/tutorial/`, Playwright `tut06`/`tut07` |
| **6** | `chore/demo-tooling-and-docs` | `chore(demo): isolated demo environment scripts and updated roadmap/tracker` | `scripts/demo/*`, `scripts/seed-demo.ts`, `docs/DEMO-ENVIRONMENT.md`, `docs/HRMS-TRACKER.md`, `docs/ROADMAP.md`, `docs/RELEASE-READINESS-CHECKLIST.md`, `docs/TUTORIAL-COVERAGE.md` | ~25 | PR #5 | `npx eslint`, `smoke-demo.mjs` (read-only), verify no secrets/credentials committed |

> **Recommended First PR:** **PR #1 (`chore/hygiene-eslint-gitignore`)** — zero runtime/schema risk, immediately fixes `npx eslint .` repo-wide and commits the read-only SA-01 and GIT-01 documentation cleanly.

> **Important Note on Super Admin Implementation:** Approved upcoming Super Admin owner decisions (independent non-employee owner, multiple Super Admins with last-active protection, no personal salary/attendance/leave, Company Mail required with nullable `employeeId` migration reminder, emergency on-behalf leave with explicit `employeeId` and reason, management-only dashboard/tutorials) have been **recorded** in `docs/HRMS-TRACKER.md` and will be implemented in a **separate PR after** the sequence above.

---

## 6. Risks & Stop Gate

- **Do NOT** run `git add .` — that would accidentally stage all `214` third-party `.agents/skills/` files.
- **Do NOT** reorder or edit existing migration SQL files (preserves `_prisma_migrations` checksums).
- **Migration #11 (`l01_leave_request_deductible_days`)** drops legacy `"days"` column — requires verified backup + baseline query before any dev/prod rollout.
- **Next step:** Owner reviews this plan and authorizes PR #1 (or requests adjustments to PR grouping).
