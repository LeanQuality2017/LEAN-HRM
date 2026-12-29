import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { db } from '@/lib/db'
import { DELETE as deleteStudentDoc } from '@/app/api/students/[id]/documents/[documentId]/route'
import { DELETE as deleteDraftDoc } from '@/app/api/student-drafts/[id]/documents/[documentId]/route'
import { DELETE as deleteDraft } from '@/app/api/student-drafts/[id]/route'
import { GET as listDocuments } from '@/app/api/documents/route'
import { GET as downloadDocument } from '@/app/api/documents/[id]/download/route'
import { listOwnedDocumentsMetadata, getStudentResumeCountsMap } from '@/lib/institute/student-documents'
import { buildStudentHistoryResponse } from '@/lib/institute/student-history-view'
import { ROLES } from '@/lib/constants'
import { writeMockObject, readMockObject, deleteMockObject } from '@/lib/documents/mock-storage'

const sessionState = vi.hoisted(() => ({
  userId: '',
  role: 'SUPER_ADMIN',
  employeeId: null as string | null,
}))

vi.mock('next-auth', () => ({
  getServerSession: async () =>
    sessionState.userId
      ? {
          user: {
            id: sessionState.userId,
            role: sessionState.role,
            employeeId: sessionState.employeeId,
            name: 'Test User',
          },
        }
      : null,
}))

describe('OPT-03B.4D: Document Soft Delete & Storage Integrity', () => {
  const tag = `opt03b4d_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
  let instituteId = ''
  let otherCompanyId = ''
  let saUserId = ''
  let caOtherId = ''
  let studentId = ''
  let draftId = ''
  const fileKeysToClean: string[] = []

  beforeEach(async () => {
    process.env.ENABLE_DEMO_MODULES = 'true'
    process.env.ENABLE_INSTITUTE = 'true'
    process.env.ALLOW_MOCK_DOCUMENT_STORAGE = 'true'

    const inst = await db.company.create({
      data: { name: `Inst ${tag}`, code: `IN_${tag.slice(-6)}`.toUpperCase(), type: 'INSTITUTE' },
    })
    const other = await db.company.create({
      data: { name: `Other ${tag}`, code: `OT_${tag.slice(-6)}`.toUpperCase(), type: 'NORMAL' },
    })
    instituteId = inst.id
    otherCompanyId = other.id

    const sa = await db.user.create({
      data: { email: `sa_${tag}@test.local`, name: 'SA', role: ROLES.SUPER_ADMIN, passwordHash: 'x', isActive: true },
    })
    const caOther = await db.user.create({
      data: { email: `ca_${tag}@test.local`, name: 'CA Other', role: ROLES.COMPANY_ADMIN, passwordHash: 'x', isActive: true },
    })
    saUserId = sa.id
    caOtherId = caOther.id
    await db.userCompanyScope.create({ data: { userId: caOtherId, companyId: otherCompanyId } })

    const student = await db.student.create({
      data: {
        companyId: instituteId,
        code: `STU_${tag.slice(-8)}`.toUpperCase(),
        name: 'Soft Delete Student',
        createdById: saUserId,
        updatedById: saUserId,
      },
    })
    studentId = student.id

    const draft = await db.studentDraft.create({
      data: {
        companyId: instituteId,
        status: 'DRAFT',
        currentStep: 'DOCUMENTS',
        createdById: saUserId,
        updatedById: saUserId,
        payload: {},
      },
    })
    draftId = draft.id
  })

  afterEach(async () => {
    for (const key of fileKeysToClean.splice(0)) {
      try {
        deleteMockObject(key)
      } catch {
        // ignore cleanup errors
      }
    }
    await db.auditLog.deleteMany({ where: { companyId: { in: [instituteId, otherCompanyId] } } })
    await db.document.deleteMany({ where: { ownerId: { in: [studentId, draftId] } } })
    await db.studentDraft.deleteMany({ where: { id: draftId } })
    await db.student.deleteMany({ where: { id: studentId } })
    await db.userCompanyScope.deleteMany({ where: { companyId: otherCompanyId } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, caOtherId] } } })
    await db.company.deleteMany({ where: { id: { in: [instituteId, otherCompanyId] } } })
  })

  it('soft-deletes student doc, preserves storage object & replacement link, hides from reads/downloads/counts, handles duplicate deletes', async () => {
    const oldKey = `students/${studentId}/resume/old-${tag}.pdf`
    const newKey = `students/${studentId}/resume/new-${tag}.pdf`
    fileKeysToClean.push(oldKey, newKey)
    writeMockObject(oldKey, Buffer.from('%PDF-1.4 old'))
    writeMockObject(newKey, Buffer.from('%PDF-1.4 new'))

    const oldDoc = await db.document.create({
      data: {
        ownerType: 'STUDENT',
        ownerId: studentId,
        type: 'RESUME',
        fileKey: oldKey,
        fileName: 'old.pdf',
        mime: 'application/pdf',
        size: 12,
        uploadedBy: saUserId,
      },
    })
    const newDoc = await db.document.create({
      data: {
        ownerType: 'STUDENT',
        ownerId: studentId,
        type: 'RESUME',
        fileKey: newKey,
        fileName: 'new.pdf',
        mime: 'application/pdf',
        size: 12,
        uploadedBy: saUserId,
      },
    })

    // Cross-company admin MUST be denied
    sessionState.userId = caOtherId
    sessionState.role = ROLES.COMPANY_ADMIN
    const denied = await deleteStudentDoc(
      new Request(`http://localhost/api/students/${studentId}/documents/${oldDoc.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: studentId, documentId: oldDoc.id }) }
    )
    expect([403, 404]).toContain(denied.status)

    // Authorized soft delete with replacement history
    sessionState.userId = saUserId
    sessionState.role = ROLES.SUPER_ADMIN
    const res = await deleteStudentDoc(
      new Request(`http://localhost/api/students/${studentId}/documents/${oldDoc.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'REPLACED', replacedById: newDoc.id }),
      }),
      { params: Promise.resolve({ id: studentId, documentId: oldDoc.id }) }
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.softDeleted).toBe(true)

    // DB row & storage object STILL exist with replacement linkage
    const persisted = await db.document.findUnique({ where: { id: oldDoc.id } })
    expect(persisted).not.toBeNull()
    expect(persisted!.deletedAt).not.toBeNull()
    expect(persisted!.deletedById).toBe(saUserId)
    expect(persisted!.deleteReason).toBe('REPLACED')
    expect(persisted!.replacedById).toBe(newDoc.id)
    expect(readMockObject(oldKey)).not.toBeNull()

    // Duplicate delete returns 404 safely without mutating
    const dup = await deleteStudentDoc(
      new Request(`http://localhost/api/students/${studentId}/documents/${oldDoc.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: studentId, documentId: oldDoc.id }) }
    )
    expect(dup.status).toBe(404)

    // Excluded from listings, counts, and download
    const activeMeta = await listOwnedDocumentsMetadata('STUDENT', studentId, db)
    expect(activeMeta.map((d) => d.id)).toEqual([newDoc.id])

    const resumeCounts = await getStudentResumeCountsMap([studentId], db)
    expect(resumeCounts.get(studentId)).toBe(1)

    const listRes = await listDocuments(
      new Request(`http://localhost/api/documents?ownerType=STUDENT&ownerId=${studentId}`)
    )
    expect(((await listRes.json()).data as Array<{ id: string }>).map((d) => d.id)).toEqual([newDoc.id])

    const dlRes = await downloadDocument(
      new Request(`http://localhost/api/documents/${oldDoc.id}/download`),
      { params: Promise.resolve({ id: oldDoc.id }) }
    )
    expect(dlRes.status).toBe(404)

    // Audit record captured with companyId & SUCCESS outcome
    const audit = await db.auditLog.findFirst({
      where: { companyId: instituteId, entity: 'Student', entityId: studentId },
      orderBy: { createdAt: 'desc' },
    })
    expect(audit).not.toBeNull()
    expect(audit!.outcome).toBe('SUCCESS')
    expect(audit!.meta).toContain('DOCUMENT_SOFT_DELETE')

    // Student timeline must classify DOCUMENT_SOFT_DELETE as "Document removed"
    const history = buildStudentHistoryResponse({
      studentId,
      companyId: instituteId,
      ownedEducationIds: new Set(),
      ownedSkillIds: new Set(),
      ownedCertificationIds: new Set(),
      ownedDocumentIds: new Set([newDoc.id]),
      ownedPaymentIds: new Set(),
      includeFees: false,
      auditLogs: [
        {
          id: audit!.id,
          action: audit!.action,
          entity: audit!.entity,
          entityId: audit!.entityId,
          meta: audit!.meta,
          createdAt: audit!.createdAt,
          user: { name: 'SA', role: ROLES.SUPER_ADMIN },
        },
      ],
      enrollments: [],
      payments: [],
      page: 1,
      pageSize: 25,
    })
    expect(history.items[0]?.title).toBe('Document removed')
    expect(history.items[0]?.module).toBe('Documents')
    expect(history.items[0]?.summary).toContain('old.pdf')
  })

  it('soft-deletes draft documents individually and when discarding an unconverted draft without deleting storage bytes', async () => {
    const key1 = `student_drafts/${draftId}/resume/d1-${tag}.pdf`
    const key2 = `student_drafts/${draftId}/id_proof/d2-${tag}.pdf`
    fileKeysToClean.push(key1, key2)
    writeMockObject(key1, Buffer.from('%PDF-1.4 d1'))
    writeMockObject(key2, Buffer.from('%PDF-1.4 d2'))

    const doc1 = await db.document.create({
      data: {
        ownerType: 'STUDENT_DRAFT',
        ownerId: draftId,
        type: 'RESUME',
        fileKey: key1,
        fileName: 'd1.pdf',
        mime: 'application/pdf',
        size: 11,
        uploadedBy: saUserId,
      },
    })
    const doc2 = await db.document.create({
      data: {
        ownerType: 'STUDENT_DRAFT',
        ownerId: draftId,
        type: 'ID_PROOF',
        fileKey: key2,
        fileName: 'd2.pdf',
        mime: 'application/pdf',
        size: 11,
        uploadedBy: saUserId,
      },
    })

    sessionState.userId = saUserId
    sessionState.role = ROLES.SUPER_ADMIN
    const rm1 = await deleteDraftDoc(
      new Request(`http://localhost/api/student-drafts/${draftId}/documents/${doc1.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: draftId, documentId: doc1.id }) }
    )
    expect(rm1.status).toBe(200)
    expect(readMockObject(key1)).not.toBeNull()

    const rmDraft = await deleteDraft(
      new Request(`http://localhost/api/student-drafts/${draftId}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: draftId }) }
    )
    expect(rmDraft.status).toBe(200)
    const rmDraftJson = await rmDraft.json()
    expect(rmDraftJson.softDeletedDocumentCount).toBe(1)

    // Both metadata rows & storage bytes preserved
    const after1 = await db.document.findUnique({ where: { id: doc1.id } })
    const after2 = await db.document.findUnique({ where: { id: doc2.id } })
    expect(after1?.deletedAt).not.toBeNull()
    expect(after2?.deletedAt).not.toBeNull()
    expect(after2?.deleteReason).toBe('DRAFT_DISCARDED')
    expect(readMockObject(key2)).not.toBeNull()
  })
})
