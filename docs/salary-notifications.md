# Salary revision notifications

The job is off until configured. Do not set secrets in the repository. No changes to ENABLE_PAYROLL are required.

## Release checklist

1. Confirm the database identity and migration history separately in each environment. Stop on drift or a failed migration. Take a protected pg_dump archive and verify a restore into an empty isolated database before the maintenance window.
2. Pause writes. Review pending migrations in timestamp order (OT default, policy versions, cutoff and regularisation defaults, salary proposals and templates, incomplete draft nullability, template archival, delivery ledger). Verify existing company settings separately because changing defaults does not update existing rows.
3. After owner approval run prisma migrate deploy against the selected target. Verify migrate status, ledger PK and FK, unchanged historical counts and SalaryZone access before resuming writes. Keep jobs disabled. If verification fails, stop writes and investigate. Roll forward where possible. Restore the tested backup and matching app version under owner approval if necessary. Never reset the database.
4. Set SALARY_JOB_SECRET to a unique high-entropy secret (at least 32 random bytes, hex encoded). Set SALARY_NOTIFICATIONS_FROM once to the first approved company-local calendar day YYYY-MM-DD. To avoid same-day historical sends choose a future date across all timezones. Never move the cutoff backwards on restart.
5. After approval configure a trusted external scheduler every 15 minutes over HTTPS on a private network. POST /api/internal/jobs/salary-effective-notifications with Authorization Bearer credentials from the secret store. No body or query parameters. Disable redirect following and redact authorization headers. Example header format `Authorization: Bearer <secret>`.
6. Monitor delivered, batches and morePossible. A true flag means run again to drain the backlog. Retry 5xx with backoff and investigate repeated errors, including invalid company timezone settings. 503 means disabled or invalid configuration. 401 means authentication failed. Disable the schedule and remove the secret to stop delivery.

## Semantics

First salary setup is excluded. A late approval is eligible on the next run only when its effective date is on or after the cutoff and it is still the current revision. Expired or superseded revisions are never replayed. Revisions approved before rollout but effective on or after the cutoff are included. UTC date-only salary values are compared with company-local dates.

One SQL statement per batch atomically claims up to 100 structures and inserts their inbox items. A maximum of ten batches runs per request. A structure belongs to one employee. The delivery primary key is the structure ID and survives inbox deletion. Do not purge receipts separately. Only hard deletion of the underlying structure cascades to its receipt. No notification content contains financial values.

## Index optimization rollout (`20261220150000_optimize_payroll_salary_indexes`)

The migration drops three ordinary non-unique indexes (`CompanyPayRuleVersion_companyId_effectiveFrom_idx`, `SalaryProposalComponent_proposalId_idx`, `SalaryTemplate_companyId_idx`) and creates one foreign-key index (`SalaryStructureProposal_submittedById_idx`). All primary keys, unique constraints, and `SalaryNotificationDelivery_pkey` remain intact.

For large live tables where blocking DDL is unacceptable, run the equivalent `DROP INDEX CONCURRENTLY` and `CREATE INDEX CONCURRENTLY` statements outside a transaction block only with separate owner approval. Do **not** run `prisma migrate resolve --applied 20261220150000_optimize_payroll_salary_indexes` until after the equivalent SQL succeeds **and** you verify every expected index definition, `pg_index.indisvalid = true`, `pg_index.indisready = true`, intact unique constraints, and clean `prisma migrate diff` schema consistency.
