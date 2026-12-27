/**
 * Super Admin MFA database orchestration service (DEP-01C).
 *
 * Enforces:
 * - Atomic TOTP replay prevention via conditional `lastUsedStep < step` update
 * - Atomic single-use recovery code redemption via `updateMany({ where: { usedAt: null } })`
 * - Per-factor failed-attempt lockout (5 attempts / 15 minutes)
 * - Session rotation (`tokenVersion` increment) after MFA activation, rotation, or disable
 * - Sanitized audit logs (never records OTPs, secrets, otpauth URIs, or recovery codes)
 */

import QRCode from 'qrcode'
import { db } from '@/lib/db'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import {
  MFA_ISSUER,
  MFA_LOCKOUT_MS,
  MFA_MAX_FAILED_ATTEMPTS,
  buildOtpauthUri,
  decryptMfaSecret,
  encryptMfaSecret,
  formatManualKey,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotpCode,
} from '@/lib/security/mfa'

export const PENDING_ENROLLMENT_TTL_MS = 15 * 60 * 1000

export interface MfaStatusSummary {
  enabled: boolean
  enabledAt: string | null
  hasPendingSetup: boolean
  recoveryCodesRemaining: number
  isLocked: boolean
}

export async function getMfaStatus(userId: string): Promise<MfaStatusSummary> {
  const [factor, recoveryCodesRemaining] = await Promise.all([
    db.userMfaFactor.findUnique({
      where: { userId },
      select: {
        isEnabled: true,
        enabledAt: true,
        pendingSecretEnc: true,
        pendingExpiresAt: true,
        lockedUntil: true,
      },
    }),
    db.userMfaRecoveryCode.count({
      where: { userId, usedAt: null },
    }),
  ])

  const now = Date.now()
  const hasActivePending = Boolean(
    factor?.pendingSecretEnc &&
      (!factor.pendingExpiresAt || factor.pendingExpiresAt.getTime() > now)
  )
  return {
    enabled: Boolean(factor?.isEnabled),
    enabledAt: factor?.enabledAt ? factor.enabledAt.toISOString() : null,
    hasPendingSetup: hasActivePending,
    recoveryCodesRemaining: factor?.isEnabled ? recoveryCodesRemaining : 0,
    isLocked: Boolean(factor?.lockedUntil && factor.lockedUntil.getTime() > now),
  }
}

export async function isSuperAdminMfaEnabled(userId: string): Promise<boolean> {
  const factor = await db.userMfaFactor.findUnique({
    where: { userId },
    select: { isEnabled: true },
  })
  return Boolean(factor?.isEnabled)
}

export async function beginMfaEnrollment(
  userId: string,
  userEmail: string,
  ip?: string | null
): Promise<{
  manualKey: string
  otpauthUri: string
  qrDataUrl: string
  issuer: string
  accountName: string
  expiresAt: string
}> {
  const secret = generateTotpSecret(20)
  const pendingSecretEnc = encryptMfaSecret(secret)
  const pendingExpiresAt = new Date(Date.now() + PENDING_ENROLLMENT_TTL_MS)
  const otpauthUri = buildOtpauthUri(secret, userEmail, MFA_ISSUER)
  // Generate QR locally in-process as PNG data URL (compatible with CSP img-src 'self' data:).
  // Never sends secrets or otpauth URIs to any external QR service.
  const qrDataUrl = await QRCode.toDataURL(otpauthUri, {
    type: 'image/png',
    width: 220,
    margin: 2,
    errorCorrectionLevel: 'M',
  })

  await db.$transaction(async (tx) => {
    const existing = await tx.userMfaFactor.findUnique({
      where: { userId },
      select: { id: true, isEnabled: true },
    })

    if (existing) {
      await tx.userMfaFactor.update({
        where: { userId },
        data: { pendingSecretEnc, pendingExpiresAt },
      })
    } else {
      await tx.userMfaFactor.create({
        data: {
          userId,
          secretEnc: pendingSecretEnc,
          pendingSecretEnc,
          pendingExpiresAt,
          isEnabled: false,
        },
      })
    }

    await logAudit(tx, userId, AUDIT_ACTIONS.MFA_SETUP_INITIATED, 'UserMfaFactor', userId, {
      mode: existing?.isEnabled ? 'ROTATION' : 'INITIAL_ENROLLMENT',
      ip: ip ?? null,
    })
  })

  return {
    manualKey: formatManualKey(secret),
    otpauthUri,
    qrDataUrl,
    issuer: MFA_ISSUER,
    accountName: userEmail.toLowerCase().trim(),
    expiresAt: pendingExpiresAt.toISOString(),
  }
}

export type VerifyEnrollmentResult =
  | { ok: true; rotated: boolean; recoveryCodes: string[] }
  | { ok: false; error: string; status: number }

export async function verifyAndActivateMfa(
  userId: string,
  totpCode: string,
  ip?: string | null
): Promise<VerifyEnrollmentResult> {
  const now = new Date()

  return db.$transaction(async (tx) => {
    const lockedRows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "UserMfaFactor" WHERE "userId" = ${userId} FOR UPDATE
    `
    if (lockedRows.length === 0) {
      return { ok: false, error: 'MFA setup has not been initiated.', status: 400 }
    }

    const factor = await tx.userMfaFactor.findUnique({
      where: { userId },
      select: {
        id: true,
        isEnabled: true,
        pendingSecretEnc: true,
        pendingExpiresAt: true,
        failedAttempts: true,
        lockedUntil: true,
      },
    })
    if (!factor || !factor.pendingSecretEnc) {
      return { ok: false, error: 'No pending MFA setup found. Start setup again.', status: 400 }
    }
    if (factor.pendingExpiresAt && factor.pendingExpiresAt <= now) {
      await tx.userMfaFactor.update({
        where: { userId },
        data: { pendingSecretEnc: null, pendingExpiresAt: null },
      })
      return { ok: false, error: 'Pending MFA setup expired. Start setup again.', status: 400 }
    }
    if (factor.lockedUntil && factor.lockedUntil > now) {
      return { ok: false, error: 'Too many failed MFA attempts. Try again later.', status: 429 }
    }

    const pendingSecret = decryptMfaSecret(factor.pendingSecretEnc)
    const verify = verifyTotpCode(pendingSecret, totpCode, { nowMs: now.getTime() })
    if (!verify.valid || verify.step === null) {
      const nextAttempts = factor.failedAttempts + 1
      await tx.userMfaFactor.update({
        where: { userId },
        data: {
          failedAttempts: nextAttempts,
          lockedUntil: nextAttempts >= MFA_MAX_FAILED_ATTEMPTS ? new Date(now.getTime() + MFA_LOCKOUT_MS) : null,
        },
      })
      await logAudit(tx, userId, AUDIT_ACTIONS.MFA_CHALLENGE_FAILURE, 'UserMfaFactor', userId, {
        context: 'ENROLLMENT_VERIFY',
        ip: ip ?? null,
      })
      return { ok: false, error: 'Invalid verification code.', status: 400 }
    }

    const wasEnabled = factor.isEnabled
    const recoveryCodes = generateRecoveryCodes()
    const codeRows = recoveryCodes.map((code) => ({
      userId,
      codeHash: hashRecoveryCode(userId, code),
    }))

    await tx.userMfaFactor.update({
      where: { userId },
      data: {
        secretEnc: factor.pendingSecretEnc,
        pendingSecretEnc: null,
        pendingExpiresAt: null,
        isEnabled: true,
        enabledAt: now,
        lastUsedStep: verify.step,
        failedAttempts: 0,
        lockedUntil: null,
      },
    })

    // Replace any previous recovery codes atomically
    await tx.userMfaRecoveryCode.deleteMany({ where: { userId } })
    await tx.userMfaRecoveryCode.createMany({ data: codeRows })

    // Rotate/invalidate existing sessions on security-sensitive MFA change
    await tx.user.update({
      where: { id: userId },
      data: { tokenVersion: { increment: 1 } },
    })

    await logAudit(
      tx,
      userId,
      wasEnabled ? AUDIT_ACTIONS.MFA_ROTATED : AUDIT_ACTIONS.MFA_ENABLED,
      'UserMfaFactor',
      userId,
      {
        recoveryCodesIssued: recoveryCodes.length,
        ip: ip ?? null,
      }
    )

    return { ok: true, rotated: wasEnabled, recoveryCodes }
  })
}

export type MfaChallengeOutcome =
  | { ok: true; method: 'TOTP' | 'RECOVERY_CODE' }
  | { ok: false; reason: 'NOT_ENABLED' | 'LOCKED' | 'MISSING' | 'INVALID' | 'REPLAYED' }

/**
 * Verifies either a TOTP code (with atomic replay prevention) or a single-use
 * recovery code (with atomic claim inside a transaction) during login or step-up.
 */
export async function verifyMfaChallenge(
  userId: string,
  input: { totpCode?: string | null; recoveryCode?: string | null },
  ip?: string | null
): Promise<MfaChallengeOutcome> {
  const now = new Date()
  const totpCode = input.totpCode?.trim() || ''
  const recoveryCode = input.recoveryCode?.trim() || ''

  return db.$transaction(async (tx) => {
    const lockedRows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "UserMfaFactor" WHERE "userId" = ${userId} FOR UPDATE
    `
    if (lockedRows.length === 0) {
      return { ok: false, reason: 'NOT_ENABLED' }
    }

    const factor = await tx.userMfaFactor.findUnique({
      where: { userId },
      select: {
        id: true,
        isEnabled: true,
        secretEnc: true,
        lastUsedStep: true,
        failedAttempts: true,
        lockedUntil: true,
      },
    })
    if (!factor || !factor.isEnabled) {
      return { ok: false, reason: 'NOT_ENABLED' }
    }

    if (factor.lockedUntil && factor.lockedUntil > now) {
      return { ok: false, reason: 'LOCKED' }
    }

    if (!totpCode && !recoveryCode) {
      return { ok: false, reason: 'MISSING' }
    }

    const recordFailure = async (reason: string) => {
      const nextAttempts = factor.failedAttempts + 1
      await tx.userMfaFactor.update({
        where: { userId },
        data: {
          failedAttempts: nextAttempts,
          lockedUntil: nextAttempts >= MFA_MAX_FAILED_ATTEMPTS ? new Date(now.getTime() + MFA_LOCKOUT_MS) : null,
        },
      })
      await logAudit(tx, userId, AUDIT_ACTIONS.MFA_CHALLENGE_FAILURE, 'UserMfaFactor', userId, {
        reason,
        ip: ip ?? null,
      })
    }

    if (totpCode) {
      const secret = decryptMfaSecret(factor.secretEnc)
      const result = verifyTotpCode(secret, totpCode, {
        nowMs: now.getTime(),
        lastUsedStep: factor.lastUsedStep,
      })

      if (result.replayed) {
        await recordFailure('REPLAYED_TOTP')
        return { ok: false, reason: 'REPLAYED' }
      }
      if (!result.valid || result.step === null) {
        await recordFailure('INVALID_TOTP')
        return { ok: false, reason: 'INVALID' }
      }

      // Atomic replay-prevention guard even under concurrent requests
      const updated = await tx.userMfaFactor.updateMany({
        where: {
          userId,
          isEnabled: true,
          OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: result.step } }],
        },
        data: {
          lastUsedStep: result.step,
          failedAttempts: 0,
          lockedUntil: null,
        },
      })
      if (updated.count !== 1) {
        await recordFailure('CONCURRENT_REPLAY_TOTP')
        return { ok: false, reason: 'REPLAYED' }
      }

      await logAudit(tx, userId, AUDIT_ACTIONS.MFA_CHALLENGE_SUCCESS, 'UserMfaFactor', userId, {
        method: 'TOTP',
        ip: ip ?? null,
      })
      return { ok: true, method: 'TOTP' }
    }

    // Single-use recovery code path
    const codeHash = hashRecoveryCode(userId, recoveryCode)
    const claimed = await tx.userMfaRecoveryCode.updateMany({
      where: {
        userId,
        codeHash,
        usedAt: null,
      },
      data: { usedAt: now },
    })

    if (claimed.count !== 1) {
      await recordFailure('INVALID_OR_USED_RECOVERY_CODE')
      return { ok: false, reason: 'INVALID' }
    }

    await tx.userMfaFactor.update({
      where: { userId },
      data: { failedAttempts: 0, lockedUntil: null },
    })

    await logAudit(tx, userId, AUDIT_ACTIONS.MFA_RECOVERY_CODE_USED, 'UserMfaFactor', userId, {
      ip: ip ?? null,
    })
    return { ok: true, method: 'RECOVERY_CODE' }
  })
}

export async function regenerateMfaRecoveryCodes(
  userId: string,
  totpCode: string,
  ip?: string | null
): Promise<{ ok: true; recoveryCodes: string[] } | { ok: false; error: string; status: number }> {
  const challenge = await verifyMfaChallenge(userId, { totpCode }, ip)
  if (!challenge.ok) {
    if (challenge.reason === 'LOCKED') {
      return { ok: false, error: 'Too many failed MFA attempts. Try again later.', status: 429 }
    }
    return { ok: false, error: 'Invalid or reused verification code.', status: 400 }
  }

  const recoveryCodes = generateRecoveryCodes()
  const codeRows = recoveryCodes.map((code) => ({
    userId,
    codeHash: hashRecoveryCode(userId, code),
  }))

  await db.$transaction(async (tx) => {
    await tx.userMfaRecoveryCode.deleteMany({ where: { userId } })
    await tx.userMfaRecoveryCode.createMany({ data: codeRows })
    await logAudit(tx, userId, AUDIT_ACTIONS.MFA_RECOVERY_CODES_REGENERATED, 'UserMfaFactor', userId, {
      count: recoveryCodes.length,
      ip: ip ?? null,
    })
  })

  return { ok: true, recoveryCodes }
}

export async function disableSuperAdminMfa(
  userId: string,
  input: { totpCode?: string | null; recoveryCode?: string | null },
  ip?: string | null
): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const challenge = await verifyMfaChallenge(userId, input, ip)
  if (!challenge.ok) {
    if (challenge.reason === 'LOCKED') {
      return { ok: false, error: 'Too many failed MFA attempts. Try again later.', status: 429 }
    }
    return { ok: false, error: 'Valid verification code or recovery code is required.', status: 400 }
  }

  await db.$transaction(async (tx) => {
    // Re-verify active SUPER_ADMIN state before disabling MFA
    const owner = await tx.user.findUnique({
      where: { id: userId },
      select: { role: true, isActive: true },
    })
    if (!owner || !owner.isActive || owner.role !== ROLES.SUPER_ADMIN) {
      throw new Error('Account is not an active Super Admin')
    }

    await tx.userMfaRecoveryCode.deleteMany({ where: { userId } })
    await tx.userMfaFactor.deleteMany({ where: { userId } })
    await tx.user.update({
      where: { id: userId },
      data: { tokenVersion: { increment: 1 } },
    })

    await logAudit(tx, userId, AUDIT_ACTIONS.MFA_DISABLED, 'UserMfaFactor', userId, {
      method: challenge.method,
      ip: ip ?? null,
    })
  })

  return { ok: true }
}
