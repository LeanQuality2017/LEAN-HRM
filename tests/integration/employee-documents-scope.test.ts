import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

let currentAuthUser = {
  id: '',
  role: 'HR',
  employeeId: null as string | null,
  tokenVersion: 0,
}

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { GET as listDocumentsGET } from '@/app/api/documents/route'
import { POST as presignDocumentPOST } from '@/app/api/documents/presign/route'

describe('Employee Documents Tenant & Role Scope Integration Tests (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `ed_comp_a_${suffix}`
  const compBId = `ed_comp_b_${suffix}`
  const hrAUserId = `ed_hr_a_${suffix}`
  const cadminAUserId = `ed_ca_a_${suffix}`
  const empAUserId = `ed_emp_a_u_${suffix}`
  const empBUserId = `ed_emp_b_u_${suffix}`
  const empAId = `ed_emp_a_${suffix}`
  const empBId = `ed_emp_b_${suffix}`
  const createdDocIds: string[] = []

  const origS3Key = process.env.S3_ACCESS_KEY_ID
  const origS3Secret = process.env.S3_SECRET_ACCESS_KEY

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    // Ensure simulated test-safe storage (never connect to production S3)
    delete process.env.S3_ACCESS_KEY_ID
    delete process.env.S3_SECRET_ACCESS_KEY

    await db.company.createMany({
      data: [
        { id: compAId, name: `Doc Co A ${suffix}`, code: `DCA_${suffix}`, type: 'NORMAL', isActive: true },
        { id: compBId, name: `Doc Co B ${suffix}`, code: `DCB_${suffix}`, type: 'NORMAL', isActive: true },
      ],
    })

    await db.user.createMany({
      data: [
        { id: hrAUserId, email: `hr_a_${suffix}@ed.test`, name: 'HR A', role: 'HR', passwordHash: 'x', isActive: true },
        { id: cadminAUserId, email: `ca_a_${suffix}@ed.test`, name: 'CA A', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: empAUserId, email: `emp_a_${suffix}@ed.test`, name: 'Emp A', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: empBUserId, email: `emp_b_${suffix}@ed.test`, name: 'Emp B', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: hrAUserId, companyId: compAId },
        { userId: cadminAUserId, companyId: compAId },
      ],
    })

    await db.employee.createMany({
      data: [
        {
          id: empAId,
          userId: empAUserId,
          employeeCode: `ED-EA-${suffix}`,
          designation: 'Staff',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
        {
          id: empBId,
          userId: empBUserId,
          employeeCode: `ED-EB-${suffix}`,
          designation: 'Staff',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empAId, companyId: compAId, isPrimary: true },
        { employeeId: empBId, companyId: compBId, isPrimary: true },
      ],
    })
  })

  beforeEach(() => {
    delete process.env.S3_ACCESS_KEY_ID
    delete process.env.S3_SECRET_ACCESS_KEY
  })

  afterAll(async () => {
    if (origS3Key !== undefined) process.env.S3_ACCESS_KEY_ID = origS3Key
    if (origS3Secret !== undefined) process.env.S3_SECRET_ACCESS_KEY = origS3Secret

    if (createdDocIds.length > 0) {
      await db.document.deleteMany({ where: { id: { in: createdDocIds } } })
    }
    await db.auditLog.deleteMany({
      where: { userId: { in: [hrAUserId, cadminAUserId, empAUserId, empBUserId] } },
    })
    await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: [empAId, empBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [empAId, empBId] } } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: [hrAUserId, cadminAUserId] } } })
    await db.user.deleteMany({ where: { id: { in: [hrAUserId, cadminAUserId, empAUserId, empBUserId] } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
  })

  it('allows HR of Company A to upload (presign) and list documents for in-scope employee A using simulated storage', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null, tokenVersion: 0 }

    const presignReq = new Request('http://localhost:3001/api/documents/presign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerType: 'EMPLOYEE',
        ownerId: empAId,
        type: 'ID_PROOF',
        mime: 'application/pdf',
        size: 4096,
        fileName: 'pan_card.pdf',
      }),
    })
    const presignRes = await presignDocumentPOST(presignReq)
    expect(presignRes.status).toBe(200)
    const presignJson = await presignRes.json()
    expect(presignJson.ok).toBe(true)
    expect(presignJson.data.uploadUrl).toContain('mock=true')
    expect(presignJson.data.document.fileName).toBe('pan_card.pdf')
    createdDocIds.push(presignJson.data.document.id)

    const listReq = new Request(
      `http://localhost:3001/api/documents?ownerType=EMPLOYEE&ownerId=${empAId}`
    )
    const listRes = await listDocumentsGET(listReq)
    expect(listRes.status).toBe(200)
    const listJson = await listRes.json()
    expect(listJson.ok).toBe(true)
    expect(listJson.data.some((d: { id: string }) => d.id === presignJson.data.document.id)).toBe(true)
  })

  it('blocks HR of Company A from uploading or listing documents for out-of-scope employee B', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null, tokenVersion: 0 }

    const beforeCount = await db.document.count({ where: { ownerType: 'EMPLOYEE', ownerId: empBId } })

    const presignReq = new Request('http://localhost:3001/api/documents/presign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerType: 'EMPLOYEE',
        ownerId: empBId,
        type: 'CONTRACT',
        mime: 'application/pdf',
        size: 2048,
        fileName: 'secret.pdf',
      }),
    })
    const presignRes = await presignDocumentPOST(presignReq)
    expect(presignRes.status).toBe(403)

    const listReq = new Request(
      `http://localhost:3001/api/documents?ownerType=EMPLOYEE&ownerId=${empBId}`
    )
    const listRes = await listDocumentsGET(listReq)
    expect(listRes.status).toBe(403)

    const afterCount = await db.document.count({ where: { ownerType: 'EMPLOYEE', ownerId: empBId } })
    expect(afterCount).toBe(beforeCount)
  })

  it('allows COMPANY_ADMIN of Company A for employee A and blocks for employee B', async () => {
    currentAuthUser = { id: cadminAUserId, role: 'COMPANY_ADMIN', employeeId: null, tokenVersion: 0 }

    const okList = await listDocumentsGET(
      new Request(`http://localhost:3001/api/documents?ownerType=EMPLOYEE&ownerId=${empAId}`)
    )
    expect(okList.status).toBe(200)

    const deniedList = await listDocumentsGET(
      new Request(`http://localhost:3001/api/documents?ownerType=EMPLOYEE&ownerId=${empBId}`)
    )
    expect(deniedList.status).toBe(403)
  })

  it('allows EMPLOYEE A to list and upload only their own documents and blocks access to EMPLOYEE B', async () => {
    currentAuthUser = { id: empAUserId, role: 'EMPLOYEE', employeeId: empAId, tokenVersion: 0 }

    const selfPresign = await presignDocumentPOST(
      new Request('http://localhost:3001/api/documents/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerType: 'EMPLOYEE',
          ownerId: empAId,
          type: 'RESUME',
          mime: 'application/pdf',
          size: 1024,
          fileName: 'my_resume.pdf',
        }),
      })
    )
    expect(selfPresign.status).toBe(200)
    const selfJson = await selfPresign.json()
    createdDocIds.push(selfJson.data.document.id)

    const selfList = await listDocumentsGET(
      new Request(`http://localhost:3001/api/documents?ownerType=EMPLOYEE&ownerId=${empAId}`)
    )
    expect(selfList.status).toBe(200)

    const otherPresign = await presignDocumentPOST(
      new Request('http://localhost:3001/api/documents/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerType: 'EMPLOYEE',
          ownerId: empBId,
          type: 'RESUME',
          mime: 'application/pdf',
          size: 1024,
          fileName: 'other.pdf',
        }),
      })
    )
    expect(otherPresign.status).toBe(403)

    const otherList = await listDocumentsGET(
      new Request(`http://localhost:3001/api/documents?ownerType=EMPLOYEE&ownerId=${empBId}`)
    )
    expect(otherList.status).toBe(403)
  })

  it('denies AUDIT and unknown ownerType queries for EMPLOYEE and blocks HR presign/expiring for inactive assignments', async () => {
    currentAuthUser = { id: empAUserId, role: 'EMPLOYEE', employeeId: empAId, tokenVersion: 0 }

    const auditList = await listDocumentsGET(
      new Request('http://localhost:3001/api/documents?ownerType=AUDIT&ownerId=some_audit_id')
    )
    expect(auditList.status).toBe(403)

    const unknownList = await listDocumentsGET(
      new Request('http://localhost:3001/api/documents?ownerType=UNKNOWN_ENTITY&ownerId=some_id')
    )
    expect(unknownList.status).toBe(400)

    // Temporarily add an inactive Company A assignment to empB and an expiring document
    const inactiveAssign = await db.employeeCompanyAssignment.create({
      data: { employeeId: empBId, companyId: compAId, isPrimary: false, isActive: false },
    })
    const expiringDoc = await db.document.create({
      data: {
        ownerType: 'EMPLOYEE',
        ownerId: empBId,
        type: 'CONTRACT',
        fileKey: `employees/${empBId}/contract/inactive-${suffix}.pdf`,
        fileName: 'inactive.pdf',
        mime: 'application/pdf',
        size: 1024,
        uploadedBy: empBUserId,
        expiryDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    })
    createdDocIds.push(expiringDoc.id)

    try {
      currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null, tokenVersion: 0 }
      const presignInactive = await presignDocumentPOST(
        new Request('http://localhost:3001/api/documents/presign', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ownerType: 'EMPLOYEE',
            ownerId: empBId,
            type: 'CONTRACT',
            mime: 'application/pdf',
            size: 1024,
            fileName: 'should_fail.pdf',
          }),
        })
      )
      expect(presignInactive.status).toBe(403)

      const { GET: expiringGET } = await import('@/app/api/documents/expiring/route')
      const expiringRes = await expiringGET(
        new Request('http://localhost:3001/api/documents/expiring?days=30')
      )
      expect(expiringRes.status).toBe(200)
      const expiringJson = await expiringRes.json()
      expect(expiringJson.data.some((d: { id: string }) => d.id === expiringDoc.id)).toBe(false)
    } finally {
      await db.employeeCompanyAssignment.delete({ where: { id: inactiveAssign.id } })
    }
  })
})
