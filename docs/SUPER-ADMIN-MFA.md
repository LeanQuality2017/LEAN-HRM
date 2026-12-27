# Super Admin TOTP MFA (DEP-01C)

**Created:** 2026-12-26
**Core module:** `src/lib/security/mfa.ts` (RFC 6238 / RFC 4226 / RFC 4648 using built-in `node:crypto`)
**DB service:** `src/lib/security/mfa-service.ts`
**API routes:** `/api/auth/mfa`, `/api/auth/mfa/setup`, `/api/auth/mfa/verify`, `/api/auth/mfa/recovery-codes`, `/api/auth/mfa/disable`
**UI:** `src/components/security/mfa-settings-card.tsx` (rendered on `/profile` for `SUPER_ADMIN` only) and `src/app/login/page.tsx`

---

## 1. Security Architecture & Controls

- **Standard compatibility:** RFC 6238 TOTP (`SHA1`, 6 digits, 30-second period) compatible with Google Authenticator, Microsoft Authenticator, Authy, 1Password, and Bitwarden.
- **Local QR code generation:** Uses approved `qrcode` (`^1.5.4`, MIT) + `@types/qrcode` (`^1.5.6`, MIT) to generate an inline PNG data URL (`data:image/png;base64,...`, compatible with CSP `img-src 'self' data:`) entirely in-process. Zero external QR services; secrets never leave the server/browser. Manual setup key and `otpauth://` mobile link are preserved alongside the QR code.
- **Pending enrollment expiry & replacement:** `pendingExpiresAt` enforces a 15-minute TTL on pending secrets. Re-initiating setup replaces and invalidates the prior pending secret immediately; expired pending secrets are rejected and cleared atomically.
- **Secret encryption at rest:** AES-256-GCM (`v1:<iv>:<tag>:<ciphertext>`) using `MFA_ENCRYPTION_KEY` (32 bytes: 64 hex chars or base64), matching `src/lib/company-mail/crypto.ts`. Stored in dedicated table `UserMfaFactor` (never exposed in `User` queries).
- **Single-use recovery codes:** 10 randomly generated `XXXX-XXXX-XXXX` codes (ambiguous `0/O/1/I` excluded). Stored only as domain-separated HMAC-SHA256 hashes bound to `userId`. Redeemed **atomically** via `updateMany({ where: { userId, codeHash, usedAt: null }, data: { usedAt: now } })` inside a transaction — concurrent redemption allows exactly one winner.
- **Replay prevention & clock tolerance:** Bounded `±1` step (`±30s`) tolerance with `crypto.timingSafeEqual`. Accepted step is persisted atomically (`lastUsedStep < step`) so reusing the same OTP concurrently or sequentially fails closed.
- **Rate limiting & lockout:** 5 consecutive failed MFA attempts lock the factor for 15 minutes (`lockedUntil`), layered alongside durable DB login rate limiting (`LoginRateLimit`).
- **Session invalidation & post-enrollment UX:** Activating, rotating, or disabling MFA increments `User.tokenVersion`, immediately invalidating existing sessions on next DB revalidation. After `POST /api/auth/mfa/verify` returns `sessionInvalidated: true`, `mfa-settings-card.tsx` updates local status without firing an unauthenticated `GET /api/auth/mfa`, displays all 10 single-use recovery codes cleanly with zero false `Unauthorized` banner, hides invalidated session actions, and presents explicit **"Sign in again"** guidance so the owner saves recovery codes before reauthenticating.
- **Sanitized audit logs:** Records `MFA_SETUP_INITIATED`, `MFA_ENABLED`, `MFA_ROTATED`, `MFA_DISABLED`, `MFA_CHALLENGE_SUCCESS`, `MFA_CHALLENGE_FAILURE`, `MFA_RECOVERY_CODES_REGENERATED`, and `MFA_RECOVERY_CODE_USED`. **Never** logs OTPs, secrets, `otpauth://` URIs, or recovery codes.

---

## 2. Enrollment, Remote Access & Anti-Bypass Rules

1. **First-owner bootstrap & initial enrollment:**
   - Run the existing CLI bootstrap (`src/lib/bootstrap-superadmin.ts`) to create the initial `SUPER_ADMIN` with `mustChangePassword: true`.
   - First sign-in from the **authorized office network** completes mandatory password change (`/change-password`).
   - Go to **My Profile → Two-Factor Authentication → Set up authenticator**, reconfirm password, add the manual key (or `otpauth://` mobile link), and verify the 6-digit code.
   - Store the 10 single-use recovery codes offline in a password manager or locked safe.
2. **Preventing compromised-password remote enrollment:**
   - Remote `SUPER_ADMIN` sign-in **without enrolled MFA** fails closed (`NETWORK_ACCESS_DENIED` audit, generic login error).
   - `POST /api/auth/mfa/setup` blocks **initial** enrollment from outside the authorized office network when enforcement is active.
3. **Multiple independent Super Admins:**
   - Each `SUPER_ADMIN` account has its own independent `UserMfaFactor` and `UserMfaRecoveryCode` rows.
   - Existing `FOR UPDATE` last-active owner protection remains enforced across account deactivation routes.

---

## 3. Lost-Device Recovery Procedure (No Permanent Backdoors)

1. **Primary (self-service):** Sign in using your password and one unused single-use recovery code. Immediately open **My Profile → Replace authenticator** to enroll a new device and generate 10 fresh recovery codes (invalidating all old codes and rotating sessions).
2. **Secondary (second active Super Admin):** Have a second verified active `SUPER_ADMIN` temporarily create or confirm access per owner governance.
3. **Break-glass (single owner lost both device AND all recovery codes):**
   - No HTTP endpoint bypass exists.
   - Owner must use direct authenticated server/database console access (inside maintenance window) to inspect the account, delete only that owner's `UserMfaFactor` / `UserMfaRecoveryCode` rows, increment `tokenVersion`, and immediately re-enroll from the **authorized office network** with fresh recovery codes. Record the incident in the security log.

---

## 4. Schema Migration

Additive migration: `prisma/migrations/20261226180000_dep01c_super_admin_mfa/migration.sql`
- Adds `UserMfaFactor` (including `pendingExpiresAt`) and `UserMfaRecoveryCode` tables only.
- Zero changes to existing `User` columns or historical records.
- **Applied only to isolated `unihr_test:5433`** (`56` migrations up to date). Dev, demo, and production databases remain untouched.

---

## 5. Installed Dependencies (Owner-Approved in DEP-01C.1)

| Package | Version | License | Purpose |
| --- | --- | --- | --- |
| `qrcode` | `^1.5.4` | MIT | Local in-process PNG data-URL QR code generation (no external QR API calls) |
| `@types/qrcode` | `^1.5.6` (devDependency) | MIT | TypeScript definitions for `qrcode` |
