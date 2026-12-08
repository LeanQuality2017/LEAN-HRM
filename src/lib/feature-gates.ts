/**
 * Feature gates for UniHR modules.
 * Payroll and Institute modules are gated OFF by default in production and
 * require explicit environment opt-in (`ENABLE_PAYROLL="true"` / `ENABLE_INSTITUTE="true"`).
 */

export function isDemoModulesEnabled(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return false
  }
  return process.env.ENABLE_DEMO_MODULES === 'true'
}

export function isPayrollEnabled(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return process.env.ENABLE_PAYROLL === 'true'
  }
  return isDemoModulesEnabled()
}

export function isInstituteEnabled(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return process.env.ENABLE_INSTITUTE === 'true'
  }
  return isDemoModulesEnabled()
}

export function isCompanyMailEnabled(): boolean {
  return process.env.ENABLE_COMPANY_MAIL === 'true'
}
