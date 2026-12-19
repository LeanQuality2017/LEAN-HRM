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
import { GET as downloadDocumentGET } from '@/app/api/documents/[id]/download/route'
import { PUT as mockUploadPUT } from '@/app/api/documents/mock-upload/route'
import { buildMockUploadUrl } from '@/lib/documents/mock-storage'

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0x25, 0x45, 0x4f, 0x46])

describe('Employee Document Download Scope Integration Tests (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `dd_comp_a_${suffix}`
  const compBId = `dd_comp_b_${suffix}`
  const hrAUserId = `dd_hr_a_${suffix}`
  const cadminAUserId = `dd_ca_a_${suffix}`
  const superUserId = `dd_super_${suffix}`
  const empAUserId = `dd_emp_a_u_${suffix}`
  const empBUserId = `dd_emp_b_u_${suffix}`
  const mgrUserId = `dd_mgr_u_${suffix}`
  const repUserId = `dd_rep_u_${suffix}`
  const empAId = `dd_emp_a_${suffix}`
  const empBId = `dd_emp_b_${suffix}`
  const mgrId = `dd_mgr_${suffix}`
  const repId = `dd_rep_${suffix}`

  const userIds = [
    hrAUserId,
    cadminAUserId,
    superUserId,
    empAUserId,
    empBUserId,
    mgrUserId,
    repUserId,
  ]
  const employeeIds = [empAId, empBId, mgrId, repId]
  const createdDocIds: string[] = []

  const origS3Key = process.env.S3_ACCESS_KEY_ID
  const origS3Secret = process.env.S3_SECRET_ACCESS_KEY
  const origMockDir = process.env.MOCK_STORAGE_DIR

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    // Never connect to production object storage during tests.
    delete process.env.S3_ACCESS_KEY_ID
    delete process.env.S3_SECRET_ACCESS_KEY

    await db.company.createMany({
      data: [
        { id: compAId, name: `DL Co A ${suffix}`, code: `DLA_${suffix}`, type: 'NORMAL', isActive: true },
        { id: compBId, name: `DL Co B ${suffix}`, code: `DLB_${suffix}`, type: 'NORMAL', isActive: true },
      ],
    })

    await db.user.createMany({
      data: [
        { id: hrAUserId, email: `dd_hr_a_${suffix}@ed.test`, name: 'DL HR A', role: 'HR', passwordHash: 'x', isActive: true },
        { id: cadminAUserId, email: `dd_ca_a_${suffix}@ed.test`, name: 'DL CA A', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: superUserId, email: `dd_super_${suffix}@ed.test`, name: 'DL Super', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: empAUserId, email: `dd_emp_a_${suffix}@ed.test`, name: 'DL Emp A', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: empBUserId, email: `dd_emp_b_${suffix}@ed.test`, name: 'DL Emp B', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: mgrUserId, email: `dd_mgr_${suffix}@ed.test`, name: 'DL Manager', role: 'MANAGER', passwordHash: 'x', isActive: true },
        { id: repUserId, email: `dd_rep_${suffix}@ed.test`, name: 'DL Reportee', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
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
        { id: empAId, userId: empAUserId, employeeCode: `DD-EA-${suffix}`, designation: 'Staff', joinedAt: new Date('2025-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: empBId, userId: empBUserId, employeeCode: `DD-EB-${suffix}`, designation: 'Staff', joinedAt: new Date('2025-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: mgrId, userId: mgrUserId, employeeCode: `DD-MG-${suffix}`, designation: 'Manager', joinedAt: new Date('2025-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: repId, userId: repUserId, employeeCode: `DD-RP-${suffix}`, designation: 'Staff', joinedAt: new Date('2025-01-01T00:00:00.000Z'), status: 'ACTIVE' },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empAId, companyId: compAId, isPrimary: true },
        { employeeId: empBId, companyId: compBId, isPrimary: true },
        { employeeId: mgrId, companyId: compAId, isPrimary: true },
        { employeeId: repId, companyId: compAId, isPrimary: true },
      ],
    })

    // The reportee reports to the manager.
    await db.employee.update({ where: { id: repId }, data: { managerId: mgrId } })
  })

  beforeEach(() => {
    delete process.env.S3_ACCESS_KEY_ID
    delete process.env.S3_SECRET_ACCESS_KEY
  })

  afterAll(async () => {
    if (origS3Key !== undefined) process.env.S3_ACCESS_KEY_ID = origS3Key
    if (origS3Secret !== undefined) process.env.S3_SECRET_ACCESS_KEY = origS3Secret
    if (origMockDir !== undefined) process.env.MOCK_STORAGE_DIR = origMockDir
    else delete process.env.MOCK_STORAGE_DIR

    if (createdDocIds.length > 0) {
      await db.document.deleteMany({ where: { id: { in: createdDocIds } } })
    }
    await db.auditLog.deleteMany({ where: { userId: { in: userIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: employeeIds } } })
    await db.employee.deleteMany({ where: { id: { in: employeeIds } } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: [hrAUserId, cadminAUserId] } } })
    await db.user.deleteMany({ where: { id: { in: userIds } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
  })

  async function seedDocument(options: {
    ownerType: string
    ownerId: string
    type: string
    mime: string
    fileName: string
    uploadedBy: string
    bytes?: Uint8Array
  }) {
    const ext = options.mime === 'application/pdf' ? 'pdf' : options.mime.split('/')[1] ?? 'bin'
    const fileKey = `${options.ownerType.toLowerCase()}s/${options.ownerId}/${options.type.toLowerCase()}/${Date.now()}-${Math.random().toString(16).slice(2, 14)}.${ext}`
    const bytes = options.bytes ?? PDF_BYTES

    const document = await db.document.create({
      data: {
        ownerType: options.ownerType,
        ownerId: options.ownerId,
        type: options.type,
        fileKey,
        fileName: options.fileName,
        mime: options.mime,
        size: bytes.byteLength,
        uploadedBy: options.uploadedBy,
      },
    })
    createdDocIds.push(document.id)

    // Persist the bytes through the mock object storage endpoint.
    const uploadUrl = buildMockUploadUrl(fileKey)
    const uploadRes = await mockUploadPUT(
      new Request(`http://localhost:3001${uploadUrl}`, {
        method: 'PUT',
        headers: { 'Content-Type': options.mime },
        body: Uint8Array.from(bytes),
      })
    )
    expect(uploadRes.status).toBe(200)

    return { document, fileKey, bytes }
  }

  function downloadRequest(id: string) {
    return downloadDocumentGET(
      new Request(`http://localhost:3001/api/documents/${id}/download`),
      { params: Promise.resolve({ id }) }
    )
  }

  it('allows HR of Company A to download an in-scope employee document', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null, tokenVersion: 0 }
    const { document, fileKey, bytes } = await seedDocument({
      ownerType: 'EMPLOYEE',
      ownerId: empAId,
      type: 'ID_PROOF',
      mime: 'application/pdf',
      fileName: 'pan_card.pdf',
      uploadedBy: hrAUserId,
    })

    const res = await downloadRequest(document.id)
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/pdf')
    expect(res.headers.get('Content-Disposition')).toContain('inline')
    expect(res.headers.get('Content-Disposition')).toContain('pan_card.pdf')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(res.headers.get('Cache-Control')).toContain('no-store')

    const body = new Uint8Array(await res.arrayBuffer())
    expect(Array.from(body)).toEqual(Array.from(bytes))

    // The storage key must never leak through the response.
    const headers = JSON.stringify(Object.fromEntries(res.headers.entries()))
    expect(headers).not.toContain(fileKey)
    expect(headers).not.toContain('X-Amz-Signature')
  })

  it('blocks HR of Company A from downloading an out-of-scope employee document', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null, tokenVersion: 0 }
    const { document, fileKey } = await seedDocument({
      ownerType: 'EMPLOYEE',
      ownerId: empBId,
      type: 'CONTRACT',
      mime: 'application/pdf',
      fileName: 'secret.pdf',
      uploadedBy: superUserId,
    })

    const res = await downloadRequest(document.id)
    expect(res.status).toBe(404)
    const text = await res.text()
    expect(text).not.toContain(fileKey)
    expect(text).not.toContain('%PDF')
  })

  it('allows COMPANY_ADMIN of Company A for in-scope documents and blocks out-of-scope ones', async () => {
    currentAuthUser = { id: cadminAUserId, role: 'COMPANY_ADMIN', employeeId: null, tokenVersion: 0 }

    const inScope = await seedDocument({
      ownerType: 'EMPLOYEE',
      ownerId: empAId,
      type: 'CONTRACT',
      mime: 'application/pdf',
      fileName: 'offer.pdf',
      uploadedBy: cadminAUserId,
    })
    const outOfScope = await seedDocument({
      ownerType: 'EMPLOYEE',
      ownerId: empBId,
      type: 'CONTRACT',
      mime: 'application/pdf',
      fileName: 'other.pdf',
      uploadedBy: superUserId,
    })

    const okRes = await downloadRequest(inScope.document.id)
    expect(okRes.status).toBe(200)

    const deniedRes = await downloadRequest(outOfScope.document.id)
    expect(deniedRes.status).toBe(404)
  })

  it('allows an EMPLOYEE to download only their own document', async () => {
    currentAuthUser = { id: empAUserId, role: 'EMPLOYEE', employeeId: empAId, tokenVersion: 0 }

    const own = await seedDocument({
      ownerType: 'EMPLOYEE',
      ownerId: empAId,
      type: 'RESUME',
      mime: 'application/pdf',
      fileName: 'my_resume.pdf',
      uploadedBy: empAUserId,
    })
    const other = await seedDocument({
      ownerType: 'EMPLOYEE',
      ownerId: empBId,
      type: 'RESUME',
      mime: 'application/pdf',
      fileName: 'other_resume.pdf',
      uploadedBy: superUserId,
    })

    const ownRes = await downloadRequest(own.document.id)
    expect(ownRes.status).toBe(200)

    const otherRes = await downloadRequest(other.document.id)
    expect(otherRes.status).toBe(404)
  })

  it('rejects retired MANAGER role and reporting-manager EMPLOYEE on direct-report documents while allowing scoped COMPANY_ADMIN', async () => {
    const reportee = await seedDocument({
      ownerType: 'EMPLOYEE',
      ownerId: repId,
      type: 'ID_PROOF',
      mime: 'application/pdf',
      fileName: 'reportee_id.pdf',
      uploadedBy: hrAUserId,
    })
    const mgrOwn = await seedDocument({
      ownerType: 'EMPLOYEE',
      ownerId: mgrId,
      type: 'ID_PROOF',
      mime: 'application/pdf',
      fileName: 'mgr_own_id.pdf',
      uploadedBy: hrAUserId,
    })
    const unrelated = await seedDocument({
      ownerType: 'EMPLOYEE',
      ownerId: empAId,
      type: 'ID_PROOF',
      mime: 'application/pdf',
      fileName: 'not_a_report.pdf',
      uploadedBy: hrAUserId,
    })

    // Retired MANAGER role fails closed on both direct-report and unrelated documents (404)
    currentAuthUser = { id: mgrUserId, role: 'MANAGER', employeeId: mgrId, tokenVersion: 0 }
    expect((await downloadRequest(reportee.document.id)).status).toBe(404)
    expect((await downloadRequest(unrelated.document.id)).status).toBe(404)

    // Preserved reporting-manager relationship does NOT grant EMPLOYEE access to direct-report docs
    await db.user.update({ where: { id: mgrUserId }, data: { role: 'EMPLOYEE' } })
    try {
      currentAuthUser = { id: mgrUserId, role: 'EMPLOYEE', employeeId: mgrId, tokenVersion: 0 }
      expect((await downloadRequest(mgrOwn.document.id)).status).toBe(200)
      expect((await downloadRequest(reportee.document.id)).status).toBe(404)
      expect((await downloadRequest(unrelated.document.id)).status).toBe(404)
    } finally {
      await db.user.update({ where: { id: mgrUserId }, data: { role: 'MANAGER' } })
    }

    // Scoped COMPANY_ADMIN of Company A can download Company A direct-report documents
    currentAuthUser = { id: cadminAUserId, role: 'COMPANY_ADMIN', employeeId: null, tokenVersion: 0 }
    expect((await downloadRequest(reportee.document.id)).status).toBe(200)
  })

  it('allows SUPER_ADMIN to download any document', async () => {
    currentAuthUser = { id: superUserId, role: 'SUPER_ADMIN', employeeId: null, tokenVersion: 0 }
    const { document } = await seedDocument({
      ownerType: 'EMPLOYEE',
      ownerId: empBId,
      type: 'POLICY',
      mime: 'application/pdf',
      fileName: 'group_policy.pdf',
      uploadedBy: superUserId,
    })

    const res = await downloadRequest(document.id)
    expect(res.status).toBe(200)
  })

  it('fails closed for missing, malformed and tampered document ids', async () => {
    currentAuthUser = { id: superUserId, role: 'SUPER_ADMIN', employeeId: null, tokenVersion: 0 }
    const { fileKey } = await seedDocument({
      ownerType: 'EMPLOYEE',
      ownerId: empAId,
      type: 'OTHER',
      mime: 'application/pdf',
      fileName: 'guarded.pdf',
      uploadedBy: superUserId,
    })

    const missing = await downloadRequest('does_not_exist_doc_id')
    expect(missing.status).toBe(404)

    const malformed = await downloadRequest('../../etc/passwd')
    expect(malformed.status).toBe(404)

    // A storage key must never be usable as a document id.
    const tampered = await downloadRequest(fileKey)
    expect(tampered.status).toBe(404)
    expect(await tampered.text()).not.toContain('%PDF')
  })

  it('requires an authenticated session', async () => {
    currentAuthUser = { id: `missing_user_${suffix}`, role: 'HR', employeeId: null, tokenVersion: 0 }
    const { document } = await seedDocument({
      ownerType: 'EMPLOYEE',
      ownerId: empAId,
      type: 'OTHER',
      mime: 'application/pdf',
      fileName: 'unauthenticated.pdf',
      uploadedBy: superUserId,
    })

    const res = await downloadRequest(document.id)
    expect(res.status).toBe(401)
  })

  it('writes a document read audit event without the storage key', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null, tokenVersion: 0 }
    const { document, fileKey } = await seedDocument({
      ownerType: 'EMPLOYEE',
      ownerId: empAId,
      type: 'PAYSLIP',
      mime: 'application/pdf',
      fileName: 'audit_me.pdf',
      uploadedBy: hrAUserId,
    })

    const res = await downloadRequest(document.id)
    expect(res.status).toBe(200)

    const audit = await db.auditLog.findFirst({
      where: { userId: hrAUserId, action: 'DOCUMENT_DOWNLOAD', entityId: document.id },
      orderBy: { createdAt: 'desc' },
    })
    expect(audit).not.toBeNull()
    expect(audit?.meta ?? '').not.toContain('fileKey')
    expect(audit?.meta ?? '').not.toContain(fileKey)
  })

  it('forces a download disposition for non inline-viewable types', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null, tokenVersion: 0 }
    const csvBytes = new Uint8Array([0x61, 0x2c, 0x62, 0x0a])
    const { document } = await seedDocument({
      ownerType: 'EMPLOYEE',
      ownerId: empAId,
      type: 'OTHER',
      mime: 'text/csv',
      fileName: 'roster.csv',
      uploadedBy: hrAUserId,
      bytes: csvBytes,
    })

    const res = await downloadRequest(document.id)
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/csv')
    expect(res.headers.get('Content-Disposition')).toContain('attachment')
    expect(res.headers.get('Content-Disposition')).toContain('roster.csv')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
  })
})
