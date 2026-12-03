import { ROLES } from '@/lib/constants'

/**
 * A login is provisioned only when the user has a real password hash.
 * Employee profiles created by HR exist without credentials (empty hash and
 * inactive), so they are identities rather than usable login accounts.
 */
export function isLoginProvisioned(passwordHash: string | null | undefined): boolean {
  return typeof passwordHash === 'string' && passwordHash.length > 0
}

/** Student portal logins are intentionally disabled; staff roles are allowed. */
export function isProvisionableRole(role: string | null | undefined): boolean {
  return typeof role === 'string' && role.length > 0 && role !== ROLES.STUDENT
}

/** Human-readable login state for account administration. */
export function loginStateLabel(passwordHash: string | null | undefined, isActive: boolean): string {
  if (!isLoginProvisioned(passwordHash)) return 'No login'
  return isActive ? 'Enabled' : 'Disabled'
}
