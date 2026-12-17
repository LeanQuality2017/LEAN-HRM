/**
 * Feature gates for UniHR modules.
 * Payroll and Institute modules are gated OFF by default in production and
 * require explicit environment opt-in (`ENABLE_PAYROLL="true"` / `ENABLE_INSTITUTE="true"`).
 */

// Only an explicit affirmative turns a module on. The match is
// case-insensitive and ignores surrounding whitespace, because `True` and
// ` true ` written in .env mean the same thing to a human. Ambiguous values
// ('1', 'yes', 'on', '') stay OFF: a feature gate fails closed.
function envFlag(name: string): boolean {
  const raw = process.env[name]
  if (typeof raw !== 'string') return false
  return raw.trim().toLowerCase() === 'true'
}

export function isDemoModulesEnabled(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return false
  }
  return envFlag('ENABLE_DEMO_MODULES')
}

export function isPayrollEnabled(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return envFlag('ENABLE_PAYROLL')
  }
  return isDemoModulesEnabled()
}

export function isInstituteEnabled(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return envFlag('ENABLE_INSTITUTE')
  }
  return isDemoModulesEnabled() || (process.env.NODE_ENV === 'development' && envFlag('ENABLE_INSTITUTE'))
}

export function isCompanyMailEnabled(): boolean {
  return envFlag('ENABLE_COMPANY_MAIL')
}
