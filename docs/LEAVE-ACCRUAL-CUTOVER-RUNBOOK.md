# Leave Accrual Ledger — Proposed Production Cutover Runbook

> **STATUS: PROPOSED — DO NOT EXECUTE WITHOUT OWNER & HR APPROVAL.**
> This runbook documents the production cutover sequence for transitioning from legacy leave balance updates to the append-only `LeaveAccrualLedger`. Do not invent a cutover date; leave `LEAVE_ACCRUAL_LEDGER_START` unset until HR approves the cutover start month.

## Preconditions

1. **No demo/role seeds in production:** Never run `prisma/seed.ts` or `scripts/seed-role-accounts.ts` against the production database (`unihr`). Both scripts fail closed in production.
2. **Ledger start unset prior to cutover:** Confirm `LEAVE_ACCRUAL_LEDGER_START` is unset or empty in the production `.env` throughout migration, deployment, snapshotting, and reconciliation.

## Cutover Sequence

### Step 1 — Apply Separately Approved Additive Schema Migration (Legacy App Still Running)
Keep the existing legacy application running. With separate release approval, apply the additive leave-accrual ledger migration (`prisma migrate deploy`) while the legacy app remains in place so `LeaveAccrualRun` and `LeaveAccrualLedger` exist without disrupting legacy operations.

### Step 2 — Complete Final Legacy Accrual & Pause Legacy Credit Writers
1. Allow HR/payroll to complete the final legacy leave accrual for the last pre-ledger month using the running legacy application.
2. Once the final legacy accrual is complete, pause/stop legacy credit writers (scheduled or manual legacy accrual jobs) so `LeaveBalance.credited` is quiescent.

### Step 3 — Take and Verify Fresh Backup of Final Balances (No TTY)
Before any snapshot or deployment, take a fresh production database backup using `pg_dump` without `-t` (no TTY) and verify the archive:
```bash
docker exec unihr-db pg_dump -U unihr -d unihr | gzip > unihr_pre_leave_cutover_$(date +%Y%m%d_%H%M%S).sql.gz
gzip -t unihr_pre_leave_cutover_*.sql.gz
zgrep -m 1 "CREATE TABLE public.\"LeaveBalance\"" unihr_pre_leave_cutover_*.sql.gz
```
Confirm the backup file is non-empty, passes `gzip -t`, and contains the `LeaveBalance` schema/data before proceeding.

### Step 4 — Deploy New Code (`LEAVE_ACCRUAL_LEDGER_START` Unset), Snapshot, and Reconcile
1. Deploy the new application code with `LEAVE_ACCRUAL_LEDGER_START` still unset (live monthly accrual remains disabled).
2. Run a guarded one-off snapshot invocation via `snapshotOpeningLeaveBalances({ companyId, year, actorUserId })` for each active company and target leave year (confirming target `current_database()`, `current_user`, and explicit owner/operator approval):
   - Records one `OPENING_LEGACY` (`month = 0`) ledger entry per existing non-zero / previously accrued `LeaveBalance` row using its **actual persisted `LeaveBalance.credited` value**.
   - Does **not** modify `LeaveBalance.credited` and does **not** fabricate synthetic or seed balances.
   - Fails closed if any `ACCRUAL` entries already exist without an `OPENING_LEGACY` snapshot.
3. Run `reconcileLeaveBalanceLedger({ companyId, year })` for each company and verify:
   - `mismatches.length === 0` (every `LeaveBalance.credited` equals `SUM(LeaveAccrualLedger.deltaDays)`).
   - If any mismatch is reported, **stop and investigate** before enabling live accrual. Leave `LEAVE_ACCRUAL_LEDGER_START` unset.

### Step 5 — Set HR-Approved First Full Month & Restart
Only after Step 4 reconciliation passes with zero mismatches for all companies and HR confirms the cutover start month:
1. Set `LEAVE_ACCRUAL_LEDGER_START="<HR_APPROVED_YYYY_MM>"` in the production `.env` (the HR-approved first full month after the final legacy accrual snapshot; leave unset until HR approval).
2. Restart the application container so the new environment configuration takes effect.
3. Confirm periods prior to `<HR_APPROVED_YYYY_MM>` are rejected by `POST /api/leave/accrual`.
