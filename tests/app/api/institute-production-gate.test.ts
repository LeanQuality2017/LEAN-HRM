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
    student: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        where.id === 'stu_ybw'
          ? {
              id: 'stu_ybw',
              companyId: 'comp_ybw',
              code: 'STU-0001',
              name: 'YBW Student',
              enrollments: [],
              payments: [],
            }
          : where.id === 'stu_other'
            ? {
                id: 'stu_other',
                companyId: 'comp_other_inst',
                code: 'STU-0002',
                name: 'Other Student',
                enrollments: [],
                payments: [],
              }
            : null
      ),
    },
    course: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    batch: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    feePayment: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    assessment: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    placement: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
    },
  },
}))

import { GET as studentsGET, POST as studentsPOST, PATCH as studentsPATCH, DELETE as studentsDELETE } from '@/app/api/students/route'
import { GET as coursesGET, POST as coursesPOST, PATCH as coursesPATCH, DELETE as coursesDELETE } from '@/app/api/courses/route'
import { GET as batchesGET, POST as batchesPOST, PATCH as batchesPATCH, DELETE as batchesDELETE } from '@/app/api/batches/route'
import { POST as enrollPOST } from '@/app/api/enroll/route'
import { GET as assessmentsGET, POST as assessmentsPOST, PATCH as assessmentsPATCH, DELETE as assessmentsDELETE } from '@/app/api/assessments/route'
import { GET as placementsGET, POST as placementsPOST, PATCH as placementsPATCH, DELETE as placementsDELETE } from '@/app/api/placements/route'
import { GET as feesGET, POST as feesPOST, PATCH as feesPATCH, DELETE as feesDELETE } from '@/app/api/fees/route'
import { POST as feesRefundPOST } from '@/app/api/fees/refund/route'
import { POST as feesChequePOST } from '@/app/api/fees/[id]/cheque/route'
import { POST as feesVoidPOST } from '@/app/api/fees/[id]/void/route'
import { GET as exportGET } from '@/app/api/export/[type]/route'
import { GET as documentsGET } from '@/app/api/documents/route'
import { POST as documentsPresignPOST } from '@/app/api/documents/presign/route'
import { assertDocumentReadable } from '@/lib/documents/access'
import { checkPageAccess } from '@/lib/page-guard'
import { getVisibleNavItems, isInstituteModuleVisible } from '@/lib/nav'

describe('Institute production enablement gate and scope', () => {
  beforeEach(() => {
    currentAuth = {
      userId: 'u-sa',
      name: 'Super Admin',
      role: 'SUPER_ADMIN',
      employeeId: null,
      tokenVersion: 1,
      administeredCompanyIds: null,
      employedCompanyIds: [],
    }
    currentAdministeredIds = []
    currentInstituteCompanies = []
    vi.stubEnv('NODE_ENV', 'production')
    delete process.env.ENABLE_INSTITUTE
    delete process.env.ENABLE_PAYROLL
    delete process.env.ENABLE_DEMO_MODULES
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('fails closed on all Institute pages, APIs, exports, and student documents when ENABLE_INSTITUTE is unset in production', async () => {
    vi.stubEnv('ENABLE_DEMO_MODULES', 'true')
    vi.stubEnv('ENABLE_PAYROLL', 'true')

    for (const path of [
      '/institute',
      '/institute/students',
      '/institute/courses',
      '/institute/fees',
      '/institute/assessments',
      '/institute/placements',
    ]) {
      expect(checkPageAccess('SUPER_ADMIN', path)).toBe('/dashboard')
      expect(checkPageAccess('COMPANY_ADMIN', path)).toBe('/dashboard')
      expect(checkPageAccess('HR', path)).toBe('/dashboard')
    }

    expect(isInstituteModuleVisible('SUPER_ADMIN', [{ type: 'INSTITUTE' }], false)).toBe(false)

    const jsonReq = (url: string, method: string, body: Record<string, unknown> = {}) =>
      new Request(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

    const calls = [
      studentsGET(new Request('http://localhost:3001/api/students')),
      studentsPOST(jsonReq('http://localhost:3001/api/students', 'POST', { name: 'A' })),
      studentsPATCH(jsonReq('http://localhost:3001/api/students?id=s1', 'PATCH', { name: 'A' })),
      studentsDELETE(new Request('http://localhost:3001/api/students?id=s1', { method: 'DELETE' })),
      coursesGET(new Request('http://localhost:3001/api/courses')),
      coursesPOST(jsonReq('http://localhost:3001/api/courses', 'POST', { name: 'C', code: 'C1', fee: 1000 })),
      coursesPATCH(jsonReq('http://localhost:3001/api/courses?id=c1', 'PATCH', { name: 'C' })),
      coursesDELETE(new Request('http://localhost:3001/api/courses?id=c1', { method: 'DELETE' })),
      batchesGET(new Request('http://localhost:3001/api/batches')),
      batchesPOST(jsonReq('http://localhost:3001/api/batches', 'POST', { courseId: 'c1', name: 'B1', startDate: '2026-12-01' })),
      batchesPATCH(jsonReq('http://localhost:3001/api/batches?id=b1', 'PATCH', { name: 'B1' })),
      batchesDELETE(new Request('http://localhost:3001/api/batches?id=b1', { method: 'DELETE' })),
      enrollPOST(jsonReq('http://localhost:3001/api/enroll', 'POST', { studentId: 's1', batchId: 'b1' })),
      assessmentsGET(new Request('http://localhost:3001/api/assessments')),
      assessmentsPOST(jsonReq('http://localhost:3001/api/assessments', 'POST', { batchId: 'b1', title: 'T1', date: '2026-12-01' })),
      assessmentsPATCH(jsonReq('http://localhost:3001/api/assessments?id=a1', 'PATCH', { results: [] })),
      assessmentsDELETE(new Request('http://localhost:3001/api/assessments?id=a1', { method: 'DELETE' })),
      placementsGET(new Request('http://localhost:3001/api/placements')),
      placementsPOST(jsonReq('http://localhost:3001/api/placements', 'POST', { studentId: 's1', companyName: 'Acme', role: 'Dev' })),
      placementsPATCH(jsonReq('http://localhost:3001/api/placements?id=p1', 'PATCH', { role: 'Dev' })),
      placementsDELETE(new Request('http://localhost:3001/api/placements?id=p1', { method: 'DELETE' })),
      feesGET(new Request('http://localhost:3001/api/fees')),
      feesPOST(jsonReq('http://localhost:3001/api/fees', 'POST', { studentId: 's1', courseId: 'c1', amount: 100 })),
      feesPATCH(jsonReq('http://localhost:3001/api/fees?id=f1', 'PATCH', { note: 'n' })),
      feesDELETE(new Request('http://localhost:3001/api/fees', { method: 'DELETE' })),
      feesRefundPOST(jsonReq('http://localhost:3001/api/fees/refund', 'POST', { paymentId: 'f1', amount: 50 })),
      feesChequePOST(jsonReq('http://localhost:3001/api/fees/f1/cheque', 'POST', { action: 'CLEAR' }), {
        params: Promise.resolve({ id: 'f1' }),
      }),
      feesVoidPOST(jsonReq('http://localhost:3001/api/fees/f1/void', 'POST', { reason: 'Duplicate entry' }), {
        params: Promise.resolve({ id: 'f1' }),
      }),
      exportGET(new Request('http://localhost:3001/api/export/students'), {
        params: Promise.resolve({ type: 'students' }),
      }),
      exportGET(new Request('http://localhost:3001/api/export/fees?from=2026-01-01&to=2026-12-31'), {
        params: Promise.resolve({ type: 'fees' }),
      }),
      documentsGET(new Request('http://localhost:3001/api/documents?ownerType=STUDENT&ownerId=stu_ybw')),
      documentsPresignPOST(
        jsonReq('http://localhost:3001/api/documents/presign', 'POST', {
          ownerType: 'STUDENT',
          ownerId: 'stu_ybw',
          type: 'ID_PROOF',
          fileName: 'id.pdf',
          mime: 'application/pdf',
          size: 1024,
        })
      ),
    ]

    const responses = await Promise.all(calls)
    for (const res of responses) {
      expect(res.status).toBe(403)
    }

    await expect(
      assertDocumentReadable(currentAuth, { ownerType: 'STUDENT', ownerId: 'stu_ybw' })
    ).rejects.toMatchObject({ status: 403 })
  })

  it('allows assigned Institute HR in-scope access and denies out-of-scope companies and unauthorized roles when ENABLE_INSTITUTE=true', async () => {
    vi.stubEnv('ENABLE_INSTITUTE', 'true')

    // Assigned Institute HR (YBW)
    currentAuth = {
      userId: 'u-hr-ybw',
      name: 'Yamuna HR',
      role: 'HR',
      employeeId: 'e-hr-ybw',
      tokenVersion: 1,
      administeredCompanyIds: ['comp_ybw'],
      employedCompanyIds: ['comp_ybw'],
    }
    currentAdministeredIds = ['comp_ybw']
    currentInstituteCompanies = [{ id: 'comp_ybw' }]

    expect(checkPageAccess('HR', '/institute/students')).toBeNull()
    expect(isInstituteModuleVisible('HR', [{ type: 'INSTITUTE' }], true)).toBe(true)

    const inScopeStudent = await studentsGET(new Request('http://localhost:3001/api/students?id=stu_ybw'))
    expect(inScopeStudent.status).toBe(200)

    const outOfScopeStudent = await studentsGET(new Request('http://localhost:3001/api/students?id=stu_other'))
    expect(outOfScopeStudent.status).toBe(404)

    // Non-Institute HR (LQS only) -> 403 on all Institute APIs, nav hidden
    currentAuth = {
      userId: 'u-hr-lqs',
      name: 'Alpha HR',
      role: 'HR',
      employeeId: 'e-hr-lqs',
      tokenVersion: 1,
      administeredCompanyIds: ['comp_lqs'],
      employedCompanyIds: ['comp_lqs'],
    }
    currentAdministeredIds = ['comp_lqs']
    currentInstituteCompanies = []

    expect(isInstituteModuleVisible('HR', [{ type: 'NORMAL' }], true)).toBe(false)
    expect((await studentsGET(new Request('http://localhost:3001/api/students'))).status).toBe(403)
    expect((await coursesGET(new Request('http://localhost:3001/api/courses'))).status).toBe(403)
    expect((await feesGET(new Request('http://localhost:3001/api/fees'))).status).toBe(403)

    // MANAGER, EMPLOYEE -> denied
    for (const role of ['MANAGER', 'EMPLOYEE'] as const) {
      currentAuth = {
        userId: `u-${role.toLowerCase()}`,
        name: role,
        role,
        employeeId: `e-${role.toLowerCase()}`,
        tokenVersion: 1,
        administeredCompanyIds: [],
        employedCompanyIds: [],
      }
      expect(checkPageAccess(role, '/institute/students')).toBe(role === 'MANAGER' ? '/login' : '/dashboard')
      const visible = getVisibleNavItems(role, {
        institute: isInstituteModuleVisible(role, [{ type: 'INSTITUTE' }], true),
      })
      expect(visible.some((i) => i.href?.startsWith('/institute'))).toBe(false)
      expect((await coursesGET(new Request('http://localhost:3001/api/courses'))).status).toBe(403)
      expect((await batchesGET(new Request('http://localhost:3001/api/batches'))).status).toBe(403)
      expect((await feesGET(new Request('http://localhost:3001/api/fees'))).status).toBe(403)
      expect((await assessmentsGET(new Request('http://localhost:3001/api/assessments'))).status).toBe(403)
      expect((await placementsGET(new Request('http://localhost:3001/api/placements'))).status).toBe(403)
    }

    // Legacy STUDENT role string -> redirected to /login and 403 on all institute APIs
    expect(checkPageAccess('STUDENT', '/institute/students')).toBe('/login')
    currentAuth = {
      userId: 'u-legacy-student',
      name: 'Legacy Student',
      role: 'STUDENT',
      employeeId: null,
      tokenVersion: 1,
      administeredCompanyIds: [],
      employedCompanyIds: [],
    }
    expect((await studentsGET(new Request('http://localhost:3001/api/students'))).status).toBe(403)
  })
})
