# Placement Schema Handover (Batch 1A → Batch 1B)

**Migration:** `prisma/migrations/20261222210000_batch1a_training_and_placement_foundation/migration.sql`  
**Status:** Applied to `unihr_test:5433` (dev/prod migration awaits owner approval).

---

## 1. Compatibility with Existing `src/lib/institute/placement-*.ts`
All five Batch 1B domain modules (`placement-eligibility.ts`, `placement-offer.ts`, `placement-outcomes.ts`, `placement-permissions.ts`, `placement-workflow.ts`) were inspected read-only and left untouched. The schema and `src/lib/constants.ts` align directly with their contracts:

- **`placement-workflow.ts`:** `PLACEMENT_REFERRAL_STATUSES` in `src/lib/constants.ts` and `PlacementReferral.status` match `REFERRED`, `SHORTLISTED`, `INTERVIEWING`, `SELECTED`, `OFFER_RECEIVED`, `OFFER_ACCEPTED`, `OFFER_DECLINED`, `REJECTED`, `WITHDRAWN`, `JOINED`. `PlacementReferral.rejectionReason`, `actualJoiningDate`, and `confirmedBy` support the terminal/transition evidence checks.
- **`placement-outcomes.ts`:** `PlacementReferral` and `PlacementOffer` both include `status`, `actualJoiningDate DateTime?`, and `confirmedBy String?`.
- **`placement-offer.ts`:** `PlacementOffer.annualCtcInr` uses `Decimal? @db.Decimal(12, 2)` and `offerLetterRef String?`.
- **`placement-eligibility.ts`:** `Student` now stores `trainingCompletedAt DateTime?`, `earlyInterviewApproved Boolean @default(false)`, `earlyInterviewApprovedById String?`, `earlyInterviewApprovedAt DateTime?`, and `earlyInterviewReason String?`. Resume readiness continues to use `checkStudentResumeReadiness` / `assertStudentResumeReadyForPlacement` from `src/lib/institute/student-documents.ts`.

---

## 2. New & Updated Models in `prisma/schema.prisma`

### `Student` (additive columns)
- `dropoutReason String?`, `droppedAt DateTime?`, `rejoinedAt DateTime?`
- `trainingCompletedAt DateTime?`
- `earlyInterviewApproved Boolean @default(false)`, `earlyInterviewApprovedById String?`, `earlyInterviewApprovedAt DateTime?`, `earlyInterviewReason String?`
- Relations: `batchAttendances`, `placementReferrals`, `placementInterviews`, `placementOffers`, `earlyInterviewApprovedBy`

### `ExternalCandidate`
- `id`, `companyId`, `code` (`@unique`), `name`, `email?`, `phone?`, `qualification?`, `experienceType` (`FRESHER | EXPERIENCED`), `totalExperienceYears` (`Decimal(4,1)?`), `skillsSummary?`, `resumeDocumentId?`, `status` (`ACTIVE | PLACED | INACTIVE`), `archivedAt?`, `createdById?`, `updatedById?`, `createdAt`, `updatedAt`.

### `PlacementReferral`
- `id`, `companyId`, `studentId?`, `externalCandidateId?`, `companyName`, `role`, `jobLocation?`, `status` (default `REFERRED`), `referredAt`, `referredById?`, `rejectionReason?`, `withdrawnReason?`, `earlyInterviewApproved`, `earlyInterviewApprovedById?`, `earlyInterviewReason?`, `actualJoiningDate?`, `confirmedBy?`, `remarks?`, `createdAt`, `updatedAt`.

### `PlacementInterview`
- `id`, `companyId`, `referralId`, `studentId?`, `externalCandidateId?`, `roundNumber`, `roundName`, `scheduledAt?`, `mode?` (`IN_PERSON | ONLINE | PHONE`), `interviewerName?`, `outcome` (`SCHEDULED | PASSED | FAILED | NO_SHOW | CANCELLED`), `feedback?`, `recordedById?`, `createdAt`, `updatedAt`.

### `PlacementOffer`
- `id`, `companyId`, `referralId`, `studentId?`, `externalCandidateId?`, `annualCtcInr` (`Decimal(12, 2)?`), `offerLetterRef?`, `offerDate?`, `joiningDate?`, `status` (`PENDING | ACCEPTED | DECLINED | WITHDRAWN | JOINED`), `acceptedAt?`, `declinedAt?`, `declineReason?`, `actualJoiningDate?`, `confirmedBy?`, `remarks?`, `createdById?`, `createdAt`, `updatedAt`.

### `Placement` (Legacy Table)
- Preserved unchanged so existing `/api/placements` and `/institute/placements` continue working until Batch 1B cutover.

---

## 3. Shared Constants (`src/lib/constants.ts`)
- `PLACEMENT_REFERRAL_STATUSES`
- `PLACEMENT_INTERVIEW_OUTCOMES`
- `PLACEMENT_OFFER_STATUSES`
- `STUDENT_ENROLLMENT_STATUSES`
- `STUDENT_BATCH_ATTENDANCE_STATUSES`
