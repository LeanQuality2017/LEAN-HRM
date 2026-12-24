# Company Mail — Zoho Integration, SA-05 & SA-05.1

**Last verified revision:** `feat/super-admin-owner @ 2d29476` + SA-05/SA-05.1 (2026-12-24).

## Purpose
Integrates official company Zoho Mailboxes (Inbox/Sent metadata sync, live message body/attachment view, sending, disconnect, unread tracking, and global `SUPER_ADMIN` monitoring) while supporting both employee-linked staff and independent `SUPER_ADMIN` owners (`employeeId = null`).

## Key Entry Points
- **Domain (`src/lib/company-mail/`):** `authz.ts` (`resolveCompanyMailActor`, `assertCompanyMailCompanyAuthorized`, `isMailboxOwnedByActor`, `isMailboxOwnedByAuth`, `canAccessMailMessage`, `COMPANY_MAIL_DISCLOSURE_TEXT`), `domain-policy.ts` (`normalizeAllowedDomain`, `extractNormalizedMailboxDomain`, `getAllowedMailDomainsForCompany`, `assertMailboxEmailDomainAllowed`), `crypto.ts` (AES-256-GCM token encryption), `zoho.ts` (narrow OAuth scopes), `sync.ts` (atomic lease + forward-only sync), `sync-schedule.ts`, `background-sync.ts`.
- **Bootstrap:** `src/instrumentation.ts` (starts background sync once per Node.js process, never in tests/build).
- **Schema migration (isolated `unihr_test:5433` only so far):** `prisma/migrations/20261224120000_sa05_company_mail_owner_support/migration.sql` — nullable `employeeId` on `CompanyMailOAuthState`/`CompanyMailAccount`/`CompanyMailMessage`, unique `(userId, companyId)`, `syncLockToken`/`syncLockedAt`, `isRead` (default `true` for legacy rows), and supporting indexes.
- **Page & UI:** `/company-mail` (`src/app/(app)/company-mail/company-mail-client.tsx`).
- **APIs (`src/app/api/company-mail/`):** `connect`, `callback`, `disconnect`, `status`, `sync`, `send`, `messages`, `messages/[id]`, `messages/[id]/attachments/[attachmentId]`.

## Dependencies
- Gated behind `ENABLE_COMPANY_MAIL="true"` (OFF by default; zero live credentials committed).
- Requires `ZOHO_REGION` (`in` default), `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_REDIRECT_URI`, and 32-byte `COMPANY_MAIL_ENCRYPTION_KEY`.
- Background flags: `COMPANY_MAIL_BACKGROUND_SYNC`, `COMPANY_MAIL_SYNC_INTERVAL_MS` (default/floor `300000` ms, max 24h), `COMPANY_MAIL_BACKGROUND_SYNC_BATCH_SIZE` (default `10`, cap `50`).

## Business Rules & Permissions
- **Official domain enforcement (SA-05.1 & SA-07):** `callback/route.ts` calls `assertMailboxEmailDomainAllowed(profile.mailboxEmail, company.code)` before any upsert. `src/lib/company-mail/sync.ts` (`revalidateMailboxDomainPolicy`) revalidates the policy on **send**, **manual sync**, **background sync**, and **token refresh** (before returning cached tokens, refreshing expired tokens, acquiring a sync lock, or calling Zoho). Revoked/invalid/inactive-company domains fail closed (`403`, `domainPolicyBlocked: true`, `lastSyncError = 'domain_policy_rejected'`) without deleting historical messages or interrupting authorized Owner read-only monitoring. `background-sync.ts` suppresses repeat console noise on `domainPolicyBlocked`. Uses `COMPANY_MAIL_ALLOWED_DOMAINS` JSON map or `COMPANY_MAIL_ALLOWED_DOMAINS_<CODE>` override; exact normalized domain match only (no wildcards, subdomains, or personal domains). Fails closed when unconfigured. Never hardcodes real domains.
- **Ownership:** Independent `SUPER_ADMIN` owners use `(userId, companyId)` ownership across all active companies. Staff (`COMPANY_ADMIN`, `HR`, `EMPLOYEE`) require an `ACTIVE` `Employee` and active `EmployeeCompanyAssignment`. Cross-owner connect/sync/send/disconnect returns `403` with zero DB write/audit.
- **Monitoring:** `SUPER_ADMIN` retains read-only monitoring (Inbox, Sent, search, live body, live attachments) across connected company mailboxes. Opening another user's message **never** clears that owner's unread badge.
- **Privacy & narrow scopes:** Only `accounts.READ`, `folders.READ`, `messages.READ`, `messages.CREATE`. Forward-only sync from `connectedAt` (no historic backfill; Drafts/Trash untouched). Message bodies and attachment bytes are never persisted or logged.
- **Lease & token lifecycle:** Atomic per-mailbox lease prevents concurrent sync (`409` if busy; stale >10 min reclaimable). Upsert on `(mailAccountId, zohoMessageId)` preserves local `isRead`. `invalid_grant`/`invalid_token`/`401` marks `REAUTH_REQUIRED` and clears stored tokens.

## Important Tests
- `tests/lib/company-mail-domain-policy.test.ts` (5 tests)
- `tests/integration/sa05-company-mail-owner.test.ts` (7 tests, mocked Zoho incl. SA-05.1 domain rejection and SA-07 domain revalidation on send/manual sync/background sync/token refresh)
- `tests/integration/company-mail.test.ts` (16 tests)
- `tests/lib/company-mail-sync-schedule.test.ts` (4 tests)
- `e2e/sa05-company-mail.spec.ts` (2 specs × `1440px`/`390px`)

## Pending Decisions & Docs
- See `docs/COMPANY-MAIL-PRODUCTION-CONFIG.md` for full Zoho API Console checklist, pre-migration duplicate SQL checks, encryption-key backup rules, and rollback notes.
- **NOT yet run against live Zoho, dev, demo, or production DB.** Migration awaits separate owner release approval.
