import { describe, it, expect, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { logAudit } from '@/lib/audit'
import {
  redactAuditMetaForWrite,
  redactAuditMetaString,
} from '@/lib/shared/audit-redaction'

type AuditCreateArgs = {
  data: {
    userId: string | null
    action: string
    entity: string
    entityId: string | null
    meta: string | null
  }
}

function makeAuditClient() {
  const create = vi.fn(async (args: AuditCreateArgs) => ({
    id: 'audit_test_1',
    ...args.data,
  }))
  return {
    create,
    client: { auditLog: { create } } as unknown as Parameters<typeof logAudit>[0],
  }
}

describe('write-time audit metadata redaction', () => {
  it('removes credentials, tokens, banking details and private PII from nested objects and arrays', () => {
    const out = redactAuditMetaForWrite(
      {
        email: 'owner@example.com',
        password: 'Password123!',
        accessToken: 'token-value',
        nested: {
          phone: '+91 98765 43210',
          address: '1 Main Street',
          dateOfBirth: '1990-01-01',
          aadhaarNumber: '2345 6789 0123',
          bankAccountNumber: '123456789012',
          ifscCode: 'HDFC0001234',
          cardNumber: '4111111111111111',
          cvv: '123',
          status: 'ACTIVE',
        },
        records: [
          {
            email: 'nested@example.com',
            mobileNumber: '9876543210',
            recoveryCodes: ['code-1'],
            keep: 'visible',
          },
        ],
        tokens: ['abc'],
      },
      { action: 'USER_UPDATE', entity: 'User' }
    )

    expect(out).toEqual({
      nested: { status: 'ACTIVE' },
      records: [{ keep: 'visible' }],
    })
  })

  it('removes salary values while preserving booleans, statuses, reasons, counts and allowlisted evidence', () => {
    const out = redactAuditMetaForWrite(
      {
        before: { basic: '50000.00', allowances: '10000.00', deductions: '1000.00', netPay: '59000.00' },
        after: { gross: '60000.00', net: '55000.00', statutory: '200', tds: '100' },
        totalGross: '60000.00',
        totalNet: '55000.00',
        oldTotalGross: '50000.00',
        newTotalGross: '60000.00',
        previousBase: '50000.00',
        newBase: '55000.00',
        finalGross: '5000.00',
        finalNet: '4500.00',
        netPayable: '4100.00',
        recoverableBalance: '200.00',
        amount: '1500.50',
        salaryReductionConfirmed: true,
        includesSalary: false,
        hasCtc: true,
        finalSalaryIncluded: false,
        mustChangePassword: true,
        tokenVersion: 4,
        recoveryCodesIssued: 8,
        lopDeductionMode: 'BASIC',
        emergencyContactCount: 2,
        oldStatus: 'PROCESSED',
        newStatus: 'PAID',
        reason: 'Spot bonus for Q3',
        skipped: [{ employeeCode: 'EMP-003', reason: 'NO_ATTENDANCE' }],
        linesCount: 1,
        manualLinesPreserved: 1,
      },
      { action: 'PAYROLL_MANUAL_EDIT', entity: 'Payroll' }
    ) as Record<string, unknown>

    expect(out).toEqual({
      before: {},
      after: {},
      salaryReductionConfirmed: true,
      includesSalary: false,
      hasCtc: true,
      finalSalaryIncluded: false,
      mustChangePassword: true,
      tokenVersion: 4,
      recoveryCodesIssued: 8,
      lopDeductionMode: 'BASIC',
      emergencyContactCount: 2,
      oldStatus: 'PROCESSED',
      newStatus: 'PAID',
      reason: 'Spot bonus for Q3',
      skipped: [{ employeeCode: 'EMP-003', reason: 'NO_ATTENDANCE' }],
      linesCount: 1,
      manualLinesPreserved: 1,
    })
  })

  it('preserves fee-domain amounts and invoice evidence on FEE_* actions while still scrubbing secrets', () => {
    const out = redactAuditMetaForWrite(
      {
        companyId: 'comp_1',
        studentId: 'stu_1',
        amount: '4000.00',
        invoiceNo: 'YBW/2026-27/000123',
        totalAmount: '4000.00',
        baseFee: '10000.00',
        discountAmount: '2000.00',
        gstAmount: '800.00',
        netAgreedFee: '8800.00',
        totalPayable: '5000.00',
        confirmedPaid: '2000.00',
        settlementWaivedAmount: '1000.00',
        paymentPlan: 'INSTALLMENT',
        method: 'UPI',
        status: 'CONFIRMED',
        reason: 'Partial settlement',
        email: 'student@example.com',
        paymentReference: 'UTR123',
        paymentMode: 'UPI',
        bankAccountNumber: '1234567890',
      },
      { action: 'FEE_CREATE', entity: 'FeePayment' }
    ) as Record<string, unknown>

    expect(out).toMatchObject({
      companyId: 'comp_1',
      studentId: 'stu_1',
      amount: '4000.00',
      invoiceNo: 'YBW/2026-27/000123',
      totalAmount: '4000.00',
      baseFee: '10000.00',
      discountAmount: '2000.00',
      gstAmount: '800.00',
      netAgreedFee: '8800.00',
      totalPayable: '5000.00',
      confirmedPaid: '2000.00',
      settlementWaivedAmount: '1000.00',
      paymentPlan: 'INSTALLMENT',
      method: 'UPI',
      status: 'CONFIRMED',
      reason: 'Partial settlement',
    })
    expect(out).not.toHaveProperty('email')
    expect(out).not.toHaveProperty('paymentReference')
    expect(out).not.toHaveProperty('paymentMode')
    expect(out).not.toHaveProperty('bankAccountNumber')
  })

  it('preserves policy config fields and nested arrays while redacting only sensitive nested keys', () => {
    const out = redactAuditMetaForWrite(
      {
        changedFields: ['lopDeductionMode', 'otMultiplier'],
        previousConfig: {
          workingDaysBasis: 'CALENDAR_DAYS',
          lopDeductionMode: 'BASIC',
          effectiveLopDivisor: '30',
          otMultiplier: '0.00',
          payrollCutoffDay: 25,
          regularisationWindowDays: 3,
          currency: 'INR',
          timezone: 'Asia/Kolkata',
        },
        newConfig: {
          workingDaysBasis: 'WORKING_DAYS',
          lopDeductionMode: 'GROSS',
          effectiveLopDivisor: '26',
          otMultiplier: '0.00',
          payrollCutoffDay: 25,
          regularisationWindowDays: 3,
          currency: 'INR',
          timezone: 'Asia/Kolkata',
        },
        fields: ['name', 'email', 'status'],
        trigger: 'background',
        ip: '203.0.113.10',
      },
      { action: 'PAYROLL_POLICY_SCHEDULE', entity: 'CompanyPayRuleVersion' }
    ) as Record<string, unknown>

    expect(out).toEqual({
      changedFields: ['lopDeductionMode', 'otMultiplier'],
      previousConfig: {
        workingDaysBasis: 'CALENDAR_DAYS',
        lopDeductionMode: 'BASIC',
        effectiveLopDivisor: '30',
        otMultiplier: '0.00',
        payrollCutoffDay: 25,
        regularisationWindowDays: 3,
        currency: 'INR',
        timezone: 'Asia/Kolkata',
      },
      newConfig: {
        workingDaysBasis: 'WORKING_DAYS',
        lopDeductionMode: 'GROSS',
        effectiveLopDivisor: '26',
        otMultiplier: '0.00',
        payrollCutoffDay: 25,
        regularisationWindowDays: 3,
        currency: 'INR',
        timezone: 'Asia/Kolkata',
      },
      fields: ['name', 'email', 'status'],
      trigger: 'background',
      ip: '203.0.113.10',
    })
  })

  it('safely handles cycles, deep nesting, bigint, Date, Decimal-like toJSON, undefined and functions', () => {
    const cyclic: Record<string, unknown> = { email: 'cycle@example.com', keep: 'ok' }
    cyclic.self = cyclic
    let deep: Record<string, unknown> = { leaf: 'value' }
    for (let i = 0; i < 15; i++) {
      deep = { child: deep, email: `deep${i}@example.com` }
    }

    const out = redactAuditMetaForWrite(
      {
        cyclic,
        deep,
        when: new Date('2026-01-02T03:04:05.000Z'),
        money: new Prisma.Decimal('123.45'),
        big: BigInt(42),
        list: ['ok', undefined, () => 'ignored'],
        fn: () => 'ignored',
        missing: undefined,
        symbols: [Symbol('ignored')],
      },
      { action: 'COMPANY_UPDATE', entity: 'Company' }
    ) as Record<string, unknown>

    expect(out.cyclic).toEqual({ keep: 'ok', self: '[Circular]' })
    expect(JSON.stringify(out.deep)).toContain('[Truncated]')
    expect(JSON.stringify(out.deep)).not.toContain('@example.com')
    expect(out.when).toBe('2026-01-02T03:04:05.000Z')
    expect(out.money).toBe('123.45')
    expect(out.big).toBe('42')
    expect(out.list).toEqual(['ok', null, null])
    expect(out).not.toHaveProperty('fn')
    expect(out).not.toHaveProperty('missing')
    expect(out.symbols).toEqual([null])
  })

  it('sanitizes free-text PII and credentials without destroying invoice numbers or amounts', () => {
    const text = redactAuditMetaString(
      'contact a@b.com or +91 98765 43210; PAN ABCDE1234F; password=hunter2; invoice SK/2026-27/000001 amount 4000.00'
    )
    expect(text).toContain('<redacted-email>')
    expect(text).toContain('<redacted-phone>')
    expect(text).toContain('<redacted-pan>')
    expect(text).toContain('password=<redacted>')
    expect(text).toContain('SK/2026-27/000001')
    expect(text).toContain('4000.00')
    expect(text).not.toContain('a@b.com')
    expect(text).not.toContain('98765 43210')
    expect(text).not.toContain('ABCDE1234F')
    expect(text).not.toContain('hunter2')
  })

  it('logAudit persists redacted metadata and keeps actorId, action, entity and entityId intact', async () => {
    const { client, create } = makeAuditClient()
    await logAudit(client, 'user_1', 'EMPLOYEE_SALARY_UPDATE', 'Employee', 'emp_1', {
      email: 'emp@example.com',
      password: 'secret',
      previousBase: '50000.00',
      newBase: '55000.00',
      salaryReductionConfirmed: false,
      reason: 'Annual revision',
      nested: { bankAccountNumber: '1234567890', keep: 1 },
    })

    expect(create).toHaveBeenCalledTimes(1)
    const data = create.mock.calls[0][0].data
    expect(data.userId).toBe('user_1')
    expect(data.action).toBe('EMPLOYEE_SALARY_UPDATE')
    expect(data.entity).toBe('Employee')
    expect(data.entityId).toBe('emp_1')

    const meta = JSON.parse(data.meta ?? '{}') as Record<string, unknown>
    expect(meta).toEqual({
      actorId: 'user_1',
      salaryReductionConfirmed: false,
      reason: 'Annual revision',
      nested: { keep: 1 },
    })
    expect(data.meta).not.toContain('emp@example.com')
    expect(data.meta).not.toContain('50000.00')
    expect(data.meta).not.toContain('55000.00')
    expect(data.meta).not.toContain('secret')
    expect(data.meta).not.toContain('1234567890')
  })

  it('logAudit safely persists malformed strings, JSON arrays and cyclic metadata', async () => {
    const { client, create } = makeAuditClient()

    await logAudit(client, 'user_1', 'COMPANY_UPDATE', 'Company', 'comp_1', 'password=hunter2 a@b.com')
    await logAudit(client, 'user_1', 'COMPANY_UPDATE', 'Company', 'comp_1', JSON.stringify([
      { email: 'array@example.com', keep: 'yes' },
    ]))
    const cyclic: Record<string, unknown> = { email: 'cycle@example.com', keep: 'yes' }
    cyclic.self = cyclic
    await logAudit(client, 'user_1', 'COMPANY_UPDATE', 'Company', 'comp_1', cyclic)

    expect(create).toHaveBeenCalledTimes(3)

    const malformed = JSON.parse(create.mock.calls[0][0].data.meta ?? '{}') as Record<string, unknown>
    expect(malformed.message).toContain('password=<redacted>')
    expect(String(malformed.message)).toContain('<redacted-email>')
    expect(String(malformed.message)).not.toContain('hunter2')
    expect(String(malformed.message)).not.toContain('a@b.com')

    const parsedArray = JSON.parse(create.mock.calls[1][0].data.meta ?? '{}') as {
      data: Array<Record<string, unknown>>
    }
    expect(parsedArray.data).toEqual([{ keep: 'yes' }])

    const parsedCyclic = JSON.parse(create.mock.calls[2][0].data.meta ?? '{}') as Record<string, unknown>
    expect(parsedCyclic).toEqual({
      actorId: 'user_1',
      keep: 'yes',
      self: { keep: 'yes', self: '[Circular]' },
    })
  })

  it('logAudit keeps metadata empty with actor snapshot when meta is absent', async () => {
    const { client, create } = makeAuditClient()
    await logAudit(client, 'user_1', 'COMPANY_UPDATE', 'Company', null)
    const meta = JSON.parse(create.mock.calls[0][0].data.meta ?? '{}') as Record<string, unknown>
    expect(meta).toEqual({ actorId: 'user_1' })
  })
})
