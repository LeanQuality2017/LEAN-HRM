# Tutorials, Spotlight Tours & Guided Missions

**Last verified revision:** `feat/super-admin-owner @ 2d29476` + SA-06 (2026-12-24).

## Purpose
Provides role-aware spotlight tours, interactive/navigation missions with Explore vs. Practice dual learning modes, first-login onboarding, contextual module guide hints, and a centralized Learning Center header hub — with zero schema migrations or auto-submission of business forms.

## Key Entry Points
- **Domain (`src/lib/tutorial/`):** `types.ts`, `registry.ts` (substitutes `{{greeting}}`/`{{displayName}}`), `onboarding.ts` (eligible routes `'/dashboard'`, `'/companies'`; per-session snooze + skip persistence), `progress.ts` (mode-scoped `v3` `localStorage` keys with `v2 → v3` migration), `navigation.ts` (smart route reveal & unsaved-form guard), `geometry.ts` (`expandRect`, `findVisibleTutorialTarget`).
- **Definitions (`src/lib/tutorial/definitions/`):** `super-admin-dashboard.ts` (matches SA-04 Owner Dashboard targets), `role-dashboards.ts`, `module-tours.ts`, `registry.ts`.
- **Missions (`src/lib/tutorial/missions/`):** `registry.ts`, `super-admin-fresh-start.ts` (Option A 11-step setup), `register-first-employee.ts`, `setup-missions.ts`, `role-missions.ts`.
- **UI (`src/components/tutorial/`):** `tutorial-provider.tsx`, `onboarding-dialog.tsx`, `learning-hub-button.tsx`, `learning-hub-dialog.tsx`, `mission-panel.tsx`, `mission-highlight.tsx`, `mission-launcher.tsx`, `mission-dom.ts`, `tutorial-launcher.tsx`.

## Dependencies
- Reads live role, `userId`, `companyKey`, feature flags (`payroll`/`institute`/`companyMail`), `hasInstituteScope`, `displayName`, and `greeting` from `src/app/(app)/layout.tsx`.
- Coordinates with sidebar `unihr:tutorial-reveal-nav` listener in `src/components/app-shell.tsx` and Radix dialog guard in `src/components/ui/dialog.tsx`.
- Persists safe metadata **only** in browser `localStorage`/`sessionStorage` (no passwords, salary, or form values).

## Business Rules & Permissions
- **Owner-specific scoping (SA-04/SA-06):** Personal self-service missions (`mission-mark-attendance`, `mission-apply-leave`, `mission-submit-work-report`, `mission-review-salary-zone`, `mission-update-profile`) and personal tours (`leaves-tour`, `salary-zone-tour`) are restricted to `NON_OWNER_STAFF = ['COMPANY_ADMIN', 'HR', 'EMPLOYEE']`. `SUPER_ADMIN` onboarding, Fresh Start (12 steps starting at `/dashboard`), `accounts-tour`, `leave-approvals-tour`, and `company-mail-tour` provide owner-only administrative guidance.
- **Safety:** Tutorials never auto-submit forms, approve/reject requests, execute payroll, or trigger accrual/payment writes.
- **Dual modes:** **Explore** watches without edits; **Practice** verifies real DOM/route state and never falsely marks unperformed steps complete.
- **Personalization (SA-04.1):** Welcome card uses `${greeting}, ${displayName}!` when provided while preserving legacy fallback output when omitted.
- **Responsive fix (SA-06):** Floating `[data-module-guide-prompt]` pill uses CSS `body:has([data-slot="sidebar"][data-state=...])` to stay clear of both expanded (`15.5rem`) and collapsed (`4rem`) sidebar on desktop and fits cleanly on mobile (`390px`).

## Important Tests
- `tests/lib/tutorial/` (`registry`, `missions`, `coverage`, `geometry`, `tut04-interactive`, `tut06-onboarding`, `tut07-dual-modes`, `sa06-owner-tutorials`)
- `e2e/tut06-onboarding.spec.ts`, `e2e/tut07-dual-modes.spec.ts`

## Pending Decisions & Docs
- See `docs/TUTORIAL-COVERAGE.md` for full tour/mission inventory (58 learning items baseline) and `docs/TUT-05-CLEANUP-PLAN.md` for Option A demo handover history.
