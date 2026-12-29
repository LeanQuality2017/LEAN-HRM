import type { DefaultSession } from 'next-auth'

declare module 'next-auth' {
  interface Session {
    sessionId?: string
    sessionRecordId?: string
    sessionMeta?: {
      sessionId: string
      createdAt: string
      lastActivityAt: string
      idleExpiresAt: string
      absoluteExpiresAt: string
      warningWindowMs: number
      serverNow: string
      canExtendIdle: boolean
    }
    user: {
      id: string
      role: string
      employeeId: string | null
      employeeCode: string | null
      mustChangePassword?: boolean
      mfaVerified?: boolean
    } & DefaultSession['user']
  }
  interface User {
    role: string
    employeeId: string | null
    employeeCode: string | null
    tokenVersion?: number
    mustChangePassword?: boolean
    mfaVerified?: boolean
    sid?: string
    sessionRecordId?: string
    sessionAbsoluteExpiresAt?: number
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    role?: string
    employeeId?: string | null
    employeeCode?: string | null
    tokenVersion?: number
    mustChangePassword?: boolean
    mfaVerified?: boolean
    sid?: string
    sessionRecordId?: string
    sessionAbsoluteExpiresAt?: number
  }
}
