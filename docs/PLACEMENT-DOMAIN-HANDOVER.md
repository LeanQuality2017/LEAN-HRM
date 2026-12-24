# Placement Domain Handover (Batch 1B)

Scope: pure, DB-free placement domain modules and unit tests only. No Prisma schema, migrations, shared files, APIs, UI, or database writes were changed in Batch 1B. This is the handover for Batch 1B; Batch 1A (Students) is owned separately.

## Ownership

Batch 1B files:
- `src/lib/institute/placement-eligibility.ts`
- `src/lib/institute/placement-permissions.ts`
- `src/lib/institute/placement-outcomes.ts`
- `src/lib/institute/placement-workflow.ts`
- `src/lib/institute/placement-offer.ts`
- `src/lib/institute/placement-interviews.ts`
- `src/lib/institute/placement-referrals.ts`
- `src/lib/institute/placement-partners.ts`
- `src/lib/institute/placement-candidates.ts`
- `src/lib/institute/placement-followups.ts`
- `src/lib/institute/placement-statistics.ts`
- `src/lib/institute/placement-export.ts`
- `tests/lib/institute/placement-*.test.ts`
- `docs/PLACEMENT-DOMAIN-HANDOVER.md`

Shared files (`src/lib/constants.ts`, `src/lib/validation.ts`, `src/lib/institute/scope.ts`, `student-*`, API routes, UI, `prisma/schema.prisma`) are untouched and remain owned by other batches. `placement-offer.ts` imports `./money` and `placement-statistics.ts` imports `@/lib/shared/money` read-only.

## Modules and contracts

### Eligibility — `placement-eligibility.ts`
`getPlacementEligibility(input, action)` returns ordered block reasons:
- `RESUME_REQUIRED` when no resume, for both `PROGRESSION` and `INTERVIEW`.
- `EARLY_INTERVIEW_APPROVAL_REQUIRED` for `INTERVIEW` when training is not completed and no early-interview approval exists.
- `ALREADY_PLACED` for `PROGRESSION` when the student already has a confirmed placement.
- Pending fees do not block; already-placed students may still attend interviews. Unknown actions throw.

### Permissions — `placement-permissions.ts`
Actor comes from the authenticated server session only.
- `canManagePlacement`: `SUPER_ADMIN` (any non-empty target) or `HR`/`COMPANY_ADMIN` with the target institute in `instituteIds`.
- `canViewPlacementSalary`: same as management.
- `canExportPlacement`: management except `HR` (scoped admin and super admin only).

### Outcomes — `placement-outcomes.ts`
`isConfirmedJoining(outcome, asOf)` is true only when `status === 'JOINED'`, `confirmedBy` is non-blank, and `actualJoiningDate` is a valid date on or before `asOf`. Legacy `PLACED`, offers, and invalid/future dates never count.

### Workflow — `placement-workflow.ts`
`canTransitionPlacement(from, to, evidence)` permits:
`REFERRED → SHORTLISTED|REJECTED|WITHDRAWN`, `SHORTLISTED → INTERVIEWING|REJECTED|WITHDRAWN`,
`INTERVIEWING → SELECTED|REJECTED|WITHDRAWN`, `SELECTED → OFFER_RECEIVED|REJECTED|WITHDRAWN`,
`OFFER_RECEIVED → OFFER_ACCEPTED|OFFER_DECLINED|WITHDRAWN`, `OFFER_ACCEPTED → JOINED|WITHDRAWN`,
`OFFER_DECLINED → OFFER_RECEIVED|WITHDRAWN`; terminal `REJECTED`, `WITHDRAWN`, `JOINED`.
`REJECTED` requires a non-blank rejection reason; `JOINED` requires confirmed joining evidence at `asOf`. Transitions apply to one referral; other referrals and offers stay open.

### Offers — `placement-offer.ts`
- `parseAnnualCtcInr(text)` accepts decimal text only and returns a fixed-2 `Prisma.Decimal` via `parseNonNegativeMoney` (max institute money, non-negative, ≤ 2 decimals).
- `normalizeOfferLetterReference(value)` returns trimmed reference or `null`; rejects blank or non-string.
- `canRecordOffer(existing, candidate)` allows multiple offers across referrals/companies and blocks only a second active (`OFFER_RECEIVED`/`OFFER_ACCEPTED`) offer on the same referral; a new offer is allowed after `OFFER_DECLINED`/`WITHDRAWN`.
- `hasAcceptedOffer` and `summarizeOffers` support status reporting without closing other offers.
- Caller must verify any attachment belongs to the offer and tenant.

### Interviews — `placement-interviews.ts`
- `addInterviewRound(rounds, input)` appends unlimited sequential rounds (`roundNumber` = max + 1) with `SCHEDULED`/`PENDING`/no feedback; validates valid date, mode (`IN_PERSON|VIDEO|PHONE`), non-blank interviewer.
- `recordInterviewFeedback(rounds, roundNumber, { feedback, result })` sets `COMPLETED`, trimmed non-blank feedback, result `SELECTED|REJECTED|ON_HOLD`; rejects unknown/cancelled rounds and `PENDING`/unknown results; returns a new array.
- `summarizeInterviewRounds` returns total/completed/scheduled counts and latest result.

### Duplicate referral prevention — `placement-referrals.ts`
Referral identity is `studentId + hiringCompanyId + normalized role` (trimmed, collapsed spaces, lowercase). `isDuplicateActiveReferral` / `assertNoDuplicateReferral` block duplicates only while an existing referral is active; re-referral after `REJECTED`/`WITHDRAWN` is allowed, and different role or company is always allowed. `OFFER_DECLINED` is still active for duplicate purposes.

### Hiring company and recruiter validation — `placement-partners.ts`
- `normalizeHiringCompany`: required name (≤ 120), optional http(s) website (≤ 200), optional location (≤ 120).
- `normalizeRecruiter`: required company id and name, optional email (lowercased, pattern-checked) and phone (pattern-checked, whitespace collapsed).
- Exports `normalizeOptionalEmail` / `normalizeOptionalPhone` for reuse by candidate validation.

### External candidates — `placement-candidates.ts`
`normalizeExternalCandidate` requires full name and at least one of email/phone, validates both, trims optional source, and always returns `isStudent: false`, `hasLogin: false`. `findCandidateMatchesForReview` returns matching existing ids by email/phone for manual review only; no auto-merge and no mutation.

### Internal follow-up reminders — `placement-followups.ts`
- `getFollowUpStatus(nextFollowUpAt, now, leadDays=1)` returns `NOT_SCHEDULED|SCHEDULED|DUE_SOON|OVERDUE`; overdue if due before `now`, due soon within `leadDays` (0–30 whole days).
- `scheduleFollowUp(from, days)` adds 1–365 whole days.
- `getInternalFollowUpReminders(items, now, leadDays)` returns due/overdue items sorted by due date then referral id. Reminders are internal staff only: students have no login or notification inbox.

### Statistics — `placement-statistics.ts`
`computePlacementStats(rows, asOf)`:
- `confirmedJoined` uses `isConfirmedJoining` only (never `PLACED`, offers, future dates, or missing confirmer).
- `placementRatePercent` = confirmedJoined / totalReferrals × 100 rounded to 2 decimals, or `null` when empty.
- `averageAnnualCtcInr` is a fixed-2 string via Decimal arithmetic, excluding `WITHDRAWN` rows and null/negative values; `null` when no values.
- Also reports total, active, withdrawn, rejected counts.

### Authorized Excel export — `placement-export.ts`
`getAuthorizedPlacementExportColumns(actor, instituteId)` returns `[]` when export is not allowed; otherwise the base columns (`studentCode`, `studentName`, `hiringCompany`, `roleTitle`, `status`, `offerStatus`, `actualJoiningDate`) plus `annualCtcInr` only when the actor may view salary. `buildPlacementExportSheet(rows, columns)` emits header + string rows for only the authorized columns, blank for missing/invalid values; empty columns yield an empty sheet.

## Review outcomes (Batch 1B item 8)

- **Multiple offers:** allowed across referrals and companies; one active offer per referral; accepting/declining one offer does not close other offers or referrals; a fresh offer after decline/withdrawal is allowed.
- **Actual joining confirmation:** `JOINED` requires `actualJoiningDate` on or before the evaluation date plus a non-blank confirmer; legacy `PLACED`/offer statuses never count as placed.
- **Already-placed student eligibility:** new progression is blocked with `ALREADY_PLACED`; interviews remain open with a resume (existing behavior preserved). Pending fees remain non-blocking.

## Owner decisions still pending (not encoded as hard blocks)

- Whether a confirmed placed student may be referred again after an explicit admin override (currently `ALREADY_PLACED` blocks progression; caller may decide override policy).
- Whether pending fees should block progression or only interviews (currently non-blocking; existing test asserts non-blocking for interviews).
- Whether a student may hold multiple accepted offers, and whether salary visibility should be narrowed below all scoped managers.
- Whether external candidate contact matches must always be reviewed before a new record is created.
- Reminder lead days per institute and whether reminders also trigger email.

## Verification

Placement-specific unit tests (no DB, no Prisma client calls):
```
npx vitest run tests/lib/institute/placement-*.test.ts
```
Targeted lint:
```
npx eslint src/lib/institute/placement-*.ts tests/lib/institute/placement-*.test.ts
```
No full build, API, UI, database, commit, or push was performed in Batch 1B.
