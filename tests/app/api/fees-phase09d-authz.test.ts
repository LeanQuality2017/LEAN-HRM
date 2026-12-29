import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let currentAuth = {
  userId: 'u-sa',
  name: 'Super Admin',
  role: 'SUPER_ADMIN',
  employeeId: null as string | null,
  tokenVersion: 1,
  administeredCompanyIds: null as string[] | null,
  employedCompanyIds: [] as string[],
}

let currentAdministeredIds: string[] = []
let currentInstituteCompanies: Array<{ id: string }> = []

const feePaymentCreate = vi.fn()
const feePaymentUpdate = vi.fn()
const feePaymentFindUnique = vi.fn()
const feePaymentFindMany = vi.fn()
const feePaymentCount = vi.fn().mockResolvedValue(0)
const studentFindUnique = vi.fn()
const courseFindUnique = vi.fn()
const transactionMock = vi.fn()

vi.mock('@/lib/api-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-auth')>('@/lib/api-auth')
  return {
    ...actual,
    requireAuth: vi.fn(async (roles?: string[]) => {
      if (roles && !roles.includes(currentAuth.role)) {
        throw new actual.ApiError(403, 'Forbidden')
      }
      return currentAuth
    }),
    getScopedCompanyIds: vi.fn(async () => currentAuth.administeredCompanyIds),
    getAdministeredCompanyIds: vi.fn(async () => currentAuth.administeredCompanyIds),
  }
})

vi.mock('@/lib/db', () => ({
  db: {
    userCompanyScope: {
      findMany: vi.fn(async () => currentAdministeredIds.map((companyId) => ({ companyId }))),
    },
    company: {
      findMany: vi.fn(async () => currentInstituteCompanies),
    },
    feePayment: {
      create: (...args: unknown[]) => feePaymentCreate(...args),
      update: (...args: unknown[]) => feePaymentUpdate(...args),
      findUnique: (...args: unknown[]) => feePaymentFindUnique(...args),
      findMany: (...args: unknown[]) => feePaymentFindMany(...args),
      count: (...args: unknown[]) => feePaymentCount(...args),
    },
    student: {
      findUnique: (...args: unknown[]) => studentFindUnique(...args),
    },
    course: {
      findUnique: (...args: unknown[]) => courseFindUnique(...args),
    },
    $transaction: (...args: unknown[]) => transactionMock(...args),
  },
}))

import { GET as feesGET, POST as feesPOST, PATCH as feesPATCH } from '@/app/api/fees/route'
import { POST as feesChequePOST } from '@/app/api/fees/[id]/cheque/route'
import { POST as feesRefundPOST } from '@/app/api/fees/refund/route'
import { POST as feesVoidPOST } from '@/app/api/fees/[id]/void/route'

function jsonReq(url: string, method: string, body: Record<string, unknown> = {}) {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('Phase 09D fee authorization and refund disablement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('ENABLE_INSTITUTE', 'true')
    currentAuth = {
      userId: 'u-hr-ybw',
      name: 'YBW HR',
      role: 'HR',
      employeeId: 'emp-hr',
      tokenVersion: 1,
      administeredCompanyIds: ['comp_ybw'],
      employedCompanyIds: ['comp_ybw'],
    }
    currentAdministeredIds = ['comp_ybw']
    currentInstituteCompanies = [{ id: 'comp_ybw' }]
    feePaymentFindMany.mockResolvedValue([])
    feePaymentFindUnique.mockResolvedValue({
      id: 'fp_ybw',
      companyId: 'comp_ybw',
      studentId: 'stu_ybw',
      courseId: 'crs_ybw',
      kind: 'PAYMENT',
      method: 'CHEQUE',
      status: 'PENDING',
      amount: '1000.00',
      invoiceNo: 'YBW/2026-27/000001',
    })
    feePaymentUpdate.mockResolvedValue({
      id: 'fp_ybw',
      companyId: 'comp_ybw',
      studentId: 'stu_ybw',
      courseId: 'crs_ybw',
      kind: 'PAYMENT',
      method: 'CHEQUE',
      status: 'CONFIRMED',
      amount: '1000.00',
      invoiceNo: 'YBW/2026-27/000001',
      note: 'Updated note',
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('denies HR and EMPLOYEE from collecting fees and leaves DB unchanged', async () => {
    for (const role of ['HR', 'EMPLOYEE'] as const) {
      currentAuth = { ...currentAuth, role }
      const res = await feesPOST(
        jsonReq('http://localhost:3001/api/fees', 'POST', {
          studentId: 'stu_ybw',
          courseId: 'crs_ybw',
          amount: '1000.00',
          method: 'CASH',
        })
      )
      expect(res.status).toBe(403)
    }
    expect(feePaymentCreate).not.toHaveBeenCalled()
    expect(transactionMock).not.toHaveBeenCalled()
  })

  it('denies HR and EMPLOYEE from clearing or bouncing cheques and leaves DB unchanged', async () => {
    for (const role of ['HR', 'EMPLOYEE'] as const) {
      currentAuth = { ...currentAuth, role }
      const clearRes = await feesChequePOST(
        jsonReq('http://localhost:3001/api/fees/fp_ybw/cheque', 'POST', { action: 'CLEAR' }),
        { params: Promise.resolve({ id: 'fp_ybw' }) }
      )
      const bounceRes = await feesChequePOST(
        jsonReq('http://localhost:3001/api/fees/fp_ybw/cheque', 'POST', { action: 'BOUNCE' }),
        { params: Promise.resolve({ id: 'fp_ybw' }) }
      )
      expect(clearRes.status).toBe(403)
      expect(bounceRes.status).toBe(403)
    }
    expect(feePaymentUpdate).not.toHaveBeenCalled()
    expect(transactionMock).not.toHaveBeenCalled()
  })

  it('denies out-of-scope COMPANY_ADMIN from collecting or settling another institute fee', async () => {
    currentAuth = {
      ...currentAuth,
      role: 'COMPANY_ADMIN',
      administeredCompanyIds: ['comp_ybw'],
      employedCompanyIds: ['comp_ybw'],
    }
    studentFindUnique.mockResolvedValue({
      id: 'stu_other',
      companyId: 'comp_other',
      archivedAt: null,
      status: 'ENROLLED',
    })
    const postRes = await feesPOST(
      jsonReq('http://localhost:3001/api/fees', 'POST', {
        studentId: 'stu_other',
        courseId: 'crs_other',
        amount: '1000.00',
        method: 'CASH',
      })
    )
    expect(postRes.status).toBe(400)
    expect(transactionMock).not.toHaveBeenCalled()

    feePaymentFindUnique.mockResolvedValue({
      id: 'fp_other',
      companyId: 'comp_other',
      kind: 'PAYMENT',
      method: 'CHEQUE',
      status: 'PENDING',
      amount: '1000.00',
      invoiceNo: 'OTH/2026-27/000001',
    })
    const chequeRes = await feesChequePOST(
      jsonReq('http://localhost:3001/api/fees/fp_other/cheque', 'POST', { action: 'CLEAR' }),
      { params: Promise.resolve({ id: 'fp_other' }) }
    )
    expect(chequeRes.status).toBe(404)
    expect(transactionMock).not.toHaveBeenCalled()
  })

  it('blocks new refunds for every role including SUPER_ADMIN and leaves DB unchanged', async () => {
    for (const role of ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] as const) {
      currentAuth = {
        ...currentAuth,
        role,
        administeredCompanyIds: role === 'SUPER_ADMIN' ? null : ['comp_ybw'],
      }
      const res = await feesRefundPOST(
        jsonReq('http://localhost:3001/api/fees/refund', 'POST', {
          paymentId: 'fp_ybw',
          amount: '500.00',
          method: 'CASH',
          reason: 'Refund attempt must be rejected',
        })
      )
      expect(res.status).toBe(403)
    }
    expect(feePaymentCreate).not.toHaveBeenCalled()
    expect(transactionMock).not.toHaveBeenCalled()
  })

  it('allows scoped HR read-only access while denying HR PATCH and restricting void to SUPER_ADMIN', async () => {
    feePaymentCount.mockResolvedValue(0)
    currentAuth = { ...currentAuth, role: 'HR' }
    const getRes = await feesGET(new Request('http://localhost:3001/api/fees'))
    expect(getRes.status).toBe(200)
    const getJson = await getRes.json()
    expect(getJson.total).toBe(0)

    const hrPatchRes = await feesPATCH(
      jsonReq('http://localhost:3001/api/fees?id=fp_ybw', 'PATCH', { note: 'HR cannot edit' })
    )
    expect(hrPatchRes.status).toBe(403)

    const hrVoidRes = await feesVoidPOST(
      jsonReq('http://localhost:3001/api/fees/fp_ybw/void', 'POST', {
        reason: 'HR cannot void fee records',
      }),
      { params: Promise.resolve({ id: 'fp_ybw' }) }
    )
    expect(hrVoidRes.status).toBe(403)

    currentAuth = { ...currentAuth, role: 'COMPANY_ADMIN' }
    const caPatchRes = await feesPATCH(
      jsonReq('http://localhost:3001/api/fees?id=fp_ybw', 'PATCH', { note: 'Updated note' })
    )
    expect(caPatchRes.status).toBe(200)

    const caVoidRes = await feesVoidPOST(
      jsonReq('http://localhost:3001/api/fees/fp_ybw/void', 'POST', {
        reason: 'Company admin cannot void fee records',
      }),
      { params: Promise.resolve({ id: 'fp_ybw' }) }
    )
    expect(caVoidRes.status).toBe(403)
  })
})
