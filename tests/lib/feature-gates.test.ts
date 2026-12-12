import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  isCompanyMailEnabled,
  isDemoModulesEnabled,
  isInstituteEnabled,
  isPayrollEnabled,
} from '@/lib/feature-gates'

describe('feature gates', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  describe('isInstituteEnabled in production', () => {
    it('returns false when ENABLE_INSTITUTE is absent', () => {
      vi.stubEnv('NODE_ENV', 'production')
      delete process.env.ENABLE_INSTITUTE
      expect(isInstituteEnabled()).toBe(false)
    })

    it('returns true when ENABLE_INSTITUTE is exactly "true"', () => {
      vi.stubEnv('NODE_ENV', 'production')
      vi.stubEnv('ENABLE_INSTITUTE', 'true')
      expect(isInstituteEnabled()).toBe(true)
    })

    it('returns false when ENABLE_INSTITUTE is present but not "true"', () => {
      vi.stubEnv('NODE_ENV', 'production')
      for (const value of ['1', 'yes', 'on', 'false', '']) {
        vi.stubEnv('ENABLE_INSTITUTE', value)
        expect(isInstituteEnabled()).toBe(false)
      }
    })

    it('does not open the Institute from the demo flag alone in production', () => {
      vi.stubEnv('NODE_ENV', 'production')
      vi.stubEnv('ENABLE_DEMO_MODULES', 'true')
      delete process.env.ENABLE_INSTITUTE
      expect(isDemoModulesEnabled()).toBe(false)
      expect(isInstituteEnabled()).toBe(false)
    })
  })

  describe('non-production behaviour is unchanged', () => {
    it('follows the demo flag when NODE_ENV is not production', () => {
      vi.stubEnv('NODE_ENV', 'test')
      vi.stubEnv('ENABLE_DEMO_MODULES', 'true')
      expect(isInstituteEnabled()).toBe(true)
      expect(isPayrollEnabled()).toBe(true)
    })

    it('stays off when the demo flag is absent outside production', () => {
      vi.stubEnv('NODE_ENV', 'test')
      delete process.env.ENABLE_DEMO_MODULES
      vi.stubEnv('ENABLE_INSTITUTE', 'true')
      vi.stubEnv('ENABLE_PAYROLL', 'true')
      expect(isInstituteEnabled()).toBe(false)
      expect(isPayrollEnabled()).toBe(false)
    })
  })

  describe('isPayrollEnabled in production', () => {
    it('returns false when ENABLE_PAYROLL is absent', () => {
      vi.stubEnv('NODE_ENV', 'production')
      delete process.env.ENABLE_PAYROLL
      expect(isPayrollEnabled()).toBe(false)
    })

    it('returns true only when ENABLE_PAYROLL is exactly "true"', () => {
      vi.stubEnv('NODE_ENV', 'production')
      vi.stubEnv('ENABLE_PAYROLL', 'true')
      expect(isPayrollEnabled()).toBe(true)
    })

    it('returns false when ENABLE_PAYROLL is present but not "true"', () => {
      vi.stubEnv('NODE_ENV', 'production')
      for (const value of ['1', 'yes', 'on', 'false', '']) {
        vi.stubEnv('ENABLE_PAYROLL', value)
        expect(isPayrollEnabled()).toBe(false)
      }
    })

    it('does not open Payroll from the demo flag alone in production', () => {
      vi.stubEnv('NODE_ENV', 'production')
      vi.stubEnv('ENABLE_DEMO_MODULES', 'true')
      delete process.env.ENABLE_PAYROLL
      expect(isDemoModulesEnabled()).toBe(false)
      expect(isPayrollEnabled()).toBe(false)
    })

    it('does not enable Institute when ENABLE_PAYROLL is "true"', () => {
      vi.stubEnv('NODE_ENV', 'production')
      vi.stubEnv('ENABLE_PAYROLL', 'true')
      delete process.env.ENABLE_INSTITUTE
      expect(isPayrollEnabled()).toBe(true)
      expect(isInstituteEnabled()).toBe(false)
    })
  })

  describe('case-insensitive and whitespace-trimmed affirmative values', () => {
    it('enables Payroll and Institute in production for true/True/TRUE and surrounding whitespace', () => {
      vi.stubEnv('NODE_ENV', 'production')
      for (const value of ['true', 'True', 'TRUE', ' true ', 'true ']) {
        vi.stubEnv('ENABLE_PAYROLL', value)
        vi.stubEnv('ENABLE_INSTITUTE', value)
        expect(isPayrollEnabled()).toBe(true)
        expect(isInstituteEnabled()).toBe(true)
      }
    })

    it('keeps fail-closed guarantees for demo, ambiguous, whitespace-only, and unset values', () => {
      vi.stubEnv('NODE_ENV', 'production')
      vi.stubEnv('ENABLE_DEMO_MODULES', 'TRUE')
      expect(isDemoModulesEnabled()).toBe(false)

      vi.stubEnv('ENABLE_PAYROLL', 'yes')
      expect(isPayrollEnabled()).toBe(false)

      vi.stubEnv('ENABLE_PAYROLL', '   ')
      vi.stubEnv('ENABLE_INSTITUTE', '   ')
      expect(isPayrollEnabled()).toBe(false)
      expect(isInstituteEnabled()).toBe(false)

      delete process.env.ENABLE_PAYROLL
      delete process.env.ENABLE_INSTITUTE
      expect(isPayrollEnabled()).toBe(false)
      expect(isInstituteEnabled()).toBe(false)
    })

    it('honours True and surrounding whitespace for isCompanyMailEnabled while failing closed on 1/yes', () => {
      vi.stubEnv('ENABLE_COMPANY_MAIL', 'True')
      expect(isCompanyMailEnabled()).toBe(true)

      vi.stubEnv('ENABLE_COMPANY_MAIL', ' true ')
      expect(isCompanyMailEnabled()).toBe(true)

      for (const value of ['1', 'yes']) {
        vi.stubEnv('ENABLE_COMPANY_MAIL', value)
        expect(isCompanyMailEnabled()).toBe(false)
      }
    })
  })
})
