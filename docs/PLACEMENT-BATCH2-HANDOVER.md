# Placement and training integration handover

## What is connected

The placement workspace under /institute/placements uses the scoped APIs in src/app/api/placements. Hiring partners and recruiters are institute records. Candidates can be students or external applicants. External applicants keep separate identities. Contact matches are suggestions for staff review.

Use referrals for new opportunities. Concurrent submissions for the same active candidate, partner and role return a conflict. A student can have parallel referrals and offers across roles or companies. Within a referral, keep one active offer at a time. There is no automatic student login, fee check, or message to the candidate.

Use the interview endpoint to schedule each round and record feedback. Staff approval allows an interview before training is complete. Selection comes from interview feedback. Accepting an offer does not change the student to placed. Confirm an actual joining date to update the referral and student or external candidate. Directory and dashboard counts include existing non-archived JOINED records and confirmed new joinings. Legacy PLACED rows remain historical without a fabricated joining date.

Follow-up scheduling creates an internal notification. Staff can dispatch due reminders manually. The dispatch claims unreminded rows within a transaction. No live scheduler was enabled. Placement spreadsheets and fee exports require an authorized admin. HR retains scoped read access.

## Training history

The migration 20261223001000_enrollment_history replaces the prior all-history constraint with a unique active enrollment per student and batch. A return to the same batch creates a fresh enrollment, retaining previous completion, dropout and transfer records. This supersedes the reactivation note in TRAINING-BATCH2-HANDOVER.md. A rollback to the old constraint may be impossible after rejoining. Preserve history and review a restore plan before any rollout.

## Verification

The isolated regression batch passed 174 tests in 36 files. tests/integration/batch2b-placement.test.ts exercises duplicate referral contention, eligibility, selection, follow-ups, reminder contention, offer acceptance, actual joining, further opportunities, HR export denial and separate external candidates. The enrollment regression verifies the old completion remains after rejoining.

e2e/training-batch2a.spec.ts passed in Chromium at 1440 and 390 pixels with setup and warmup. It uses synthetic fixtures, verifies attendance and hiring partner persistence, checks PDF output and verifies HR export denial. Joining and external candidate processing were exercised through APIs. Production file storage, actual offer-letter upload, live reminder delivery, and the full visual referral-to-joining path were not verified in this batch.
