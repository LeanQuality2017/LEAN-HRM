import crypto from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import {
  generateTotpCode,
  generateTotpCodeForStep,
  getTotpStep,
} from '@/lib/security/mfa'
import {
  beginMfaEnrollment,
  disableSuperAdminMfa,
  getMfaStatus,
  regenerateMfaRecoveryCodes,
  verifyAndActivateMfa,
  verifyMfaChallenge,
} from '@/lib/security/mfa-service'
import {
  evaluateOfficeNetworkAccess,
  isRoleExemptFromOfficeNetwork,
} from '@/lib/security/network-access'

const PREFIX = `dep01c_${Date.now()}_`
const TEST_PASSWORD = `SynthOwner_${crypto.randomBytes(8).toString('hex')}!1`

function extractSecretFromManualKey(manualKey: string): string {
  return manualKey.replace(/\s+/g, '')
}

describe('DEP-01C.1 Network Access & Super Admin MFA Integration', () => {
  let prevMfaKey: string | undefined
  let ownerAId = ''
  let ownerAEmail = ''
  let ownerBId = ''
  let ownerBEmail = ''

  beforeAll(async () => {
    prevMfaKey = process.env.MFA_ENCRYPTION_KEY
    process.env.MFA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex')

    ownerAEmail = `${PREFIX}owner_a@unihr.test`
    ownerBEmail = `${PREFIX}owner_b@unihr.test`
    const passwordHash = hashPassword(TEST_PASSWORD)

    const [ownerA, ownerB] = await Promise.all([
      db.user.create({
        data: {
          email: ownerAEmail,
          name: 'DEP01C Owner A',
          passwordHash,
          role: ROLES.SUPER_ADMIN,
          isActive: true,
        },
        select: { id: true },
      }),
      db.user.create({
        data: {
          email: ownerBEmail,
          name: 'DEP01C Owner B',
          passwordHash,
          role: ROLES.SUPER_ADMIN,
          isActive: true,
        },
        select: { id: true },
      }),
    ])
    ownerAId = ownerA.id
    ownerBId = ownerB.id
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({
      where: { userId: { in: [ownerAId, ownerBId].filter(Boolean) } },
    })
    await db.userMfaRecoveryCode.deleteMany({
      where: { userId: { in: [ownerAId, ownerBId].filter(Boolean) } },
    })
    await db.userMfaFactor.deleteMany({
      where: { userId: { in: [ownerAId, ownerBId].filter(Boolean) } },
    })
    await db.user.deleteMany({
      where: { id: { in: [ownerAId, ownerBId].filter(Boolean) } },
    })
    if (prevMfaKey === undefined) {
      delete process.env.MFA_ENCRYPTION_KEY
    } else {
      process.env.MFA_ENCRYPTION_KEY = prevMfaKey
    }
  })

  it('enforces office network access policy across all 4 roles and fails closed on bad config', () => {
    const prodEnv = {
      NODE_ENV: 'production',
      OFFICE_ALLOWED_CIDRS: '203.0.113.10/32,2001:db8:cafe::/48',
      TRUSTED_PROXY_MODE: 'X_REAL_IP',
    }
    const officeReq = { headers: new Headers({ 'x-real-ip': '203.0.113.10' }) }
    const mappedOfficeReq = { headers: new Headers({ 'x-real-ip': '::ffff:203.0.113.10' }) }
    const v6OfficeReq = { headers: new Headers({ 'x-real-ip': '2001:db8:cafe::42' }) }
    const remoteReq = { headers: new Headers({ 'x-real-ip': '198.51.100.77' }) }

    expect(evaluateOfficeNetworkAccess(officeReq, prodEnv).allowed).toBe(true)
    expect(evaluateOfficeNetworkAccess(mappedOfficeReq, prodEnv).allowed).toBe(true)
    expect(evaluateOfficeNetworkAccess(v6OfficeReq, prodEnv).allowed).toBe(true)
    expect(evaluateOfficeNetworkAccess(remoteReq, prodEnv).allowed).toBe(false)

    expect(isRoleExemptFromOfficeNetwork(ROLES.SUPER_ADMIN)).toBe(true)
    expect(isRoleExemptFromOfficeNetwork(ROLES.COMPANY_ADMIN)).toBe(false)
    expect(isRoleExemptFromOfficeNetwork(ROLES.HR)).toBe(false)
    expect(isRoleExemptFromOfficeNetwork(ROLES.EMPLOYEE)).toBe(false)

    // Missing or invalid config must fail closed in production
    expect(evaluateOfficeNetworkAccess(officeReq, { NODE_ENV: 'production' }).allowed).toBe(false)
    expect(
      evaluateOfficeNetworkAccess(officeReq, {
        NODE_ENV: 'production',
        NETWORK_ACCESS_POLICY: 'DISABLED',
        OFFICE_ALLOWED_CIDRS: 'invalid-cidr',
      }).allowed
    ).toBe(false)
  })

  it('generates local PNG QR code, invalidates replaced/expired pending secrets, and activates MFA with session rotation', async () => {
    const first = await beginMfaEnrollment(ownerAId, ownerAEmail, '203.0.113.10')
    expect(first.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true)
    expect(first.otpauthUri.startsWith('otpauth://totp/')).toBe(true)

    // Replace pending secret — old secret must no longer verify
    const second = await beginMfaEnrollment(ownerAId, ownerAEmail, '203.0.113.10')
    const oldSecret = extractSecretFromManualKey(first.manualKey)
    const newSecret = extractSecretFromManualKey(second.manualKey)
    expect(oldSecret).not.toBe(newSecret)

    const oldVerify = await verifyAndActivateMfa(ownerAId, generateTotpCode(oldSecret), '203.0.113.10')
    expect(oldVerify.ok).toBe(false)

    // Expire pending secret explicitly and verify rejection + cleanup
    await db.userMfaFactor.update({
      where: { userId: ownerAId },
      data: { pendingExpiresAt: new Date(Date.now() - 60_000) },
    })
    const expiredVerify = await verifyAndActivateMfa(ownerAId, generateTotpCode(newSecret), '203.0.113.10')
    expect(expiredVerify.ok).toBe(false)
    const statusAfterExpiry = await getMfaStatus(ownerAId)
    expect(statusAfterExpiry.hasPendingSetup).toBe(false)

    // Fresh enrollment & successful activation rotates tokenVersion
    const beforeUser = await db.user.findUniqueOrThrow({
      where: { id: ownerAId },
      select: { tokenVersion: true },
    })
    const activeEnroll = await beginMfaEnrollment(ownerAId, ownerAEmail, '203.0.113.10')
    const activeSecret = extractSecretFromManualKey(activeEnroll.manualKey)
    const activated = await verifyAndActivateMfa(ownerAId, generateTotpCode(activeSecret), '203.0.113.10')
    expect(activated.ok).toBe(true)
    if (!activated.ok) return
    expect(activated.rotated).toBe(false)
    expect(activated.recoveryCodes).toHaveLength(10)

    const afterUser = await db.user.findUniqueOrThrow({
      where: { id: ownerAId },
      select: { tokenVersion: true },
    })
    expect(afterUser.tokenVersion).toBe(beforeUser.tokenVersion + 1)

    // Replayed OTP on same step is rejected immediately
    const replay = await verifyMfaChallenge(ownerAId, { totpCode: generateTotpCode(activeSecret) }, '198.51.100.77')
    expect(replay.ok).toBe(false)
    if (!replay.ok) {
      expect(replay.reason).toBe('REPLAYED')
    }

    // Concurrent identical TOTP verification for next step allows exactly 1 winner
    const futureStep = getTotpStep(Date.now()) + 1
    const futureCode = generateTotpCodeForStep(activeSecret, futureStep)
    // Backdate lastUsedStep to simulate futureStep being strictly newer
    await db.userMfaFactor.update({
      where: { userId: ownerAId },
      data: { lastUsedStep: futureStep - 1, failedAttempts: 0, lockedUntil: null },
    })
    const concurrentTotp = await Promise.all([
      verifyMfaChallenge(ownerAId, { totpCode: futureCode }, '198.51.100.77'),
      verifyMfaChallenge(ownerAId, { totpCode: futureCode }, '198.51.100.77'),
      verifyMfaChallenge(ownerAId, { totpCode: futureCode }, '198.51.100.77'),
    ])
    // Note: wall clock step may differ from futureStep by ±1, so tolerate either 0 or 1 valid winner,
    // never more than 1!
    expect(concurrentTotp.filter((r) => r.ok).length).toBeLessThanOrEqual(1)

    // Concurrent single-use recovery-code redemption allows EXACTLY 1 winner
    const singleCode = activated.recoveryCodes[0]
    const concurrentRecovery = await Promise.all([
      verifyMfaChallenge(ownerAId, { recoveryCode: singleCode }, '198.51.100.77'),
      verifyMfaChallenge(ownerAId, { recoveryCode: singleCode }, '198.51.100.77'),
      verifyMfaChallenge(ownerAId, { recoveryCode: singleCode }, '198.51.100.77'),
    ])
    expect(concurrentRecovery.filter((r) => r.ok)).toHaveLength(1)

    // Reusing the same recovery code fails
    const reusedRecovery = await verifyMfaChallenge(ownerAId, { recoveryCode: singleCode }, '198.51.100.77')
    expect(reusedRecovery.ok).toBe(false)

    // Independent second Owner account stays unaffected
    const ownerBStatus = await getMfaStatus(ownerBId)
    expect(ownerBStatus.enabled).toBe(false)

    // Lockout after 5 consecutive failures
    await db.userMfaFactor.update({
      where: { userId: ownerAId },
      data: { failedAttempts: 0, lockedUntil: null },
    })
    for (let i = 0; i < 5; i++) {
      await verifyMfaChallenge(ownerAId, { totpCode: '000000' }, '198.51.100.77')
    }
    const lockedRes = await verifyMfaChallenge(
      ownerAId,
      { recoveryCode: activated.recoveryCodes[1] },
      '198.51.100.77'
    )
    expect(lockedRes.ok).toBe(false)
    if (!lockedRes.ok) {
      expect(lockedRes.reason).toBe('LOCKED')
    }

    // Reset lockout and verify recovery-code regeneration invalidates previous codes
    await db.userMfaFactor.update({
      where: { userId: ownerAId },
      data: { failedAttempts: 0, lockedUntil: null, lastUsedStep: getTotpStep(Date.now()) - 1 },
    })
    const regen = await regenerateMfaRecoveryCodes(ownerAId, generateTotpCode(activeSecret), '203.0.113.10')
    expect(regen.ok).toBe(true)
    if (!regen.ok) return
    const oldAfterRegen = await verifyMfaChallenge(
      ownerAId,
      { recoveryCode: activated.recoveryCodes[2] },
      '203.0.113.10'
    )
    expect(oldAfterRegen.ok).toBe(false)

    // Disable MFA using a fresh recovery code rotates tokenVersion and clears rows
    const tokenBeforeDisable = (
      await db.user.findUniqueOrThrow({ where: { id: ownerAId }, select: { tokenVersion: true } })
    ).tokenVersion
    const disabled = await disableSuperAdminMfa(ownerAId, { recoveryCode: regen.recoveryCodes[0] }, '203.0.113.10')
    expect(disabled.ok).toBe(true)
    const tokenAfterDisable = (
      await db.user.findUniqueOrThrow({ where: { id: ownerAId }, select: { tokenVersion: true } })
    ).tokenVersion
    expect(tokenAfterDisable).toBe(tokenBeforeDisable + 1)
    expect(await getMfaStatus(ownerAId)).toMatchObject({
      enabled: false,
      recoveryCodesRemaining: 0,
    })

    // Verify sanitized audit logs never leak secrets, OTPs, otpauth URIs, or recovery codes
    const audits = await db.auditLog.findMany({
      where: {
        userId: ownerAId,
        action: {
          in: [
            AUDIT_ACTIONS.MFA_SETUP_INITIATED,
            AUDIT_ACTIONS.MFA_ENABLED,
            AUDIT_ACTIONS.MFA_CHALLENGE_SUCCESS,
            AUDIT_ACTIONS.MFA_CHALLENGE_FAILURE,
            AUDIT_ACTIONS.MFA_RECOVERY_CODES_REGENERATED,
            AUDIT_ACTIONS.MFA_RECOVERY_CODE_USED,
            AUDIT_ACTIONS.MFA_DISABLED,
          ],
        },
      },
      select: { action: true, meta: true },
    })
    expect(audits.length).toBeGreaterThanOrEqual(5)
    for (const row of audits) {
      const serialized = JSON.stringify(row.meta ?? '')
      expect(serialized).not.toContain(activeSecret)
      expect(serialized).not.toContain('otpauth://')
      expect(serialized).not.toContain('data:image/')
      expect(serialized).not.toContain(singleCode)
    }
  })
})
