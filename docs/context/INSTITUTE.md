# YBW Institute — Students, Training, Placement & Finance

**Last verified revision:** `feat/super-admin-owner @ 2d29476` + SA-02–SA-05 (2026-12-24).

## Purpose
Manages the full `YBW` (`INSTITUTE`) lifecycle: enquiries/drafts, admissions, student profiles, courses, batches, batch attendance, assessments, training completion & certificates, fee accounts/installments/cheques/receipts/refunds, and the placement pipeline (partners, external candidates, referrals, interviews, offers, follow-ups).

## Key Entry Points
- **Domain (`src/lib/institute/`):**
  - Scope & summary: `scope.ts` (`getInstituteScope`, `getOptionalInstituteScope`, `assertRecordInInstituteScope`), `summary.ts`, `money.ts`.
  - Students: `registration-loader.ts`, `student-directory.ts`, `student-service.ts`, `student-policy.ts`, `student-validation.ts`, `student-profile-view.ts`, `student-profile-client-api.ts`, `student-training.ts`, `student-completion.ts`, `student-certificate.ts`, `student-assessments-view.ts`, `student-history-view.ts`, `student-documents.ts`, `student-document-upload.ts`, `student-export.ts`.
  - Fees: `fee-calculations.ts`, `fee-ledger.ts`, `fee-dashboard.ts`, `fee-export-xlsx.ts`, `fee-receipt-pdf.ts`, `student-fees-view.ts`.
  - Placements: `placement-{candidates,eligibility,export,followups,interviews,offer,outcomes,partners,permissions,query,referrals,service,statistics,validation,workflow}.ts`.
- **Pages (`src/app/(app)/institute/`):** `students/`, `students/new`, `students/[id]`, `students/drafts/[draftId]`, `courses/`, `fees/`, `assessments/`, `placements/`.
- **APIs:** `/api/students/**`, `/api/student-drafts/**`, `/api/courses`, `/api/batches/**`, `/api/enroll`, `/api/assessments`, `/api/fees/**`, `/api/placements/**`.

## Dependencies
- Gated by `isInstituteEnabled()` (`ENABLE_INSTITUTE="true"`; OFF by default in production).
- Student documents use `src/lib/documents/access.ts` and fail closed (`403`) when the Institute gate is OFF.
- Monetary math uses `Prisma.Decimal` via `src/lib/shared/money.ts` and `fee-ledger.ts` (`FEE_TZ = 'Asia/Kolkata'`, Indian FY `DocumentSequence` counters).

## Business Rules & Permissions
- **No student portal login (locked owner decision):** Students are office-use records managed by Institute staff; `STUDENT` login rows are rejected at `authorize()`.
- **Role & company scoping:** Visible only to `SUPER_ADMIN` and staff with `INSTITUTE` company scope (`YBW`). **HR fee rule:** Institute `HR` has **read-only** visibility into fee records; writes/collections/voids/refunds require `SUPER_ADMIN` or `COMPANY_ADMIN` (`YBW`).
- **Fee ledger integrity:** Confirmed net collections = `PAYMENT - REFUND`. Pending cheques count toward cap exposure, not confirmed collections. Voided charges are excluded from outstanding balances; per-account outstanding is floored at `0.00`. Minimum reason enforced on voids/refunds.
- **Deletion safeguards:** Courses/batches linked to enrollments or fee ledgers cannot be deleted until unlinked.
- **Placement confirmation:** Confirmed `JOINED` requires `actualJoiningDate` and `confirmedBy` on referrals (or non-archived `Placement.status = 'JOINED'`).

## Important Tests
- `tests/lib/institute/fee-calculations.test.ts`, `student-directory-phase02c1.test.ts`, `student-profile-phase02c2b.test.ts`, `student-training.test.ts`, `student-certificate.test.ts`, `scope.test.ts`, `fee-reason-min.test.ts`, `t1-schema-company-id.test.ts`, and `placement-*.test.ts` (12 suites).
- `tests/app/api/institute-production-gate.test.ts`
- `e2e/phase8-institute.spec.ts`, `e2e/student-profile-phase02c2d.spec.ts`

## Pending Decisions
- GST treatment on institute fees and operational `ENABLE_INSTITUTE` production activation require owner/CA sign-off.
- Handover references: `docs/PLACEMENT-SCHEMA-HANDOVER.md`, `docs/PLACEMENT-DOMAIN-HANDOVER.md`, `docs/PLACEMENT-BATCH2-HANDOVER.md`, `docs/TRAINING-BATCH2-HANDOVER.md`.
