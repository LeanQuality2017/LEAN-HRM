import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'
process.env.EMAIL_ENABLED = 'false'
process.env.ENABLE_COMPANY_MAIL = 'false'

let currentAuthUser = { id: '', role: 'SUPER_ADMIN', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import * as auditModule from '@/lib/audit'
import * as mockStorage from '@/lib/documents/mock-storage'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { POST as draftsPOST } from '@/app/api/student-drafts/route'
import { DELETE as draftDELETE } from '@/app/api/student-drafts/[id]/route'
import { POST as draftSubmitPOST } from '@/app/api/student-drafts/[id]/submit/route'
import { DELETE as draftDocumentDELETE } from '@/app/api/student-drafts/[id]/documents/[documentId]/route'
import { POST as studentArchivePOST } from '@/app/api/students/[id]/archive/route'
import { DELETE as studentDocumentDELETE } from '@/app/api/students/[id]/documents/[documentId]/route'
import { POST as presignPOST } from '@/app/api/documents/presign/route'
import { POST as salaryExportPOST } from '@/app/api/salary-structures/export/route'

function jsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const ORIGINAL_ENV = { ...process.env }

describe('OPT-03B.3B: Storage & document lifecycle safety (unihr_test)', () => {
  const suffix = `o3b3b_${Date.now().toString().slice(-6)}`
  const ybwId = `cmp_ybw_${suffix}`
  const lqsId = `cmp_lqs_${suffix}`
  const saUserId = `u_sa_${suffix}`
  const caUserId = `u_ca_${suffix}`
  const hrUserId = `u_hr_${suffix}`
  const empUserId = `u_emp_${suffix}`
  const empId = `emp_${suffix}`
  const structureId = `sal_${suffix}`
  const candidateId = `cand_${suffix}`
  let mockDir = ''

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: ybwId, name: `YBW ${suffix}`, code: `YBW_${suffix}`, type: 'INSTITUTE', isActive: true },
        { id: lqsId, name: `LQS ${suffix}`, code: `LQS_${suffix}`, type: 'NORMAL', isActive: true },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUserId, email: `sa_${suffix}@o3b3b.test`, name: 'Super Admin', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: caUserId, email: `ca_${suffix}@o3b3b.test`, name: 'Company Admin', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrUserId, email: `hr_${suffix}@o3b3b.test`, name: 'YBW HR', role: 'HR', passwordHash: 'x', isActive: true },
        { id: empUserId, email: `emp_${suffix}@o3b3b.test`, name: 'Test Staff', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: hrUserId, companyId: ybwId },
        { userId: caUserId, companyId: lqsId },
      ],
    })

    await db.employee.create({
      data: {
        id: empId,
        userId: empUserId,
        employeeCode: `EMP_${suffix}`,
        designation: 'Analyst',
        status: 'ACTIVE',
      },
    })

    await db.employeeCompanyAssignment.create({
      data: {
        employeeId: empId,
        companyId: lqsId,
        isPrimary: true,
        isActive: true,
      },
    })

    await db.salaryStructure.create({
      data: {
        id: structureId,
        companyId: lqsId,
        employeeId: empId,
        effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
        effectiveTo: new Date('2025-12-31T00:00:00.000Z'),
        approvedById: saUserId,
        approvedAt: new Date('2025-01-01T00:00:00.000Z'),
        versionNumber: 1,
        components: {
          create: [
            { name: 'BASIC', type: 'EARNING', amount: '25000.00' },
          ],
        },
      },
    })

    await db.externalCandidate.create({
      data: {
        id: candidateId,
        companyId: ybwId,
        code: `EXT_${suffix}`,
        name: 'Archived Candidate',
        archivedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    })
  })

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV }
    process.env.DATABASE_URL = testUrl
    process.env.ENABLE_DEMO_MODULES = 'true'
    process.env.EMAIL_ENABLED = 'false'
    process.env.ENABLE_COMPANY_MAIL = 'false'
    delete process.env.S3_ACCESS_KEY_ID
    delete process.env.S3_SECRET_ACCESS_KEY
    delete process.env.DISABLE_MOCK_STORAGE
    mockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unihr-o3b3b-'))
    process.env.MOCK_STORAGE_DIR = mockDir
    currentAuthUser = { id: hrUserId, role: 'HR', employeeId: null }
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    process.env = { ...ORIGINAL_ENV }
    try {
      fs.rmSync(mockDir, { recursive: true, force: true })
    } catch {
      // best effort cleanup
    }
  })

  afterAll(async () => {
    await db.document.deleteMany({
      where: {
        OR: [
          { uploadedBy: { in: [hrUserId, saUserId, caUserId] } },
          { fileKey: { contains: suffix } },
        ],
      },
    })
    await db.auditLog.deleteMany({ where: { userId: { in: [hrUserId, saUserId, caUserId, empUserId] } } })
    await db.externalCandidate.deleteMany({ where: { id: candidateId } })
    await db.salaryComponent.deleteMany({ where: { structureId } })
    await db.salaryStructure.deleteMany({ where: { id: structureId } })
    await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: empId } })
    await db.employee.deleteMany({ where: { id: empId } })
    await db.studentDraft.deleteMany({ where: { companyId: ybwId } })
    await db.student.deleteMany({ where: { companyId: ybwId } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [ybwId, lqsId] } } })
    await db.company.deleteMany({ where: { id: { in: [ybwId, lqsId] } } })
    await db.user.deleteMany({ where: { id: { in: [hrUserId, saUserId, caUserId, empUserId] } } })
    await db.$disconnect()
  })

  async function createDraftWithCode(code: string): Promise<string> {
    const res = await draftsPOST(
      jsonReq('http://localhost:3001/api/student-drafts', 'POST', {
        companyId: ybwId,
        data: { code, name: `Student ${code}`, phone: '9876543210' },
      })
    )
    expect(res.status).toBe(201)
    return (await res.json()).data.id as string
  }

  async function presignDoc(
    ownerType: 'STUDENT' | 'STUDENT_DRAFT' | 'EXTERNAL_CANDIDATE',
    ownerId: string,
    fileName = 'resume.pdf',
    type = 'RESUME'
  ) {
    return presignPOST(
      jsonReq('http://localhost:3001/api/documents/presign', 'POST', {
        ownerType,
        ownerId,
        type,
        fileName,
        mime: 'application/pdf',
        size: 1024,
      })
    )
  }

  it('allows deleting a post-conversion student document that retains its student_drafts/<draftId>/ key', async () => {
    const draftId = await createDraftWithCode(`CVT-${suffix}-1`)
    const presignRes = await presignDoc('STUDENT_DRAFT', draftId, 'converted.pdf')
    expect(presignRes.status).toBe(200)
    const { document, fileKey } = (await presignRes.json()).data as {
      document: { id: string }
      fileKey: string
    }
    expect(fileKey.startsWith(`student_drafts/${draftId}/`)).toBe(true)
    mockStorage.writeMockObject(fileKey, new Uint8Array([1, 2, 3, 4]))

    const submitRes = await draftSubmitPOST(
      jsonReq(`http://localhost:3001/api/student-drafts/${draftId}/submit`, 'POST', {}),
      { params: Promise.resolve({ id: draftId }) }
    )
    expect(submitRes.status).toBe(201)
    const studentId = (await submitRes.json()).data.student.id as string

    // Confirm ownership reassigned while fileKey remains under original draft prefix
    const reassigned = await db.document.findUniqueOrThrow({ where: { id: document.id } })
    expect(reassigned.ownerType).toBe('STUDENT')
    expect(reassigned.ownerId).toBe(studentId)
    expect(reassigned.fileKey).toBe(fileKey)

    const delRes = await studentDocumentDELETE(
      new Request(`http://localhost:3001/api/students/${studentId}/documents/${document.id}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: studentId, documentId: document.id }) }
    )
    expect(delRes.status).toBe(200)
    const delJson = (await delRes.json()) as { ok: boolean; softDeleted?: boolean; cleanupWarnings?: string[] }
    expect(delJson.ok).toBe(true)
    expect(delJson.softDeleted).toBe(true)
    expect(delJson.cleanupWarnings).toBeUndefined()
    // OPT-03B.4D: soft-delete preserves metadata row and underlying storage object
    expect((await db.document.findUnique({ where: { id: document.id } }))?.deletedAt).not.toBeNull()
    expect(mockStorage.readMockObject(fileKey)).not.toBeNull()
  })

  it('preserves object and metadata on soft delete even for foreign/mismatched fileKey prefix, recording DOCUMENT_SOFT_DELETE audit', async () => {
    const draftId = await createDraftWithCode(`FRN-${suffix}-1`)
    const student = await db.student.create({
      data: {
        companyId: ybwId,
        code: `STU-FRN-${suffix}`,
        name: 'Foreign Key Student',
        phone: '9876543211',
        status: 'ENROLLED',
      },
    })

    const foreignKeyStudent = `students/other_${suffix}/resume/1700000000-foreign1.pdf`
    const foreignKeyDraftDoc = `student_drafts/other_${suffix}/resume/1700000000-foreign2.pdf`
    const foreignKeyDraftDiscard = `student_drafts/other_${suffix}/resume/1700000000-foreign3.pdf`

    mockStorage.writeMockObject(foreignKeyStudent, new Uint8Array([9, 9, 9]))
    mockStorage.writeMockObject(foreignKeyDraftDoc, new Uint8Array([8, 8, 8]))
    mockStorage.writeMockObject(foreignKeyDraftDiscard, new Uint8Array([7, 7, 7]))

    const stuDoc = await db.document.create({
      data: {
        ownerType: 'STUDENT',
        ownerId: student.id,
        type: 'RESUME',
        fileKey: foreignKeyStudent,
        fileName: 'foreign1.pdf',
        mime: 'application/pdf',
        size: 1024,
        uploadedBy: hrUserId,
      },
    })
    const draftDoc1 = await db.document.create({
      data: {
        ownerType: 'STUDENT_DRAFT',
        ownerId: draftId,
        type: 'RESUME',
        fileKey: foreignKeyDraftDoc,
        fileName: 'foreign2.pdf',
        mime: 'application/pdf',
        size: 1024,
        uploadedBy: hrUserId,
      },
    })
    const draftDoc2 = await db.document.create({
      data: {
        ownerType: 'STUDENT_DRAFT',
        ownerId: draftId,
        type: 'ID_PROOF',
        fileKey: foreignKeyDraftDiscard,
        fileName: 'foreign3.pdf',
        mime: 'application/pdf',
        size: 1024,
        uploadedBy: hrUserId,
      },
    })

    const res1 = await studentDocumentDELETE(
      new Request(`http://localhost:3001/api/students/${student.id}/documents/${stuDoc.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: student.id, documentId: stuDoc.id }) }
    )
    expect(res1.status).toBe(200)
    expect((await db.document.findUnique({ where: { id: stuDoc.id } }))?.deletedAt).not.toBeNull()
    expect(mockStorage.readMockObject(foreignKeyStudent)).not.toBeNull()

    const res2 = await draftDocumentDELETE(
      new Request(`http://localhost:3001/api/student-drafts/${draftId}/documents/${draftDoc1.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: draftId, documentId: draftDoc1.id }) }
    )
    expect(res2.status).toBe(200)
    expect((await db.document.findUnique({ where: { id: draftDoc1.id } }))?.deletedAt).not.toBeNull()
    expect(mockStorage.readMockObject(foreignKeyDraftDoc)).not.toBeNull()

    const res3 = await draftDELETE(
      new Request(`http://localhost:3001/api/student-drafts/${draftId}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: draftId }) }
    )
    expect(res3.status).toBe(200)
    expect((await db.document.findUnique({ where: { id: draftDoc2.id } }))?.deletedAt).not.toBeNull()
    expect(mockStorage.readMockObject(foreignKeyDraftDiscard)).not.toBeNull()

    // Ensure audit soft-delete markers exist without raw fileKey
    const auditRows = await db.auditLog.findMany({
      where: {
        userId: hrUserId,
        action: { in: [AUDIT_ACTIONS.STUDENT_UPDATE, AUDIT_ACTIONS.STUDENT_DRAFT_UPDATE] },
      },
    })
    for (const [docId, expectedAction, expectedKey] of [
      [stuDoc.id, AUDIT_ACTIONS.STUDENT_UPDATE, foreignKeyStudent],
      [draftDoc1.id, AUDIT_ACTIONS.STUDENT_DRAFT_UPDATE, foreignKeyDraftDoc],
    ] as const) {
      const match = auditRows.find(
        (r) => r.action === expectedAction && (r.meta ?? '').includes(docId) && (r.meta ?? '').includes('DOCUMENT_SOFT_DELETE')
      )
      expect(match).toBeDefined()
      expect(match?.meta).not.toContain(expectedKey)
    }
  })

  it('never invokes mock deleteMockObject across all 3 soft-delete routes (OPT-03B.4D)', async () => {
    const student = await db.student.create({
      data: {
        companyId: ybwId,
        code: `STU-FAIL-${suffix}`,
        name: 'Fail Cleanup Student',
        phone: '9876543212',
        status: 'ENROLLED',
      },
    })
    const draftId = await createDraftWithCode(`FAIL-${suffix}-1`)

    const stuPresign = await presignDoc('STUDENT', student.id, 'stu.pdf')
    const stuData = (await stuPresign.json()).data as { document: { id: string }; fileKey: string }
    const drfDoc1Presign = await presignDoc('STUDENT_DRAFT', draftId, 'd1.pdf')
    const drfDoc1Data = (await drfDoc1Presign.json()).data as { document: { id: string }; fileKey: string }
    const drfDoc2Presign = await presignDoc('STUDENT_DRAFT', draftId, 'd2.pdf', 'ID_PROOF')
    const drfDoc2Data = (await drfDoc2Presign.json()).data as { document: { id: string }; fileKey: string }

    const deleteSpy = vi.spyOn(mockStorage, 'deleteMockObject')

    const r1 = await studentDocumentDELETE(
      new Request(`http://localhost:3001/api/students/${student.id}/documents/${stuData.document.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: student.id, documentId: stuData.document.id }) }
    )
    expect(r1.status).toBe(200)

    const r2 = await draftDocumentDELETE(
      new Request(`http://localhost:3001/api/student-drafts/${draftId}/documents/${drfDoc1Data.document.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: draftId, documentId: drfDoc1Data.document.id }) }
    )
    expect(r2.status).toBe(200)

    const r3 = await draftDELETE(
      new Request(`http://localhost:3001/api/student-drafts/${draftId}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: draftId }) }
    )
    expect(r3.status).toBe(200)

    expect(deleteSpy).toHaveBeenCalledTimes(0)
    expect((await db.document.findUnique({ where: { id: stuData.document.id } }))?.deletedAt).not.toBeNull()
    expect((await db.document.findUnique({ where: { id: drfDoc1Data.document.id } }))?.deletedAt).not.toBeNull()
    expect((await db.document.findUnique({ where: { id: drfDoc2Data.document.id } }))?.deletedAt).not.toBeNull()
  })

  it('sends zero HTTP DELETE requests in live S3 mode and soft-deletes cleanly without leaking keys', async () => {
    vi.stubEnv('S3_ACCESS_KEY_ID', 'TEST_S3_KEY')
    vi.stubEnv('S3_SECRET_ACCESS_KEY', 'TEST_S3_TOP_SECRET')
    vi.stubEnv('S3_BUCKET', 'unihr-test-bucket')
    vi.stubEnv('S3_REGION', 'ap-south-1')

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('fetch must never be called during soft delete')
    })

    const student = await db.student.create({
      data: {
        companyId: ybwId,
        code: `STU-LIVE-${suffix}`,
        name: 'Live S3 Student',
        phone: '9876543213',
        status: 'ENROLLED',
      },
    })
    const presignRes = await presignDoc('STUDENT', student.id, 'live.pdf')
    expect(presignRes.status).toBe(200)
    const { document } = (await presignRes.json()).data as {
      document: { id: string }
      fileKey: string
    }

    const delRes = await studentDocumentDELETE(
      new Request(`http://localhost:3001/api/students/${student.id}/documents/${document.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: student.id, documentId: document.id }) }
    )
    expect(delRes.status).toBe(200)
    const json = (await delRes.json()) as { ok: boolean; softDeleted?: boolean }
    expect(json.ok).toBe(true)
    expect(json.softDeleted).toBe(true)
    expect(fetchSpy).toHaveBeenCalledTimes(0)
    expect((await db.document.findUnique({ where: { id: document.id } }))?.deletedAt).not.toBeNull()
  })

  it('leaves storage object untouched when DB delete transaction rolls back', async () => {
    const student = await db.student.create({
      data: {
        companyId: ybwId,
        code: `STU-RB-${suffix}`,
        name: 'Rollback Student',
        phone: '9876543214',
        status: 'ENROLLED',
      },
    })
    const presignRes = await presignDoc('STUDENT', student.id, 'rollback.pdf')
    expect(presignRes.status).toBe(200)
    const { document, fileKey } = (await presignRes.json()).data as {
      document: { id: string }
      fileKey: string
    }
    mockStorage.writeMockObject(fileKey, new Uint8Array([42, 43, 44]))

    vi.spyOn(auditModule, 'logAudit').mockRejectedValueOnce(new Error('Simulated tx audit failure'))

    const delRes = await studentDocumentDELETE(
      new Request(`http://localhost:3001/api/students/${student.id}/documents/${document.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: student.id, documentId: document.id }) }
    )
    expect(delRes.status).toBe(500)

    // Both DB row and storage bytes must remain intact
    expect(await db.document.findUnique({ where: { id: document.id } })).not.toBeNull()
    expect(Array.from(mockStorage.readMockObject(fileKey) ?? [])).toEqual([42, 43, 44])
  })

  it('prevents orphaned Document rows across concurrent presign vs draft delete/submit and student/candidate archive', async () => {
    // 1. Concurrent presign vs DELETE /student-drafts/[id]
    const draftForDelete = await createDraftWithCode(`RACE-DEL-${suffix}`)
    const [presignDelRes, deleteDraftRes] = await Promise.all([
      presignDoc('STUDENT_DRAFT', draftForDelete, 'race-del.pdf'),
      draftDELETE(
        new Request(`http://localhost:3001/api/student-drafts/${draftForDelete}`, { method: 'DELETE' }),
        { params: Promise.resolve({ id: draftForDelete }) }
      ),
    ])
    expect(deleteDraftRes.status).toBe(200)
    expect([200, 404, 409]).toContain(presignDelRes.status)
    const orphanAfterDelete = await db.document.count({
      where: { ownerType: 'STUDENT_DRAFT', ownerId: draftForDelete, deletedAt: null },
    })
    expect(orphanAfterDelete).toBe(0)
    const softDeletedAfterDelete = await db.document.findMany({
      where: { ownerType: 'STUDENT_DRAFT', ownerId: draftForDelete, deletedAt: { not: null } },
      select: { deleteReason: true },
    })
    for (const row of softDeletedAfterDelete) {
      expect(row.deleteReason).toBe('DRAFT_DISCARDED')
    }

    // 2. Concurrent presign vs POST /student-drafts/[id]/submit
    const draftForSubmit = await createDraftWithCode(`RACE-SUB-${suffix}`)
    const [presignSubRes, submitDraftRes] = await Promise.all([
      presignDoc('STUDENT_DRAFT', draftForSubmit, 'race-sub.pdf'),
      draftSubmitPOST(
        jsonReq(`http://localhost:3001/api/student-drafts/${draftForSubmit}/submit`, 'POST', {}),
        { params: Promise.resolve({ id: draftForSubmit }) }
      ),
    ])
    expect(submitDraftRes.status).toBe(201)
    expect([200, 409]).toContain(presignSubRes.status)
    const stuckDraftDocs = await db.document.count({
      where: { ownerType: 'STUDENT_DRAFT', ownerId: draftForSubmit },
    })
    expect(stuckDraftDocs).toBe(0)

    // 3. Concurrent presign vs POST /students/[id]/archive
    const raceStudent = await db.student.create({
      data: {
        companyId: ybwId,
        code: `STU-RACE-${suffix}`,
        name: 'Archive Race Student',
        phone: '9876543215',
        status: 'ENROLLED',
      },
    })
    const [presignArcRes, archiveRes] = await Promise.all([
      presignDoc('STUDENT', raceStudent.id, 'race-arc.pdf'),
      studentArchivePOST(
        new Request(`http://localhost:3001/api/students/${raceStudent.id}/archive`, { method: 'POST' }),
        { params: Promise.resolve({ id: raceStudent.id }) }
      ),
    ])
    expect(archiveRes.status).toBe(200)
    expect([200, 409]).toContain(presignArcRes.status)

    // Subsequent presign after archive must always fail with 409 and create zero rows
    const docCountBefore = await db.document.count({
      where: { ownerType: 'STUDENT', ownerId: raceStudent.id },
    })
    const postArchivePresign = await presignDoc('STUDENT', raceStudent.id, 'after-archive.pdf')
    expect(postArchivePresign.status).toBe(409)
    const docCountAfter = await db.document.count({
      where: { ownerType: 'STUDENT', ownerId: raceStudent.id },
    })
    expect(docCountAfter).toBe(docCountBefore)

    // 4. Archived ExternalCandidate rejects presign with 409 and creates zero rows
    const candPresign = await presignDoc('EXTERNAL_CANDIDATE', candidateId, 'cand.pdf', 'RESUME')
    expect(candPresign.status).toBe(409)
    expect(
      await db.document.count({ where: { ownerType: 'EXTERNAL_CANDIDATE', ownerId: candidateId } })
    ).toBe(0)
  })

  it('keeps salary export ephemeral with private no-store, zero storage writes, and HISTORICAL SUPER_ADMIN-only guard', async () => {
    const writeSpy = vi.spyOn(mockStorage, 'writeMockObject')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('fetch must not be called for ephemeral salary export')
    })

    // HR denied
    currentAuthUser = { id: hrUserId, role: 'HR', employeeId: null }
    const hrRes = await salaryExportPOST(
      jsonReq('http://localhost:3001/api/salary-structures/export', 'POST', {
        companyId: lqsId,
        format: 'xlsx',
        scope: 'filtered',
        version: 'HISTORICAL',
        mode: 'review',
      })
    )
    expect(hrRes.status).toBe(403)

    // COMPANY_ADMIN denied HISTORICAL
    currentAuthUser = { id: caUserId, role: 'COMPANY_ADMIN', employeeId: null }
    const caRes = await salaryExportPOST(
      jsonReq('http://localhost:3001/api/salary-structures/export', 'POST', {
        companyId: lqsId,
        format: 'xlsx',
        scope: 'filtered',
        version: 'HISTORICAL',
        mode: 'review',
      })
    )
    expect(caRes.status).toBe(403)

    // SUPER_ADMIN review + download succeeds ephemerally
    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
    const reviewRes = await salaryExportPOST(
      jsonReq('http://localhost:3001/api/salary-structures/export', 'POST', {
        companyId: lqsId,
        format: 'xlsx',
        scope: 'filtered',
        version: 'HISTORICAL',
        mode: 'review',
      })
    )
    expect(reviewRes.status).toBe(200)
    expect(reviewRes.headers.get('cache-control')).toContain('no-store')
    const reviewJson = (await reviewRes.json()) as { data: { snapshotHash: string; recordCount: number } }
    expect(reviewJson.data.recordCount).toBe(1)

    const docsBefore = await db.document.count({ where: { ownerId: lqsId } })
    const dlRes = await salaryExportPOST(
      jsonReq('http://localhost:3001/api/salary-structures/export', 'POST', {
        companyId: lqsId,
        format: 'xlsx',
        scope: 'filtered',
        version: 'HISTORICAL',
        mode: 'download',
        expectedSnapshotHash: reviewJson.data.snapshotHash,
      })
    )
    expect(dlRes.status).toBe(200)
    expect(dlRes.headers.get('cache-control')).toBe('private, no-store')
    expect(dlRes.headers.get('x-content-type-options')).toBe('nosniff')
    expect(writeSpy).toHaveBeenCalledTimes(0)
    expect(fetchSpy).toHaveBeenCalledTimes(0)
    expect(await db.document.count({ where: { ownerId: lqsId } })).toBe(docsBefore)
  })
})
