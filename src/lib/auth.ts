import { AsyncLocalStorage } from 'node:async_hooks'
import type { NextAuthOptions } from 'next-auth'
import CredentialsProvider from 'next-auth/providers/credentials'
import { db } from '@/lib/db'
import { verifyPassword } from '@/lib/password'
import { ROLE_LABELS, STAFF_ROLES, ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import {
  buildRateLimitKey,
  isLoginRateLimitedDb,
  recordFailedLoginDb,
  resetLoginRateLimitDb,
  getClientIp,
} from '@/lib/rate-limit'
import {
  evaluateOfficeNetworkAccess,
  isRoleExemptFromOfficeNetwork,
} from '@/lib/security/network-access'
import { isSuperAdminMfaEnabled, verifyMfaChallenge } from '@/lib/security/mfa-service'
import {
  SESSION_ABSOLUTE_TIMEOUT_SECONDS,
  extractHeaderValue,
} from '@/lib/security/session-policy'
import {
  createUserSession,
  validateUserSessionByToken,
} from '@/lib/security/session-service'

const LEGACY_PERSON_NAMES = [
  'Vikram Chandra',
  'Priya Raghavan',
  'Sneha Iyer',
  'Arun Kumar',
  'Karthik Raj',
  'Meena Shetty',
  'Rahul Verma',
  'Divya Nair',
  'Sanjay Gupta',
  'Ravi Teja',
  'Anita Desai',
  'Deepak Menon',
  'Farhana Khan',
]

export interface SessionValidationState {
  transientError: boolean
}

const sessionErrorStorage = new AsyncLocalStorage<SessionValidationState>()

export class SessionValidationUnavailableError extends Error {
  constructor() {
    super('Session validation temporarily unavailable')
    this.name = 'SessionValidationUnavailableError'
  }
}

export function isSessionValidationUnavailableError(err: unknown): boolean {
  return err instanceof Error && err.name === 'SessionValidationUnavailableError'
}

export function runWithSessionErrorTracking<T>(
  fn: (state: SessionValidationState) => Promise<T>
): Promise<T> {
  const state: SessionValidationState = { transientError: false }
  return sessionErrorStorage.run(state, () => fn(state))
}

function markTransientSessionError(): void {
  const store = sessionErrorStorage.getStore()
  if (store) {
    store.transientError = true
  }
}

export const authOptions: NextAuthOptions = {
  session: { strategy: 'jwt', maxAge: SESSION_ABSOLUTE_TIMEOUT_SECONDS },
  // NextAuth v4: useSecureCookies automatically engages when NEXTAUTH_URL starts with "https://".
  // TLS terminates at reverse proxy (nginx/Caddy) in production, while local HTTP testing preserves non-secure cookies.
  useSecureCookies: Boolean(process.env.NEXTAUTH_URL?.startsWith('https://')),
  pages: { signIn: '/login' },
  providers: [
    CredentialsProvider({
      name: 'Credentials',
      credentials: {
        email: { label: 'Email' },
        password: { label: 'Password' },
        totpCode: { label: 'Authenticator Code' },
        recoveryCode: { label: 'Recovery Code' },
      },
      async authorize(credentials, req) {
        if (process.env.NODE_ENV === 'production' && !process.env.NEXTAUTH_URL?.startsWith('https://')) {
          throw new Error('FATAL: NEXTAUTH_URL must be a canonical HTTPS URL in production.')
        }

        if (!credentials?.email || !credentials?.password) return null

        const ip = getClientIp(req)
        const networkDecision = evaluateOfficeNetworkAccess(req)
        const rateLimitKey = buildRateLimitKey(credentials.email, ip)

        if (await isLoginRateLimitedDb(rateLimitKey)) {
          throw new Error('Too many attempts, try again later')
        }

        const user = await db.user.findUnique({
          where: { email: credentials.email.toLowerCase().trim() },
          select: {
            id: true,
            email: true,
            name: true,
            passwordHash: true,
            role: true,
            isActive: true,
            tokenVersion: true,
            mustChangePassword: true,
            employee: { select: { id: true, employeeCode: true } },
            mfaFactor: { select: { isEnabled: true } },
          },
        })
        if (!user || !user.isActive) {
          await recordFailedLoginDb(rateLimitKey)
          return null
        }
        const ok = verifyPassword(credentials.password, user.passwordHash)
        if (!ok) {
          await recordFailedLoginDb(rateLimitKey)
          return null
        }

        if (!STAFF_ROLES.includes(user.role as (typeof STAFF_ROLES)[number])) {
          await recordFailedLoginDb(rateLimitKey)
          return null
        }

        // DEP-01C: Enforce office network restriction without role disclosure or account enumeration.
        // Non-SUPER_ADMIN accounts are strictly office-network-only (no emergency remote bypass).
        if (!networkDecision.allowed && !isRoleExemptFromOfficeNetwork(user.role)) {
          await logAudit(db, user.id, AUDIT_ACTIONS.NETWORK_ACCESS_DENIED, 'Auth', user.id, {
            reason: networkDecision.reason,
            ip: networkDecision.clientIp ?? ip,
            surface: 'LOGIN',
          }).catch(() => {})
          await recordFailedLoginDb(rateLimitKey)
          return null
        }

        // DEP-01C: Super Admin TOTP MFA enforcement.
        // - If MFA is enabled: require valid TOTP or single-use recovery code on login.
        // - If MFA is NOT enabled and request is remote (not on authorized office network): fail closed.
        let mfaVerified = false
        if (user.role === ROLES.SUPER_ADMIN) {
          const mfaEnabled =
            user.mfaFactor !== undefined
              ? Boolean(user.mfaFactor?.isEnabled)
              : await isSuperAdminMfaEnabled(user.id)
          if (mfaEnabled) {
            const totpCode = typeof credentials.totpCode === 'string' ? credentials.totpCode.trim() : ''
            const recoveryCode = typeof credentials.recoveryCode === 'string' ? credentials.recoveryCode.trim() : ''
            if (!totpCode && !recoveryCode) {
              throw new Error('MFA_REQUIRED')
            }
            const challenge = await verifyMfaChallenge(
              user.id,
              { totpCode, recoveryCode },
              networkDecision.clientIp ?? ip
            )
            if (!challenge.ok) {
              await recordFailedLoginDb(rateLimitKey)
              if (challenge.reason === 'LOCKED') {
                throw new Error('Too many attempts, try again later')
              }
              throw new Error('MFA_INVALID')
            }
            mfaVerified = true
          } else if (!networkDecision.allowed) {
            // Remote SUPER_ADMIN access without enrolled MFA is denied (fail closed).
            await logAudit(db, user.id, AUDIT_ACTIONS.NETWORK_ACCESS_DENIED, 'Auth', user.id, {
              reason: 'SUPER_ADMIN_REMOTE_MFA_REQUIRED',
              ip: networkDecision.clientIp ?? ip,
              surface: 'LOGIN',
            }).catch(() => {})
            await recordFailedLoginDb(rateLimitKey)
            return null
          }
        }

        await resetLoginRateLimitDb(rateLimitKey)

        const userAgent = extractHeaderValue(req, 'user-agent')
        const createdSession = await createUserSession({
          userId: user.id,
          userAgent,
          ipAddress: networkDecision.clientIp ?? ip,
        })

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          employeeId: user.employee?.id ?? null,
          employeeCode: user.employee?.employeeCode ?? null,
          tokenVersion: user.tokenVersion,
          mustChangePassword: Boolean(user.mustChangePassword),
          mfaVerified,
          sid: createdSession.rawToken,
          sessionRecordId: createdSession.id,
          sessionAbsoluteExpiresAt: createdSession.absoluteExpiresAt.getTime(),
        }
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger }) {
      if (user) {
        token.role = (user as { role: string }).role
        token.employeeId = (user as { employeeId: string | null }).employeeId
        token.employeeCode = (user as { employeeCode: string | null }).employeeCode
        token.tokenVersion = (user as { tokenVersion?: number }).tokenVersion ?? 1
        token.mustChangePassword = Boolean((user as { mustChangePassword?: boolean }).mustChangePassword)
        token.mfaVerified = Boolean((user as { mfaVerified?: boolean }).mfaVerified)
        token.sid = (user as { sid?: string }).sid
        token.sessionRecordId = (user as { sessionRecordId?: string }).sessionRecordId
        token.sessionAbsoluteExpiresAt = (user as { sessionAbsoluteExpiresAt?: number }).sessionAbsoluteExpiresAt
      }
      if (token.name && LEGACY_PERSON_NAMES.includes(token.name as string)) {
        token.name = ROLE_LABELS[token.role as string] ?? 'User'
      }
      if (trigger === 'update') {
        let dbUser
        try {
          dbUser = await db.user.findUnique({
            where: { id: token.sub ?? '' },
            select: {
              name: true,
              role: true,
              isActive: true,
              tokenVersion: true,
              mustChangePassword: true,
              employee: { select: { id: true, employeeCode: true } },
            },
          })
        } catch {
          markTransientSessionError()
          throw new SessionValidationUnavailableError()
        }
        if (dbUser && dbUser.isActive && dbUser.tokenVersion === token.tokenVersion) {
          token.name = dbUser.name
          token.role = dbUser.role
          token.employeeId = dbUser.employee?.id ?? null
          token.employeeCode = dbUser.employee?.employeeCode ?? null
          token.mustChangePassword = Boolean(dbUser.mustChangePassword)
        }
      }
      return token
    },
    async session({ session, token }) {
      if (!token.sub || typeof token.tokenVersion !== 'number' || typeof token.sid !== 'string' || !token.sid) {
        return { expires: session.expires } as typeof session
      }
      if (
        typeof token.sessionAbsoluteExpiresAt === 'number' &&
        Date.now() >= token.sessionAbsoluteExpiresAt
      ) {
        return { expires: session.expires } as typeof session
      }
      let liveUser
      let sessionCheck
      try {
        liveUser = await db.user.findUnique({
          where: { id: token.sub },
          select: { isActive: true, tokenVersion: true, role: true, mustChangePassword: true },
        })
        if (!liveUser || !liveUser.isActive || liveUser.tokenVersion !== token.tokenVersion) {
          return { expires: session.expires } as typeof session
        }
        sessionCheck = await validateUserSessionByToken(token.sid, token.sub)
      } catch {
        markTransientSessionError()
        throw new SessionValidationUnavailableError()
      }
      if (!sessionCheck.valid || !sessionCheck.meta || !sessionCheck.sessionRecordId) {
        return { expires: session.expires } as typeof session
      }
      if (session.user) {
        session.sessionId = token.sid
        session.sessionRecordId = sessionCheck.sessionRecordId
        session.sessionMeta = sessionCheck.meta
        session.user.id = token.sub as string
        session.user.role = liveUser.role
        session.user.employeeId = (token.employeeId as string | null) ?? null
        session.user.employeeCode = (token.employeeCode as string | null) ?? null
        session.user.mustChangePassword = Boolean(liveUser.mustChangePassword)
        ;(session.user as { mfaVerified?: boolean }).mfaVerified = Boolean(token.mfaVerified)
        if (!token.name || LEGACY_PERSON_NAMES.includes(token.name as string)) {
          session.user.name = ROLE_LABELS[liveUser.role] ?? 'User'
        }
      }
      return session
    },
  },
}
