import type { DefaultSession } from 'next-auth'

declare module 'next-auth' {
  interface Session {
    user: {
      id: string
      role: string
      employeeId: string | null
      employeeCode: string | null
      mustChangePassword?: boolean
    } & DefaultSession['user']
  }
  interface User {
    role: string
    employeeId: string | null
    employeeCode: string | null
    tokenVersion?: number
    mustChangePassword?: boolean
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    role?: string
    employeeId?: string | null
    employeeCode?: string | null
    tokenVersion?: number
    mustChangePassword?: boolean
  }
}
