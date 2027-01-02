import { describe, expect, it } from 'vitest'
import {
  buildSettlementEmployeeOptions,
  resolveEmployeeOptionForCompany,
  type SettlementEmployeeSource,
} from '@/lib/settlement/case-options'

const tzMap = new Map<string, string>([
  ['lqs', 'Asia/Kolkata'],
  ['lke', 'Asia/Kolkata'],
  ['ybw', 'America/New_York'],
])

describe('buildSettlementEmployeeOptions (OPT-04B.2)', () => {
  it('resolves distinct exit dates and joinedAt across three companies without leaking global exitDate onto active assignments', () => {
    const employees: SettlementEmployeeSource[] = [
      {
        id: 'emp_3co',
        employeeCode: 'SH001',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        // Suppose global exitDate was set historically while YBW is still active and un-ended
        exitDate: new Date('2026-10-25T00:00:00.000Z'),
        user: { name: 'Shared Three Co' },
        assignments: [
          {
            companyId: 'lqs',
            isActive: false,
            joinedAt: new Date('2025-01-01T00:00:00.000Z'),
            endedAt: new Date('2026-09-15T00:00:00.000Z'),
          },
          {
            companyId: 'lke',
            isActive: true,
            joinedAt: new Date('2025-06-01T00:00:00.000Z'),
            endedAt: new Date('2026-10-25T00:00:00.000Z'),
          },
          {
            companyId: 'ybw',
            isActive: true,
            joinedAt: new Date('2026-02-01T10:00:00.000Z'),
            endedAt: null,
          },
        ],
      },
    ]

    const [opt] = buildSettlementEmployeeOptions(employees, {
      companyFilterIds: null,
      companyTimezoneById: tzMap,
    })

    expect(opt.companyIds).toEqual(['lqs', 'lke', 'ybw'])
    expect(resolveEmployeeOptionForCompany(opt, 'lqs')).toEqual({
      companyId: 'lqs',
      joinedAt: '2025-01-01',
      recordedExitDate: '2026-09-15',
      isHistorical: true,
      policyKind: 'LOCKED_ASSIGNMENT',
      conflictMessage: null,
    })
    expect(resolveEmployeeOptionForCompany(opt, 'lke')).toEqual({
      companyId: 'lke',
      joinedAt: '2025-06-01',
      recordedExitDate: '2026-10-25',
      isHistorical: true,
      policyKind: 'LOCKED_ASSIGNMENT',
      conflictMessage: null,
    })
    // YBW has no endedAt and is active while global exitDate matches LKE -> EDITABLE (null)
    expect(resolveEmployeeOptionForCompany(opt, 'ybw')).toEqual({
      companyId: 'ybw',
      joinedAt: '2026-02-01',
      recordedExitDate: null,
      isHistorical: false,
      policyKind: 'EDITABLE',
      conflictMessage: null,
    })
  })

  it('preserves historical company-specific exit dates after complete exit', () => {
    const employees: SettlementEmployeeSource[] = [
      {
        id: 'emp_full_exit',
        employeeCode: 'EX001',
        status: 'INACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        exitDate: new Date('2026-10-25T00:00:00.000Z'),
        user: { name: 'Exited Shared' },
        assignments: [
          {
            companyId: 'lqs',
            isActive: false,
            joinedAt: new Date('2025-01-01T00:00:00.000Z'),
            endedAt: new Date('2026-09-15T00:00:00.000Z'),
          },
          {
            companyId: 'lke',
            isActive: false,
            joinedAt: new Date('2025-01-01T00:00:00.000Z'),
            endedAt: new Date('2026-10-25T00:00:00.000Z'),
          },
        ],
      },
    ]

    const [opt] = buildSettlementEmployeeOptions(employees, {
      companyFilterIds: ['lqs'],
      companyTimezoneById: tzMap,
    })

    // HR scoped to LQS must see ONLY LQS and its own exit date (2026-09-15, NOT global 2026-10-25)
    expect(opt.companyIds).toEqual(['lqs'])
    expect(opt.assignments).toEqual([
      {
        companyId: 'lqs',
        joinedAt: '2025-01-01',
        recordedExitDate: '2026-09-15',
        isHistorical: true,
        policyKind: 'LOCKED_ASSIGNMENT',
        conflictMessage: null,
      },
    ])
    expect(resolveEmployeeOptionForCompany(opt, 'lke')).toBeNull()
  })

  it('prevents global exitDate from locking an active un-ended assignment when another out-of-scope company is still active', () => {
    const employees: SettlementEmployeeSource[] = [
      {
        id: 'emp_scoped',
        employeeCode: 'SC001',
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        exitDate: new Date('2026-10-25T00:00:00.000Z'),
        user: { name: 'Scoped Active' },
        assignments: [
          {
            companyId: 'lqs',
            isActive: true,
            joinedAt: new Date('2025-01-01T00:00:00.000Z'),
            endedAt: null,
          },
          {
            companyId: 'lke',
            isActive: true,
            joinedAt: new Date('2025-01-01T00:00:00.000Z'),
            endedAt: null,
          },
        ],
      },
    ]

    const [opt] = buildSettlementEmployeeOptions(employees, {
      companyFilterIds: ['lqs'],
      companyTimezoneById: tzMap,
    })

    expect(opt.companyIds).toEqual(['lqs'])
    expect(opt.assignments[0].recordedExitDate).toBeNull()
    expect(opt.assignments[0].isHistorical).toBe(false)
    expect(opt.assignments[0].policyKind).toBe('EDITABLE')
  })

  it('preserves single-company legacy global exitDate locking and omits employees outside scope', () => {
    const employees: SettlementEmployeeSource[] = [
      {
        id: 'emp_legacy',
        employeeCode: 'LG001',
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        exitDate: new Date('2026-09-10T00:00:00.000Z'),
        user: { name: 'Legacy Exit' },
        assignments: [
          {
            companyId: 'lqs',
            isActive: true,
            joinedAt: null,
            endedAt: null,
          },
        ],
      },
      {
        id: 'emp_other_only',
        employeeCode: 'OT001',
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        exitDate: null,
        user: { name: 'Other Only' },
        assignments: [
          {
            companyId: 'lke',
            isActive: true,
            joinedAt: null,
            endedAt: null,
          },
        ],
      },
    ]

    const opts = buildSettlementEmployeeOptions(employees, {
      companyFilterIds: ['lqs'],
      companyTimezoneById: tzMap,
    })

    expect(opts).toHaveLength(1)
    expect(opts[0].id).toBe('emp_legacy')
    expect(opts[0].assignments[0]).toEqual({
      companyId: 'lqs',
      joinedAt: '2025-01-01',
      recordedExitDate: '2026-09-10',
      isHistorical: false,
      policyKind: 'LOCKED_GLOBAL_LEGACY',
      conflictMessage: null,
    })
  })

  it('flags unexplained global exitDate or authoritative completed exit as CONFLICT_REQUIRES_REVIEW', () => {
    const employees: SettlementEmployeeSource[] = [
      {
        id: 'emp_unexplained',
        employeeCode: 'UX001',
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        exitDate: new Date('2026-12-01T00:00:00.000Z'),
        user: { name: 'Unexplained' },
        assignments: [
          {
            companyId: 'lqs',
            isActive: false,
            joinedAt: new Date('2025-01-01T00:00:00.000Z'),
            endedAt: new Date('2026-09-15T00:00:00.000Z'),
          },
          {
            companyId: 'ybw',
            isActive: true,
            joinedAt: new Date('2025-01-01T00:00:00.000Z'),
            endedAt: null,
          },
        ],
      },
    ]

    const [opt] = buildSettlementEmployeeOptions(employees, {
      companyFilterIds: ['ybw'],
      companyTimezoneById: new Map([['ybw', 'Asia/Kolkata']]),
    })
    expect(opt.assignments[0].policyKind).toBe('CONFLICT_REQUIRES_REVIEW')
    expect(opt.assignments[0].recordedExitDate).toBe('2026-12-01')
    expect(opt.assignments[0].conflictMessage).toContain('2026-12-01')
  })
})
