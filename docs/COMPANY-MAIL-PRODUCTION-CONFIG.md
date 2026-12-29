# Company Mail (Zoho Mail) Production Configuration & Deployment Checklist

**Status:** SA-05 implementation is complete and verified with mocked Zoho responses on the isolated test database (`unihr_test:5433`). Live Zoho OAuth, live mail delivery, live background polling, migrations against dev/demo/production databases, and deployments are **NOT enabled or approved** by this document. Keep `ENABLE_COMPANY_MAIL="false"` and leave placeholder credentials empty in every checked-in environment file.

---

## 1. Scope and Security Model

- **Identity:** `User` is the mailbox actor identity. Independent `SUPER_ADMIN` owners (`Employee` absent, `employeeId = null`) connect, sync, send from, and disconnect their own official company Zoho Mailbox using `(userId, companyId)` ownership. Existing employee-linked mailboxes remain keyed by `employeeId` and continue working unchanged.
- **Ordinary staff (`COMPANY_ADMIN`, `HR`, `EMPLOYEE`):** require an `ACTIVE` `Employee` row and an active `EmployeeCompanyAssignment` for the selected company. They can only access/manage/sync/send through their own connected mailbox.
- **Global `SUPER_ADMIN` monitoring:** active `SUPER_ADMIN` accounts retain read/monitoring visibility across connected official company mailboxes within active company scope in `/company-mail` and `/api/company-mail/messages`: Inbox, Sent, search, live message body, and live attachments. Monitoring is read-only with respect to mailbox management: `SUPER_ADMIN` cannot sync/disconnect/send through another owner's mailbox. Opening an employee message as `SUPER_ADMIN` never clears that employee's unread badge.
- **Strict mailbox ownership:** disconnect, manual sync, and send verify the mailbox belongs to the acting user (employee-linked mailbox for staff; `(userId, companyId)` with `employeeId = null` for independent owners). Cross-user/cross-owner attempts return `403` with no database write or audit entry.
- **Disclosure:** `COMPANY_MAIL_DISCLOSURE_TEXT` in `src/lib/company-mail/authz.ts` is preserved and must be acknowledged before OAuth initiation.
- **Metadata-only persistence & audit:** mailbox sync persists only message metadata from `connectedAt` forward for Inbox/Sent. Message bodies and attachment bytes are fetched live from Zoho and never persisted. Audit logs contain sanitized operational metadata only — never message bodies, attachment bytes/names, tokens, client secrets, or passwords.
- **Token security:** access and refresh tokens are encrypted at rest using AES-256-GCM (`src/lib/company-mail/crypto.ts`) with `COMPANY_MAIL_ENCRYPTION_KEY`. Tokens are never returned by APIs or written to logs/audit metadata.

---

## 2. Required Zoho Configuration (Owner/Admin Approval Gate)

Do not enable live integration until the client/owner approves the production Zoho Mail OAuth application, approved company domains, and callback URL.

### 2.1 Approved Zoho Data Center / Region

Set `ZOHO_REGION` to the approved Zoho Mail data center matching the company's Zoho Mail tenant:

| Value | Zoho Accounts base | Zoho Mail API base |
| --- | --- | --- |
| `in` | `https://accounts.zoho.in` | `https://mail.zoho.in/api` |
| `com` | `https://accounts.zoho.com` | `https://mail.zoho.com/api` |
| `eu` | `https://accounts.zoho.eu` | `https://mail.zoho.eu/api` |
| `com.au` | `https://accounts.zoho.com.au` | `https://mail.zoho.com.au/api` |
| `jp` | `https://accounts.zoho.jp` | `https://mail.zoho.jp/api` |
| `ca` | `https://accounts.zohocloud.ca` | `https://mail.zohocloud.ca/api` |

### 2.2 Zoho OAuth Client

Create/approve a Zoho API Console OAuth client (server-based/web application) for Company Mail:

- **Client ID / Secret:** set `ZOHO_CLIENT_ID` and `ZOHO_CLIENT_SECRET` in the deployment secret manager only. Never commit real values or share the client secret in tickets/chats.
- **Authorized Redirect URI (callback URL):** must exactly match `https://<approved-hrms-host>/api/company-mail/callback`. Set `ZOHO_REDIRECT_URI` to the same absolute HTTPS URL (no trailing slash mismatch). `NEXTAUTH_URL` should also be the approved HTTPS origin; if `ZOHO_REDIRECT_URI` is omitted the app derives `${NEXTAUTH_URL}/api/company-mail/callback`.
- **Authorized domains / origins:** register only the approved production HRMS domain in the Zoho API Console client and in the company's Zoho Mail allowed domains/SPF/DKIM/DMARC controls. Connecting personal `@gmail.com`/personal Zoho mailboxes is prohibited by policy; only official mailboxes on approved company domains (LQS, LKE, YBW) are approved for connection.
- **OAuth scopes:** the app requests only the narrowest scopes defined in `src/lib/company-mail/zoho.ts`:
  - `ZohoMail.accounts.READ`
  - `ZohoMail.folders.READ`
  - `ZohoMail.messages.READ`
  - `ZohoMail.messages.CREATE`
  Do not add `*.ALL` scopes. Sync reads Inbox/Sent folders only; Drafts/Trash are never queried.
- **OAuth flow settings:** authorization-code flow with `access_type=offline` to obtain a refresh token. Callback completes connection, stores tokens encrypted, and records `connectedAt`; sync is strict forward-only from `connectedAt` (no historic backfill).
- **Zoho API rate limits:** keep the default five-minute background cadence and sequential per-pass sync. Each pass is bounded by `COMPANY_MAIL_BACKGROUND_SYNC_BATCH_SIZE` and each mailbox sync acquires a per-mailbox database lease so manual/background or multi-instance jobs cannot run concurrently for the same mailbox.

### 2.3 Token Encryption Key

Generate a 32-byte key and store it only in the deployment secret manager:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set `COMPANY_MAIL_ENCRYPTION_KEY` to the 64-hex-character value (a base64-encoded 32-byte key is also accepted). **Operational rules:**

- Losing or changing this key without re-encrypting tokens makes every stored refresh/access token undecryptable; affected users must reconnect (or run an approved re-encryption migration).
- Never log, commit, or expose the key in client bundles. Rotate only with an owner-approved re-encryption plan.
- Back up the key in the approved secret store alongside database backups.

---

## 3. Application Environment Reference

| Variable | Production requirement |
| --- | --- |
| `ENABLE_COMPANY_MAIL` | Must remain `"false"` until owner approval; set `"true"` only after Section 2 and Section 5 are complete. |
| `ZOHO_REGION` | Approved Zoho region (`in` default). |
| `ZOHO_CLIENT_ID` / `ZOHO_CLIENT_SECRET` | Approved Zoho OAuth client credentials from secret manager. |
| `ZOHO_REDIRECT_URI` | Exact approved HTTPS callback URL `https://<host>/api/company-mail/callback`. |
| `COMPANY_MAIL_ENCRYPTION_KEY` | 32-byte key (64 hex chars or base64), secret-managed. |
| `COMPANY_MAIL_BACKGROUND_SYNC` | `"true"` (default when module enabled) or `"false"` to disable background refresh; manual **Sync Now** still works. Disable on serverless/multi-instance deployments where only one scheduler should run or use an external single-runner job. |
| `COMPANY_MAIL_SYNC_INTERVAL_MS` | Background refresh interval in ms; default/minimum `300000` (5 minutes), maximum 24 hours. Values below 5 minutes are floored to 5 minutes to respect Zoho limits. |
| `COMPANY_MAIL_BACKGROUND_SYNC_BATCH_SIZE` | Max mailboxes attempted per background pass; default `10`, hard cap `50`. Passes run sequentially. |
| `COMPANY_MAIL_ALLOWED_DOMAINS` | Required JSON map of company code → approved exact domain list (e.g. `{"LQS":["<approved-lqs-domain>"],"LKE":["<approved-lke-domain>"],"YBW":["<approved-ybw-domain>"]}`). Keep empty in Git; fails closed (`403`) if missing or malformed. |
| `COMPANY_MAIL_ALLOWED_DOMAINS_<CODE>` | Optional per-company comma-separated override (e.g. `COMPANY_MAIL_ALLOWED_DOMAINS_LQS`). Takes precedence over the JSON map for that company. Exact normalized domain match only (no wildcards, subdomains, or personal domains). |
| `NEXTAUTH_URL` | Approved HTTPS origin; also used for OAuth callback fallback and post-callback redirect to `/company-mail?connected=1`. |
| `EMAIL_ENABLED` | Keep `false` unless separately approved; Company Mail uses Zoho OAuth, not SMTP. |

Live integrations remain disabled by default: `ENABLE_COMPANY_MAIL` is false in `.env.example` and no live Zoho credentials or encryption key are committed.

### Background Refresh Lifecycle

- `src/instrumentation.ts` starts `startCompanyMailBackgroundSync()` once per Node.js server process (`NEXT_RUNTIME === 'nodejs'`, not during tests/build). It is inert unless `ENABLE_COMPANY_MAIL=true` and background sync is enabled.
- Production startup validation (`src/lib/security/startup-env.ts`, added in `OPT-03B.2D`) validates `ZOHO_REGION`, `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_REDIRECT_URI` (when set), `COMPANY_MAIL_ENCRYPTION_KEY` (64 hex or canonical 44-char base64, distinct from `NEXTAUTH_SECRET`/`MFA_ENCRYPTION_KEY`), and `COMPANY_MAIL_ALLOWED_DOMAINS` (or `COMPANY_MAIL_ALLOWED_DOMAINS_<CODE>`) strictly when `ENABLE_COMPANY_MAIL=true` in non-`local-demo` production, without exposing secret values.
- Direct service calls (`ensureValidZohoAccessToken()`, `syncCompanyMailAccount()`, and `runDueCompanyMailSyncs()`) fail closed when `ENABLE_COMPANY_MAIL` is missing, `false`, or invalid, and `POST /api/company-mail/connect` validates OAuth configuration before persisting `CompanyMailOAuthState`.
- `runDueCompanyMailSyncs()` selects `CONNECTED` mailboxes whose `lastSyncedAt` is older than the interval (or null) and whose lease is free/stale, then calls `syncCompanyMailAccount(..., { trigger: 'background' })` sequentially.
- `syncCompanyMailAccount` claims a per-mailbox lease via atomic `UPDATE ... WHERE syncLockToken IS NULL OR syncLockedAt < stale`; a concurrent manual/background sync returns `409 Mailbox sync is already in progress`. Stale leases older than 10 minutes can be reclaimed. Leases are released in `finally`.
- Messages upsert on `(mailAccountId, zohoMessageId)`, preventing duplicates across repeated/manual/background sync. Local read state is not overwritten by later syncs.
- **Unread badges:** Inbox messages default unread when Zoho omits read state; Sent messages are marked read. Opening a message as the mailbox owner clears its unread state; opening as global `SUPER_ADMIN` monitoring does not. `GET /api/company-mail/status` returns per-account `unreadCount`, top-level `totalUnread`, and background sync settings.
- **Token refresh:** tokens are refreshed when within 60 seconds of expiry. `invalid_grant` / `invalid_token` / HTTP 401 marks the account `REAUTH_REQUIRED`, clears stored tokens, and surfaces reconnect requirement. Provider failures are sanitized into `lastSyncError` and never include tokens/body.
- **Disconnect:** revokes the Zoho token best-effort, sets `DISCONNECTED`, clears encrypted tokens/expiry/lease, and records `COMPANY_MAIL_DISCONNECTED`; retained metadata remains visible to authorized `SUPER_ADMIN` monitoring. Users must reconnect to regain live body/attachment and own-mailbox access.

---

## 4. Prisma Migration & Rollback Notes

The SA-05 migration is `prisma/migrations/20261224120000_sa05_company_mail_owner_support/migration.sql`:

- Makes `employeeId` nullable on `CompanyMailOAuthState`, `CompanyMailAccount`, and `CompanyMailMessage` (existing rows and FK cascades preserved).
- Adds nullable `syncLockToken` / `syncLockedAt` on `CompanyMailAccount`.
- Adds `isRead BOOLEAN NOT NULL DEFAULT true` on `CompanyMailMessage` (legacy rows default read; additive safe default).
- Adds unique index `CompanyMailAccount_userId_companyId_key` on `("userId","companyId")` and supporting indexes on `("status","lastSyncedAt")` and `("mailAccountId","isRead")`.

**Pre-migration checks on the target database:**

```sql
-- Must return zero rows before applying the new (userId, companyId) unique index.
SELECT "userId", "companyId", COUNT(*) AS n
FROM "CompanyMailAccount"
GROUP BY "userId", "companyId"
HAVING COUNT(*) > 1;

-- Existing employee uniqueness must also be clean.
SELECT "employeeId", "companyId", COUNT(*) AS n
FROM "CompanyMailAccount"
WHERE "employeeId" IS NOT NULL
GROUP BY "employeeId", "companyId"
HAVING COUNT(*) > 1;
```

- Apply only through the approved deployment migration process (`prisma migrate deploy` against the approved target) after verifying the target is isolated/backed up. Never use `prisma db push` or `prisma migrate reset` on shared/demo/production databases.
- The migration is additive while no independent-owner (`employeeId IS NULL`) rows exist. After independent owners connect mailboxes, rolling back cannot simply restore `NOT NULL`: first export/disconnect/clean those rows under an owner-approved plan, then drop the new indexes/columns and restore `NOT NULL` constraints. Test rollback only on a disposable copy.

---

## 5. Production Deployment Checklist (All Gates Must Be Explicitly Approved)

- [ ] Owner approval recorded for live Zoho OAuth integration, approved company domains/mailboxes, callback URL, and data center region.
- [ ] Zoho API Console client created with exact production callback URL and only the four narrow scopes; client secret stored in secret manager.
- [ ] `COMPANY_MAIL_ENCRYPTION_KEY` generated (32 bytes), stored in secret manager, backed up; no key in Git or client bundles.
- [ ] Database backup completed; pre-migration duplicate queries above return zero rows; migration reviewed and applied via approved release process to an isolated staging/test copy first.
- [ ] Confirm `ENABLE_COMPANY_MAIL` remains `"false"` until all checks pass, then enable only on the approved instance with `ZOHO_*` credentials and key configured.
- [ ] Confirm background scheduler mode: single Node process or designate one scheduler instance (`COMPANY_MAIL_BACKGROUND_SYNC=true` there; `false` on other instances) or use external scheduler; verify interval >= 300000 ms and batch size <= 50.
- [ ] Confirm outbound HTTPS access to the approved Zoho accounts/mail API endpoints and callback reachability from Zoho (HTTPS, valid certificate, no auth proxy blocking `/api/company-mail/callback`).
- [ ] Smoke test with approved internal test mailboxes (no external/personal recipients): independent `SUPER_ADMIN` connect/disclosure, staff mailbox connect/ownership isolation, owner global monitoring Inbox/Sent/search/detail/attachment, manual sync, background refresh cadence, duplicate safety, unread badge clear by owner only, token refresh, `REAUTH_REQUIRED` on revoked token + reconnect, disconnect/revoke, and sanitized audit records.
- [ ] Monitor `lastSyncStatus`/`lastSyncError`, sync lease releases, `REAUTH_REQUIRED` counts, and `AuditLog` actions `COMPANY_MAIL_*` after rollout; confirm no bodies/tokens/attachment content appear in logs or audit metadata.
- [ ] Document rollback/disable procedure: set `ENABLE_COMPANY_MAIL=false` (blocks routes/page/background), optionally disconnect mailboxes/revoke tokens, and restore prior deployment; do not drop schema columns without owner approval.

---

## 6. Automated Verification (Mocked Provider Only)

Automated tests never call live Zoho or send live email:

- `tests/integration/opt03b2d-company-mail-gate.test.ts` — `ENABLE_COMPANY_MAIL` fail-closed matrix (API, UI, nav, guard, token refresh, sync, scheduler), production startup validation without secret leakage, orphan OAuth state prevention, and mocked enabled-mode monitoring/isolation/unread checks.
- `tests/integration/company-mail.test.ts` — existing employee-linked OAuth/sync/RBAC/send/attachment/audit coverage.
- `tests/integration/sa05-company-mail-owner.test.ts` — independent `SUPER_ADMIN` connect/sync/send/attachments/unread, staff isolation, global owner monitoring, token refresh/revocation, lease/background refresh, disconnect, and sanitized audits with mocked Zoho responses on isolated `unihr_test:5433`.
- `tests/lib/company-mail-sync-schedule.test.ts` — five-minute interval floor, batch limits, and background-sync gating.
- `e2e/sa05-company-mail.spec.ts` — targeted Playwright UI verification at 1440px and 390px with mocked `/api/company-mail/*` responses and zero horizontal overflow.

**Remaining production activation requirements (NOT enabled in `OPT-03B.2D`):** Owner approval, Zoho API Console OAuth app & callback registration, secret-managed `ZOHO_CLIENT_ID`/`ZOHO_CLIENT_SECRET`/`COMPANY_MAIL_ENCRYPTION_KEY`, approved exact domain map in `COMPANY_MAIL_ALLOWED_DOMAINS`, single-scheduler deployment choice (`COMPANY_MAIL_BACKGROUND_SYNC`), outbound Zoho HTTPS reachability, migration `20261224120000_sa05_company_mail_owner_support` applied on target DB after duplicate SQL checks, and live internal test-mailbox smoke verification. Note: `DEP-REVIEW-02` applies to startup failure behavior (Next 16.4.5 returns HTTP `500` and logs `Invalid production startup configuration` while keeping listener alive).
