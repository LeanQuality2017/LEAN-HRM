import { describe, it, expect } from 'vitest'
import * as sharedVisibility from '@/lib/shared/salary-visibility'
import {
  SALARY_SENSITIVE_FIELDS,
  HIDDEN_SALARY_AUDIT_ENTITIES,
  SAFE_EMPLOYEE_IDENTITY_SELECT,
  isSalarySensitiveAuditKey,
  isHiddenSalaryAuditAction,
  redactSalaryAuditMeta,
  canReadEmployeeSalary,
  stripSalaryFields,
} from '@/lib/shared/salary-visibility'
import * as payrollVisibilityShim from '@/lib/payroll/salary-visibility'
import { redactAuditMeta, redactAuditMetaForReader } from '@/lib/audit'
import { ROLES } from '@/lib/constants'

describe('Shared Salary Visibility & Redaction (Phase 2C)', () => {
  it('enforces the exact role and company-scope matrix in canReadEmployeeSalary', () => {
    expect(canReadEmployeeSalary(ROLES.SUPER_ADMIN, null)).toBe(true)
    expect(canReadEmployeeSalary(ROLES.SUPER_ADMIN, ['comp_a'], ['comp_b'])).toBe(true)

    expect(canReadEmployeeSalary(ROLES.COMPANY_ADMIN, null)).toBe(true)
    expect(canReadEmployeeSalary(ROLES.COMPANY_ADMIN, [])).toBe(false)
    expect(canReadEmployeeSalary(ROLES.COMPANY_ADMIN, ['comp_a'])).toBe(true)
    expect(canReadEmployeeSalary(ROLES.COMPANY_ADMIN, ['comp_a'], [])).toBe(true)
    expect(canReadEmployeeSalary(ROLES.COMPANY_ADMIN, ['comp_a'], ['comp_a', 'comp_b'])).toBe(true)
    expect(canReadEmployeeSalary(ROLES.COMPANY_ADMIN, ['comp_a'], ['comp_b'])).toBe(false)

    for (const role of [ROLES.HR, ROLES.EMPLOYEE, 'STUDENT']) {
      expect(canReadEmployeeSalary(role, null)).toBe(false)
      expect(canReadEmployeeSalary(role, ['comp_a'], ['comp_a'])).toBe(false)
    }
  })

  it('matches exact and fragment salary audit keys case-insensitively without false positives', () => {
    for (const key of ['gross', 'NET', 'Base', 'baseSalary', 'grossSalary', 'amount', 'tdsDeduction', 'ctc']) {
      expect(isSalarySensitiveAuditKey(key)).toBe(true)
    }
    for (const safeKey of ['actorId', 'employeeCode', 'invoiceNo', 'department']) {
      expect(isSalarySensitiveAuditKey(safeKey)).toBe(false)
    }

    expect(isHiddenSalaryAuditAction('PAYROLL_RUN')).toBe(true)
    expect(isHiddenSalaryAuditAction('SALARY_REVISE')).toBe(true)
    expect(isHiddenSalaryAuditAction('EMPLOYEE_SALARY_UPDATE')).toBe(true)
    expect(isHiddenSalaryAuditAction('FULL_AND_FINAL_PAY')).toBe(true)
    expect(isHiddenSalaryAuditAction('TRAINING_ASSIGNED')).toBe(false)

    expect(HIDDEN_SALARY_AUDIT_ENTITIES).toEqual([
      'Payroll',
      'PayrollRun',
      'PayrollAdjustment',
      'SalaryStructure',
      'SalaryRevision',
      'FullAndFinalCase',
      'FullAndFinalLineItem',
    ])
  })

  it('recursively redacts objects, arrays, and valid JSON strings while preserving unparseable strings', () => {
    expect(redactSalaryAuditMeta(null)).toBeNull()
    expect(redactSalaryAuditMeta(undefined)).toBeUndefined()
    expect(redactSalaryAuditMeta('')).toBe('')
    expect(redactSalaryAuditMeta('not-json plain message')).toBe('not-json plain message')

    const nestedInput = {
      actorId: 'u_1',
      gross: '50000.00',
      previousBase: '40000.00',
      details: {
        net: '45000.00',
        reason: 'Annual increment',
        items: [{ amount: '1000.00', label: 'Bonus' }],
      },
    }
    expect(redactSalaryAuditMeta(nestedInput)).toEqual({
      actorId: 'u_1',
      details: {
        reason: 'Annual increment',
        items: [{ label: 'Bonus' }],
      },
    })

    const jsonRedacted = redactSalaryAuditMeta(JSON.stringify(nestedInput))
    expect(typeof jsonRedacted).toBe('string')
    expect(JSON.parse(jsonRedacted as string)).toEqual({
      actorId: 'u_1',
      details: {
        reason: 'Annual increment',
        items: [{ label: 'Bonus' }],
      },
    })
  })

  it('strips all SALARY_SENSITIVE_FIELDS without mutating input and keeps SAFE_EMPLOYEE_IDENTITY_SELECT', () => {
    const input: Record<string, unknown> = {
      id: 'emp_1',
      employeeCode: 'LQS-001',
      baseSalary: '50000.00',
      baseSalaryFormatted: '50000.00',
      salaryStructures: [],
      salaryRevisions: [],
      previousBase: '40000.00',
      newBase: '50000.00',
      previousGross: '45000.00',
      newGross: '55000.00',
      grossSalary: '55000.00',
      ctc: '660000.00',
    }
    const stripped = stripSalaryFields(input)
    expect(stripped).toEqual({ id: 'emp_1', employeeCode: 'LQS-001' })
    for (const field of SALARY_SENSITIVE_FIELDS) {
      expect(field in stripped).toBe(false)
      expect(field in input).toBe(true)
    }
    expect(SAFE_EMPLOYEE_IDENTITY_SELECT).toEqual({
      id: true,
      employeeCode: true,
      designation: true,
      status: true,
    })
  })

  it('preserves audit.ts canSeeSalary early-return, FEE_*/FeePayment exception, and payroll shim parity', () => {
    const exportedKeys = [
      'SALARY_SENSITIVE_FIELDS',
      'HIDDEN_SALARY_AUDIT_ENTITIES',
      'SAFE_EMPLOYEE_IDENTITY_SELECT',
      'isSalarySensitiveAuditKey',
      'isHiddenSalaryAuditAction',
      'redactSalaryAuditMeta',
      'canReadEmployeeSalary',
      'stripSalaryFields',
    ] as const

    for (const key of exportedKeys) {
      expect(payrollVisibilityShim[key]).toBe(sharedVisibility[key])
    }

    const payload = { amount: '5000.00', salary: '90000.00', actorId: 'u_1' }
    expect(redactAuditMeta(payload)).toEqual({ actorId: 'u_1' })
    expect(
      redactAuditMetaForReader(payload, {
        action: 'EMPLOYEE_SALARY_UPDATE',
        entity: 'Employee',
        canSeeSalary: true,
      })
    ).toBe(payload)
    expect(
      redactAuditMetaForReader(payload, {
        action: 'FEE_PAYMENT_CREATE',
        entity: 'FeePayment',
        canSeeSalary: false,
      })
    ).toBe(payload)
    expect(
      redactAuditMetaForReader(payload, {
        action: 'FEE_PAYMENT_CREATE',
        entity: 'Payroll',
        canSeeSalary: false,
      })
    ).toEqual({ actorId: 'u_1' })
  })
})
