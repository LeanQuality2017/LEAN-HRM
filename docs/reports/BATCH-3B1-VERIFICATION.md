# Batch 3B-1 Fee Ledger Integrity — Verification Report

**Branch:** `fix/p1-audit-remediation`  
**Date:** 2026-11-30  
**Scope:** Batch 3B-1 only. Batch 3B-2 not started. No merge. No push.

## Database identity

| Target | Result |
| --- | --- |
| TCP `127.0.0.1:5433` | Reachable |
| TCP `127.0.0.1:5432` | Reachable |
| `TEST_DATABASE_URL` | `unihr_test` / `unihr_tester` (writes/tests only) |
| `DATABASE_URL` | `unihr` / `unihr` (read-only evidence) |
| Docker | Used existing running containers only; none were started by this batch |

Dev `unihr` FeePayment columns (pre-migration): `id, studentId, amount, method, invoiceNo, note, paidAt, receivedById` (no `companyId` on that live schema snapshot). Five demo payments, methods CASH/UPI/BANK/CARD, invoices `INV-2026-0001`..`0005`, all one-enrollment, no duplicate invoices, no `DocumentSequence`.

Test DB already had `20261126153500_fee_ledger_integrity` applied. Migration folder was **not** renamed.

## WHAT CHANGED

- Append-only fee ledger: PAYMENT/REFUND kinds, PENDING/CONFIRMED/BOUNCED/VOID statuses.
- `DocumentSequence` receipt numbers `{CODE}/{FY}/{seq}` and `{CODE}/R/{FY}/{seq}` (India FY Apr–Mar, Asia/Kolkata).
- POST `/api/fees` derives company from student; ignores client `companyId`; requires course; Decimal amounts via `serializeMoney`.
- Refund, void, cheque clear/bounce routes. DELETE authenticates then 405 for every role (401 if unauthenticated).
- Course.fee `0` skips overpayment cap.
- SUPER_ADMIN and in-scope COMPANY_ADMIN may void refunds (and pending cheque payments) with reason.
- HR FEE_* audit amounts visible for `FeePayment` only via `redactAuditMetaForReader`. `salary-visibility.ts` unchanged.
- UI: course, method (no CARD for new rows), cheque fields, UUID idempotency, refund/void/clear/bounce. No Delete.
- Students, student dashboard, fees CSV use net confirmed / serialized money.

## FILES TOUCHED

- `prisma/schema.prisma`
- `prisma/migrations/20261126153500_fee_ledger_integrity/migration.sql`
- `src/lib/institute/fee-ledger.ts`
- `src/lib/constants.ts`, `src/lib/validation.ts`, `src/lib/audit.ts`
- `src/app/api/fees/route.ts`, `src/app/api/fees/refund/route.ts`, `src/app/api/fees/[id]/void/route.ts`, `src/app/api/fees/[id]/cheque/route.ts`
- `src/app/api/audit/route.ts`, `src/app/(app)/audit/page.tsx`
- `src/app/api/export/[type]/route.ts`, `src/app/api/companies/[id]/delete/route.ts`
- `src/app/(app)/institute/fees/page.tsx`, `src/app/(app)/institute/fees/actions.tsx`
- `src/app/(app)/institute/students/page.tsx`, `src/app/(app)/dashboard/page.tsx` (student fee section)
- `tests/lib/institute/fee-ledger.test.ts`, `tests/lib/audit-fee-redaction.test.ts`, `tests/integration/batch3b1-fee-ledger.test.ts`
- `tests/integration/batch3a-institute-isolation.test.ts` (fees DELETE now 405)
- `docs/reports/BATCH-3B1-VERIFICATION.md`, `docs/ROADMAP.md` (working tree; ROADMAP also contains pre-existing unrelated rewrite)

## HOW VERIFIED

```
npx tsc --noEmit          # pass
npx eslint .              # pass
npx next build            # pass
npx prisma validate       # pass
```

Vitest (process `DATABASE_URL` forced to `TEST_DATABASE_URL` so Prisma hits `unihr_test` / `unihr_tester`):

- `tests/lib/institute/fee-ledger.test.ts` pass
- `tests/lib/audit-fee-redaction.test.ts` pass
- `tests/integration/batch3b1-fee-ledger.test.ts` pass (receipt, idempotency, cap, fee=0, UPI unique, cheque pending/clear/bounce, refund/void restore, DELETE 401/405, PATCH amount rejected, CARD/future/cross-tenant, HR FEE amount in audit)
- `tests/integration/batch3a-institute-isolation.test.ts` pass

## ISSUES / NOTES

1. **BOUNCED cheques still occupy** `FeePayment_cheque_unique` (`status <> 'VOID'`). Re-presenting the same cheque number requires voiding the bounced row. Not changed: migration already applied on `unihr_test`.
2. **Dev `unihr` was not migrated** (read-only). App against 5432 still has legacy FeePayment until an approved migrate.
3. **`SHADOW_DATABASE_URL` missing** in `.env`; tests used TEST URL as shadow in-process only.
4. **Payroll LOCKED→DRAFT** remains forbidden in source; not modified. Live payroll probe not run.
5. **Pre-existing dirty tree** preserved (playwright, self-punch, archive staged files, playbook, package.json, login/globals). Dashboard `canPunch` unrelated line was kept out of the 3B-1 commit and restored in the working tree.
6. **`docs/ROADMAP.md`** already had an unrelated uncommitted rewrite; 3B-1 status was added on disk. That file is omitted from the 3B-1 commit so the rewrite is not mixed in.
7. Cheque unique / UPI unique are partial SQL indexes (not in Prisma schema), which is required.

## Assumptions (PENDING client/CA only where noted)

- Course.fee = 0 means no cap (owner-approved).
- New payments cannot use CARD (legacy CARD rows remain).
- Refunds of CHEQUE method are CONFIRMED immediately; only PAYMENT cheques start PENDING.
- Void allowed for refunds and pending cheque payments, not for confirmed payments (use refund).
- India FY April–March in Asia/Kolkata.

## Stop conditions honoured

- No `prisma db push`
- No Docker start
- No merge / push
- Batch 3B-2 not started
- Real `.git/index` preserved via `GIT_INDEX_FILE` for the 3B-1 commit
