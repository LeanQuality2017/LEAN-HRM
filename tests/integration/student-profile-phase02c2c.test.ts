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
import { buildMockUploadUrl, readMockObject } from '@/lib/documents/mock-storage'
import { GET as studentByIdGET, PATCH as studentByIdPATCH } from '@/app/api/students/[id]/route'
import { POST as correctStudentIdPOST } from '@/app/api/students/[id]/correct-id/route'
import { POST as educationsPOST } from '@/app/api/students/[id]/educations/route'
import {
  PATCH as educationItemPATCH,
  DELETE as educationItemDELETE,
} from '@/app/api/students/[id]/educations/[educationId]/route'
import { POST as skillsPOST } from '@/app/api/students/[id]/skills/route'
import { PATCH as skillItemPATCH } from '@/app/api/students/[id]/skills/[skillId]/route'
import { POST as certificationsPOST } from '@/app/api/students/[id]/certifications/route'
import { PATCH as certificationItemPATCH } from '@/app/api/students/[id]/certifications/[certificationId]/route'
import { POST as presignPOST } from '@/app/api/documents/presign/route'
import { PUT as mockUploadPUT } from '@/app/api/documents/mock-upload/route'
import { GET as documentDownloadGET } from '@/app/api/documents/[id]/download/route'
import { DELETE as studentDocumentDELETE } from '@/app/api/students/[id]/documents/[documentId]/route'

function jsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

describe('Phase 02C.2C: Section-wise editing, concurrency & real mock document storage (unihr_test)', () => {
  const suffix = `p2c2c_${Date.now().toString().slice(-6)}`
  const ybwId = `cmp_ybw_${suffix}`
  const lqsId = `cmp_lqs_${suffix}`
  const saUserId = `u_sa_${suffix}`
  const hrUserId = `u_hr_${suffix}`
  const otherHrId = `u_oth_${suffix}`
  const courseId = `crs_${suffix}`
  const studentId = `stu_${suffix}`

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
        { id: saUserId, email: `sa_${suffix}@2c2c.test`, name: 'Helium Admin', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrUserId, email: `hr_${suffix}@2c2c.test`, name: 'Neon HR', role: 'HR', passwordHash: 'x', isActive: true },
        { id: otherHrId, email: `oth_${suffix}@2c2c.test`, name: 'Argon HR', role: 'HR', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: hrUserId, companyId: ybwId },
        { userId: otherHrId, companyId: lqsId },
      ],
    })

    await db.course.create({
      data: { id: courseId, companyId: ybwId, name: 'Polymer Science', code: `PLY_${suffix}` },
    })

    await db.student.create({
      data: {
        id: studentId,
        companyId: ybwId,
        code: `0079-${suffix}`,
        name: 'Titanium Carbon',
        phone: '09840012345',
        alternatePhone: '09840099999',
        email: 'titanium@synthetic.test',
        postalCode: '012345',
        status: 'ENROLLED',
      },
    })
  })

  afterAll(async () => {
    await db.document.deleteMany({ where: { ownerType: 'STUDENT', ownerId: studentId } })
    await db.student.deleteMany({ where: { companyId: ybwId } })
    await db.course.deleteMany({ where: { companyId: ybwId } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: [hrUserId, otherHrId] } } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, hrUserId, otherHrId] } } })
    await db.company.deleteMany({ where: { id: { in: [ybwId, lqsId] } } })
  })

  it('preserves omitted fields, supports intentional null clearing, leading zeros & optimistic concurrency 409', async () => {
    currentAuthUser = { id: hrUserId, role: 'HR', employeeId: null }

    const getRes = await studentByIdGET(
      new Request(`http://localhost/api/students/${studentId}`),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(getRes.status).toBe(200)
    const initial = (await getRes.json()).data as { updatedAt: string }

    // Update Contact Details only (clear alternatePhone intentionally, preserve leading zero phone & postalCode)
    const patchRes = await studentByIdPATCH(
      jsonReq(`http://localhost/api/students/${studentId}`, 'PATCH', {
        expectedUpdatedAt: initial.updatedAt,
        phone: '09840012345',
        alternatePhone: null,
        email: 'titanium@synthetic.test',
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(patchRes.status).toBe(200)
    const updated = (await patchRes.json()).data as {
      phone: string
      alternatePhone: string | null
      postalCode: string
      name: string
      updatedAt: string
    }
    expect(updated.phone).toBe('09840012345')
    expect(updated.alternatePhone).toBeNull()
    expect(updated.postalCode).toBe('012345')
    expect(updated.name).toBe('Titanium Carbon')

    // Stale expectedUpdatedAt must fail with 409 STALE_STUDENT
    const staleRes = await studentByIdPATCH(
      jsonReq(`http://localhost/api/students/${studentId}`, 'PATCH', {
        expectedUpdatedAt: initial.updatedAt,
        name: 'Stale Overwrite',
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(staleRes.status).toBe(409)
    const staleJson = (await staleRes.json()) as { code?: string }
    expect(staleJson.code).toBe('STALE_STUDENT')
  })

  it('restricts Student ID correction to SUPER_ADMIN and isolates other companies', async () => {
    currentAuthUser = { id: hrUserId, role: 'HR', employeeId: null }
    const hrRes = await correctStudentIdPOST(
      jsonReq(`http://localhost/api/students/${studentId}/correct-id`, 'POST', {
        newCode: `0080-${suffix}`,
        reason: 'Fixing leading zero typo',
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(hrRes.status).toBe(403)

    currentAuthUser = { id: otherHrId, role: 'HR', employeeId: null }
    const otherRes = await studentByIdPATCH(
      jsonReq(`http://localhost/api/students/${studentId}`, 'PATCH', { name: 'Blocked' }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(otherRes.status).toBe(403)

    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
    const saRes = await correctStudentIdPOST(
      jsonReq(`http://localhost/api/students/${studentId}/correct-id`, 'POST', {
        newCode: `0080-${suffix}`,
        reason: 'Verified correction by Super Admin',
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(saRes.status).toBe(200)
    expect((await saRes.json()).data.code).toBe(`0080-${suffix}`)
  })

  it('edits and deletes individual education entries without overwriting siblings', async () => {
    currentAuthUser = { id: hrUserId, role: 'HR', employeeId: null }

    const edu1Res = await educationsPOST(
      jsonReq(`http://localhost/api/students/${studentId}/educations`, 'POST', {
        level: 'UG',
        degreeName: 'B.Sc Chemistry',
        passingYear: 2023,
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(edu1Res.status).toBe(201)
    const edu1 = (await edu1Res.json()).data as { id: string }

    const edu2Res = await educationsPOST(
      jsonReq(`http://localhost/api/students/${studentId}/educations`, 'POST', {
        level: 'HSC',
        degreeName: 'HSC Science',
        passingYear: 2020,
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(edu2Res.status).toBe(201)
    const edu2 = (await edu2Res.json()).data as { id: string }

    const patchEdu = await educationItemPATCH(
      jsonReq(`http://localhost/api/students/${studentId}/educations/${edu1.id}`, 'PATCH', {
        institution: 'Elemental College',
      }),
      { params: Promise.resolve({ id: studentId, educationId: edu1.id }) }
    )
    expect(patchEdu.status).toBe(200)

    const delEdu = await educationItemDELETE(
      new Request(`http://localhost/api/students/${studentId}/educations/${edu2.id}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: studentId, educationId: edu2.id }) }
    )
    expect(delEdu.status).toBe(200)

    const remaining = await db.studentEducation.findMany({ where: { studentId } })
    expect(remaining).toHaveLength(1)
    expect(remaining[0].institution).toBe('Elemental College')
  })

  it('uploads real PDF bytes to mock storage, downloads exact bytes, handles missing files, and removes safely', async () => {
    currentAuthUser = { id: hrUserId, role: 'HR', employeeId: null }

    const pdfBytes = new TextEncoder().encode('%PDF-1.4\n% Titanium Resume Synthetic Bytes\n%%EOF\n')
    const presignRes = await presignPOST(
      jsonReq('http://localhost/api/documents/presign', 'POST', {
        ownerType: 'STUDENT',
        ownerId: studentId,
        type: 'RESUME',
        mime: 'application/pdf',
        size: pdfBytes.byteLength,
        fileName: 'titanium-resume.pdf',
      })
    )
    expect(presignRes.status).toBe(200)
    const presignJson = (await presignRes.json()).data as {
      document: { id: string; fileKey: string }
      uploadUrl: string
    }

    const mockUrl = presignJson.uploadUrl.startsWith('/')
      ? `http://localhost${presignJson.uploadUrl}`
      : `http://localhost${buildMockUploadUrl(presignJson.document.fileKey)}`
    const putRes = await mockUploadPUT(
      new Request(mockUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/pdf' },
        body: pdfBytes,
      })
    )
    expect(putRes.status).toBe(200)

    const dlRes = await documentDownloadGET(
      new Request(`http://localhost/api/documents/${presignJson.document.id}/download`),
      { params: Promise.resolve({ id: presignJson.document.id }) }
    )
    expect(dlRes.status).toBe(200)
    const downloadedBytes = new Uint8Array(await dlRes.arrayBuffer())
    expect(Buffer.from(downloadedBytes).equals(Buffer.from(pdfBytes))).toBe(true)

    // Delete student document & verify mock object cleanup
    const delRes = await studentDocumentDELETE(
      new Request(
        `http://localhost/api/students/${studentId}/documents/${presignJson.document.id}`,
        { method: 'DELETE' }
      ),
      { params: Promise.resolve({ id: studentId, documentId: presignJson.document.id }) }
    )
    expect(delRes.status).toBe(200)
    // OPT-03B.4D: soft-delete preserves metadata row and underlying storage object
    const softDeletedDoc = await db.document.findUnique({ where: { id: presignJson.document.id } })
    expect(softDeletedDoc?.deletedAt).not.toBeNull()
    expect(readMockObject(presignJson.document.fileKey)).not.toBeNull()

    // Missing file on disk must return 404 safely
    const orphanDoc = await db.document.create({
      data: {
        ownerType: 'STUDENT',
        ownerId: studentId,
        type: 'OTHER',
        fileKey: `students/${studentId}/other/missing-${suffix}.pdf`,
        fileName: 'missing.pdf',
        mime: 'application/pdf',
        size: 128,
        uploadedBy: hrUserId,
      },
    })
    const missingDl = await documentDownloadGET(
      new Request(`http://localhost/api/documents/${orphanDoc.id}/download`),
      { params: Promise.resolve({ id: orphanDoc.id }) }
    )
    expect(missingDl.status).toBe(404)
  })

  it('enforces atomic optimistic concurrency (409 STALE_STUDENT) under simultaneous Education, Skill & Certification PATCH updates', async () => {
    currentAuthUser = { id: hrUserId, role: 'HR', employeeId: null }

    const eduRes = await educationsPOST(
      jsonReq(`http://localhost/api/students/${studentId}/educations`, 'POST', {
        level: 'PG',
        degreeName: 'M.Sc Polymer Chemistry',
        passingYear: 2025,
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(eduRes.status).toBe(201)
    const edu = (await eduRes.json()).data as { id: string; updatedAt: string }

    const skillRes = await skillsPOST(
      jsonReq(`http://localhost/api/students/${studentId}/skills`, 'POST', {
        name: 'Spectrophotometry',
        category: 'Analytical',
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(skillRes.status).toBe(201)
    const skill = (await skillRes.json()).data as { id: string; updatedAt: string }

    const certRes = await certificationsPOST(
      jsonReq(`http://localhost/api/students/${studentId}/certifications`, 'POST', {
        name: 'GLP Safety Audit',
        provider: 'Inorganic Board',
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(certRes.status).toBe(201)
    const cert = (await certRes.json()).data as { id: string; updatedAt: string }

    // Malformed expectedUpdatedAt returns 400 cleanly
    const badEduTs = await educationItemPATCH(
      jsonReq(`http://localhost/api/students/${studentId}/educations/${edu.id}`, 'PATCH', {
        expectedUpdatedAt: 'not-a-timestamp',
        institution: 'Bad Timestamp Test',
      }),
      { params: Promise.resolve({ id: studentId, educationId: edu.id }) }
    )
    expect(badEduTs.status).toBe(400)

    // Simultaneous competing PATCH requests with the same expectedUpdatedAt
    const [eduWinA, eduWinB] = await Promise.all([
      educationItemPATCH(
        jsonReq(`http://localhost/api/students/${studentId}/educations/${edu.id}`, 'PATCH', {
          expectedUpdatedAt: edu.updatedAt,
          institution: 'Institute Alpha',
        }),
        { params: Promise.resolve({ id: studentId, educationId: edu.id }) }
      ),
      educationItemPATCH(
        jsonReq(`http://localhost/api/students/${studentId}/educations/${edu.id}`, 'PATCH', {
          expectedUpdatedAt: edu.updatedAt,
          institution: 'Institute Beta',
        }),
        { params: Promise.resolve({ id: studentId, educationId: edu.id }) }
      ),
    ])
    expect([eduWinA.status, eduWinB.status].sort()).toEqual([200, 409])
    const eduStaleBody = (eduWinA.status === 409 ? await eduWinA.json() : await eduWinB.json()) as { code?: string }
    expect(eduStaleBody.code).toBe('STALE_STUDENT')

    const [skillWinA, skillWinB] = await Promise.all([
      skillItemPATCH(
        jsonReq(`http://localhost/api/students/${studentId}/skills/${skill.id}`, 'PATCH', {
          expectedUpdatedAt: skill.updatedAt,
          duration: '3 years',
        }),
        { params: Promise.resolve({ id: studentId, skillId: skill.id }) }
      ),
      skillItemPATCH(
        jsonReq(`http://localhost/api/students/${studentId}/skills/${skill.id}`, 'PATCH', {
          expectedUpdatedAt: skill.updatedAt,
          duration: '5 years',
        }),
        { params: Promise.resolve({ id: studentId, skillId: skill.id }) }
      ),
    ])
    expect([skillWinA.status, skillWinB.status].sort()).toEqual([200, 409])

    const [certWinA, certWinB] = await Promise.all([
      certificationItemPATCH(
        jsonReq(`http://localhost/api/students/${studentId}/certifications/${cert.id}`, 'PATCH', {
          expectedUpdatedAt: cert.updatedAt,
          credentialId: 'CERT-WIN-A',
        }),
        { params: Promise.resolve({ id: studentId, certificationId: cert.id }) }
      ),
      certificationItemPATCH(
        jsonReq(`http://localhost/api/students/${studentId}/certifications/${cert.id}`, 'PATCH', {
          expectedUpdatedAt: cert.updatedAt,
          credentialId: 'CERT-WIN-B',
        }),
        { params: Promise.resolve({ id: studentId, certificationId: cert.id }) }
      ),
    ])
    expect([certWinA.status, certWinB.status].sort()).toEqual([200, 409])
  })
})
