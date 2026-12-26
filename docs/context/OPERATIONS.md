# Operations & Remaining Business Modules

**Last verified revision:** `feat/super-admin-owner @ 2d29476` + SA-02–SA-05 (2026-12-24).

## Purpose
Covers the Owner Dashboard analytics layer and supporting HRMS modules outside core payroll/leave/institute: Companies, Recruitment, Performance, Work Reports, Assets, Training, Announcements, Documents, Audit Log, and Exports.

## Key Entry Points
- **Owner Dashboard (SA-04):**
  - Pure helpers: `src/lib/dashboard/owner-metrics.ts` (zero DB imports).
  - Queries: `src/lib/dashboard/owner-queries.ts` (`loadOwnerDashboardData` non-financial + `loadOwnerFinancials` Decimal reveal).
  - Reveal API: `GET /api/dashboard/owner-financials` (`SUPER_ADMIN` only, `Cache-Control: no-store`).
  - UI: `src/app/(app)/dashboard/{page,owner-dashboard,owner-financial-context,owner-charts,owner-charts-loader,company-filter,kpi-strip,quick-actions}.tsx`.
- **Companies:** `/companies`, `/companies/[id]`, `GET/PATCH /api/companies` (`isActive` toggle preserved).
- **Recruitment:** `/recruitment`, `/api/jobs`, `/api/applications`.
- **Performance:** `/performance`, `/api/kpis`, `/api/reviews`.
- **Work Reports (EOD):** `/work-reports`, `/api/work-reports/**`.
- **Assets:** `/assets`, `src/lib/assets/{queries,service}.ts`, `/api/assets/**`.
- **Training:** `/training`, `src/lib/training/{queries,service}.ts`, `/api/training/**`.
- **Announcements:** `/announcements`, `src/lib/announcements/{queries,service}.ts`, `/api/announcements/**` (`SUPER_ADMIN` edit/archive).
- **Documents:** `src/lib/documents/{access,constants,mock-storage}.ts`, `src/lib/s3.ts`, `/api/documents/**`.
- **Audit & Exports:** `/audit`, `src/lib/audit.ts`, `/api/audit`, `/api/export/[type]/route.ts`, `/api/employees/export/route.ts`.

## Dependencies
- All modules use `getAdministeredCompanyIds` / `assertCompanyInScope` from `src/lib/api-auth.ts`.
- Document downloads enforce `assertDocumentReadable`, MIME allowlist, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, and sanitized `DOCUMENT_DOWNLOAD` audits (never expose `fileKey`).
- `public/sw.js` bypasses `/api/*` so private HR data never enters offline caches.

## Business Rules & Permissions
- **Owner Dashboard privacy:** Initial SSR payload excludes all salary/payroll/fee numbers; figures appear only after clicking **Reveal amounts**. Zero personal employee widgets for `SUPER_ADMIN`. Shared employees are deduplicated in consolidated headcount.
- **Owner exclusions (SA-03):** `SUPER_ADMIN` owners cannot submit EOD reports (`403`), be performance review targets (`403`), or appear in asset/training assignable pickers and attendance CSV exports. Company-scoped announcement fan-out **includes** active `SUPER_ADMIN` owners.
- **Announcements:** `SUPER_ADMIN` edits/archives; archived announcements (`archivedAt != null`) are hidden from active feeds and retained for history.
- **CSV safety:** Exports sanitize formulas (`tests/lib/csv-sanitize.test.ts`).

## Important Tests
- `tests/lib/dashboard/owner-metrics.test.ts`, `tests/integration/sa04-owner-dashboard.test.ts`, `tests/app/dashboard/{company-filter,settlement-count,responsive-layout}.test.ts`
- `tests/lib/announcements/service.test.ts`, `tests/lib/assets/service.test.ts`, `tests/lib/document-storage.test.ts`, `tests/lib/audit-fee-redaction.test.ts`, `tests/lib/csv-sanitize.test.ts`
- `e2e/sa04-owner-dashboard.spec.ts`, `e2e/phase2-dashboard.spec.ts`, `e2e/phase9-remaining.spec.ts`, `e2e/employee-documents.spec.ts`

## Pending Decisions
- Inline approve/reject modals inside Owner Dashboard Pending Action Center are intentionally deferred (links go straight to authorized review pages preserving mandatory reasons and step-up checks).
- Live S3 storage credentials are not enabled in local test/demo (uses signed local mock storage).
