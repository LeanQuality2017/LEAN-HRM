import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'

let currentAuthUser = { id: '', role: 'SUPER_ADMIN', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { POST as draftsPOST } from '@/app/api/student-drafts/route'
import { DELETE as draftDELETE } from '@/app/api/student-drafts/[id]/route'
import { POST as draftSubmitPOST } from '@/app/api/student-drafts/[id]/submit/route'
import { DELETE as draftDocumentDELETE } from '@/app/api/student-drafts/[id]/documents/[documentId]/route'
import { POST as presignPOST } from '@/app/api/documents/presign/route'
import { readMockObject, writeMockObject } from '@/lib/documents/mock-storage'

function jsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

describe('Phase 02B: Draft document removal & authorization (unihr_test)', () => {
  const suffix = `p2b_${Date.now().toString().slice(-6)}`
  const ybwId = `cmp_ybw_${suffix}`
  const lqsId = `cmp_lqs_${suffix}`
  const ybwHrId = `u_hr_${suffix}`
  const lqsHrId = `u_lqshr_${suffix}`
  const empUserId = `u_emp_${suffix}`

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
        { id: ybwHrId, email: `hr_${suffix}@p2b.test`, name: 'YBW HR', role: 'HR', passwordHash: 'x', isActive: true },
        { id: lqsHrId, email: `lqshr_${suffix}@p2b.test`, name: 'LQS HR', role: 'HR', passwordHash: 'x', isActive: true },
        { id: empUserId, email: `emp_${suffix}@p2b.test`, name: 'Employee', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: ybwHrId, companyId: ybwId },
        { userId: lqsHrId, companyId: lqsId },
      ],
    })
  })

  afterAll(async () => {
    await db.document.deleteMany({ where: { uploadedBy: { in: [ybwHrId] } } })
    await db.auditLog.deleteMany({ where: { userId: { in: [ybwHrId, lqsHrId, empUserId] } } })
    await db.studentDraft.deleteMany({ where: { companyId: ybwId } })
    await db.student.deleteMany({ where: { companyId: ybwId } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [ybwId, lqsId] } } })
    await db.company.deleteMany({ where: { id: { in: [ybwId, lqsId] } } })
    await db.user.deleteMany({ where: { id: { in: [ybwHrId, lqsHrId, empUserId] } } })
    await db.$disconnect()
  })

  it('allows YBW HR to delete draft documents before submit, blocks unauthorized users and post-submit deletes', async () => {
    currentAuthUser = { id: ybwHrId, role: 'HR', employeeId: null }

    const createDraftRes = await draftsPOST(
      jsonReq('http://localhost:3001/api/student-drafts', 'POST', {
        companyId: ybwId,
        data: { code: `00250-${suffix}`, name: 'Doc Owner', phone: '9876543210' },
      })
    )
    expect(createDraftRes.status).toBe(201)
    const draftId = (await createDraftRes.json()).data.id as string

    const doc1Res = await presignPOST(
      jsonReq('http://localhost:3001/api/documents/presign', 'POST', {
        ownerType: 'STUDENT_DRAFT',
        ownerId: draftId,
        type: 'RESUME',
        fileName: 'old-resume.pdf',
        mime: 'application/pdf',
        size: 1024,
      })
    )
    expect(doc1Res.status).toBe(200)
    const doc1Id = (await doc1Res.json()).data.document.id as string

    const doc2Res = await presignPOST(
      jsonReq('http://localhost:3001/api/documents/presign', 'POST', {
        ownerType: 'STUDENT_DRAFT',
        ownerId: draftId,
        type: 'RESUME',
        fileName: 'new-resume.pdf',
        mime: 'application/pdf',
        size: 2048,
      })
    )
    expect(doc2Res.status).toBe(200)
    const doc2Id = (await doc2Res.json()).data.document.id as string

    // Unauthorized LQS HR and Employee cannot delete YBW draft documents
    for (const denied of [
      { id: lqsHrId, role: 'HR', employeeId: null },
      { id: empUserId, role: 'EMPLOYEE', employeeId: null },
    ]) {
      currentAuthUser = denied
      const deniedRes = await draftDocumentDELETE(
        new Request(`http://localhost:3001/api/student-drafts/${draftId}/documents/${doc1Id}`, {
          method: 'DELETE',
        }),
        { params: Promise.resolve({ id: draftId, documentId: doc1Id }) }
      )
      expect([403, 404]).toContain(deniedRes.status)
    }

    // YBW HR deletes doc1 (Replace/Remove)
    currentAuthUser = { id: ybwHrId, role: 'HR', employeeId: null }
    const delRes = await draftDocumentDELETE(
      new Request(`http://localhost:3001/api/student-drafts/${draftId}/documents/${doc1Id}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: draftId, documentId: doc1Id }) }
    )
    expect(delRes.status).toBe(200)

    // Submit draft -> doc2 transfers to STUDENT
    const submitRes = await draftSubmitPOST(
      jsonReq(`http://localhost:3001/api/student-drafts/${draftId}/submit`, 'POST', {}),
      { params: Promise.resolve({ id: draftId }) }
    )
    expect(submitRes.status).toBe(201)
    const submitJson = await submitRes.json()
    expect(submitJson.data.student.documents).toHaveLength(1)
    expect(submitJson.data.student.documents[0].id).toBe(doc2Id)

    // Deleting doc2 via draft endpoint after conversion is blocked (409)
    const postSubmitDelRes = await draftDocumentDELETE(
      new Request(`http://localhost:3001/api/student-drafts/${draftId}/documents/${doc2Id}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: draftId, documentId: doc2Id }) }
    )
    expect(postSubmitDelRes.status).toBe(409)
  })

  it('cleans up exclusive mock storage files on draft doc removal & discard without removing transferred student files', async () => {
    currentAuthUser = { id: ybwHrId, role: 'HR', employeeId: null }

    // 1. Draft with two documents: one deleted individually, one removed when discarding draft
    const draftRes = await draftsPOST(
      jsonReq('http://localhost:3001/api/student-drafts', 'POST', {
        companyId: ybwId,
        data: { code: `00251-${suffix}`, name: 'Mock Cleanup', phone: '9876543211' },
      })
    )
    expect(draftRes.status).toBe(201)
    const draftId = (await draftRes.json()).data.id as string

    const p1 = await presignPOST(
      jsonReq('http://localhost:3001/api/documents/presign', 'POST', {
        ownerType: 'STUDENT_DRAFT',
        ownerId: draftId,
        type: 'RESUME',
        fileName: 'cleanup-a.pdf',
        mime: 'application/pdf',
        size: 16,
      })
    )
    const doc1 = (await p1.json()).data.document as { id: string; fileKey: string }
    writeMockObject(doc1.fileKey, new Uint8Array([1, 2, 3, 4]))

    const p2 = await presignPOST(
      jsonReq('http://localhost:3001/api/documents/presign', 'POST', {
        ownerType: 'STUDENT_DRAFT',
        ownerId: draftId,
        type: 'ID_PROOF',
        fileName: 'cleanup-b.pdf',
        mime: 'application/pdf',
        size: 16,
      })
    )
    const doc2 = (await p2.json()).data.document as { id: string; fileKey: string }
    writeMockObject(doc2.fileKey, new Uint8Array([5, 6, 7, 8]))

    // Deleting individual doc soft-deletes metadata while preserving mock storage bytes (OPT-03B.4D)
    const delDoc1 = await draftDocumentDELETE(
      new Request(`http://localhost:3001/api/student-drafts/${draftId}/documents/${doc1.id}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: draftId, documentId: doc1.id }) }
    )
    expect(delDoc1.status).toBe(200)
    expect((await db.document.findUnique({ where: { id: doc1.id } }))?.deletedAt).not.toBeNull()
    expect(readMockObject(doc1.fileKey)).not.toBeNull()
    expect(readMockObject(doc2.fileKey)).not.toBeNull()

    // Discarding draft soft-deletes remaining attached doc while preserving mock storage bytes
    const delDraft = await draftDELETE(
      new Request(`http://localhost:3001/api/student-drafts/${draftId}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: draftId }) }
    )
    expect(delDraft.status).toBe(200)
    expect((await db.document.findUnique({ where: { id: doc2.id } }))?.deletedAt).not.toBeNull()
    expect(readMockObject(doc2.fileKey)).not.toBeNull()

    // 2. Converted draft cannot be discarded and preserves transferred student's mock file
    const convDraftRes = await draftsPOST(
      jsonReq('http://localhost:3001/api/student-drafts', 'POST', {
        companyId: ybwId,
        data: { code: `00252-${suffix}`, name: 'Transferred Owner', phone: '9876543212' },
      })
    )
    const convDraftId = (await convDraftRes.json()).data.id as string
    const p3 = await presignPOST(
      jsonReq('http://localhost:3001/api/documents/presign', 'POST', {
        ownerType: 'STUDENT_DRAFT',
        ownerId: convDraftId,
        type: 'RESUME',
        fileName: 'official.pdf',
        mime: 'application/pdf',
        size: 16,
      })
    )
    const doc3 = (await p3.json()).data.document as { id: string; fileKey: string }
    writeMockObject(doc3.fileKey, new Uint8Array([9, 10, 11, 12]))

    const subRes = await draftSubmitPOST(
      jsonReq(`http://localhost:3001/api/student-drafts/${convDraftId}/submit`, 'POST', {}),
      { params: Promise.resolve({ id: convDraftId }) }
    )
    expect(subRes.status).toBe(201)

    const delConverted = await draftDELETE(
      new Request(`http://localhost:3001/api/student-drafts/${convDraftId}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: convDraftId }) }
    )
    expect(delConverted.status).toBe(409)
    expect(readMockObject(doc3.fileKey)).not.toBeNull()
  })
})
