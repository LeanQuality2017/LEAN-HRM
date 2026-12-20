import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'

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
import { AUDIT_ACTIONS } from '@/lib/constants'
import { assertStudentResumeReadyForPlacement } from '@/lib/institute/student-documents'
import { GET as studentsGET, PATCH as studentsPATCH } from '@/app/api/students/route'
import { GET as studentByIdGET, PATCH as studentByIdPATCH } from '@/app/api/students/[id]/route'
import { POST as correctStudentIdPOST } from '@/app/api/students/[id]/correct-id/route'
import { GET as resumeReadinessGET } from '@/app/api/students/[id]/resume-readiness/route'
import { POST as archiveStudentPOST } from '@/app/api/students/[id]/archive/route'
import { POST as restoreStudentPOST } from '@/app/api/students/[id]/restore/route'
import { POST as educationsPOST } from '@/app/api/students/[id]/educations/route'
import {
  PATCH as educationItemPATCH,
  DELETE as educationItemDELETE,
} from '@/app/api/students/[id]/educations/[educationId]/route'
import { POST as skillsPOST } from '@/app/api/students/[id]/skills/route'
import {
  PATCH as skillItemPATCH,
  DELETE as skillItemDELETE,
} from '@/app/api/students/[id]/skills/[skillId]/route'
import { POST as certificationsPOST } from '@/app/api/students/[id]/certifications/route'
import {
  PATCH as certificationItemPATCH,
  DELETE as certificationItemDELETE,
} from '@/app/api/students/[id]/certifications/[certificationId]/route'
import { GET as draftsGET, POST as draftsPOST } from '@/app/api/student-drafts/route'
import {
  GET as draftByIdGET,
  PATCH as draftByIdPATCH,
  DELETE as draftByIdDELETE,
} from '@/app/api/student-drafts/[id]/route'
import { POST as draftSubmitPOST } from '@/app/api/student-drafts/[id]/submit/route'
import { POST as presignPOST } from '@/app/api/documents/presign/route'
import { GET as documentsGET } from '@/app/api/documents/route'
import { POST as feesPOST } from '@/app/api/fees/route'
import { GET as exportGET } from '@/app/api/export/[type]/route'

function jsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

describe('Phase 02A: Student Registration, Drafts, Complete Profile & ID Correction (unihr_test)', () => {
  const suffix = `p2a_${Date.now().toString().slice(-6)}`
  const ybwId = `cmp_ybw_${suffix}`
  const lqsId = `cmp_lqs_${suffix}`

  const saUserId = `u_sa_${suffix}`
  const ybwAdminId = `u_ca_${suffix}`
  const ybwHrId = `u_hr_${suffix}`
  const lqsHrId = `u_lqshr_${suffix}`
  const mgrUserId = `u_mgr_${suffix}`
  const empUserId = `u_emp_${suffix}`
  const mgrEmpId = `e_mgr_${suffix}`
  const empEmpId = `e_emp_${suffix}`

  let courseId = ''
  let batchId = ''
  let assessmentId = ''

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
        { id: saUserId, email: `sa_${suffix}@p2a.test`, name: 'Super Admin', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: ybwAdminId, email: `ca_${suffix}@p2a.test`, name: 'YBW Admin', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: ybwHrId, email: `hr_${suffix}@p2a.test`, name: 'YBW HR', role: 'HR', passwordHash: 'x', isActive: true },
        { id: lqsHrId, email: `lqshr_${suffix}@p2a.test`, name: 'LQS HR', role: 'HR', passwordHash: 'x', isActive: true },
        { id: mgrUserId, email: `mgr_${suffix}@p2a.test`, name: 'Manager', role: 'MANAGER', passwordHash: 'x', isActive: true },
        { id: empUserId, email: `emp_${suffix}@p2a.test`, name: 'Employee', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: ybwAdminId, companyId: ybwId },
        { userId: ybwHrId, companyId: ybwId },
        { userId: lqsHrId, companyId: lqsId },
      ],
    })

    await db.employee.createMany({
      data: [
        { id: mgrEmpId, userId: mgrUserId, employeeCode: `M_${suffix}`, status: 'ACTIVE' },
        { id: empEmpId, userId: empUserId, employeeCode: `E_${suffix}`, status: 'ACTIVE' },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: mgrEmpId, companyId: ybwId, isPrimary: true },
        { employeeId: empEmpId, companyId: ybwId, isPrimary: true },
      ],
    })

    const course = await db.course.create({
      data: {
        companyId: ybwId,
        name: `Full Stack ${suffix}`,
        code: `FS_${suffix}`,
        durationWeeks: 16,
        fee: new Prisma.Decimal('60000.00'),
      },
    })
    courseId = course.id

    const batch = await db.batch.create({
      data: {
        companyId: ybwId,
        courseId,
        name: `FS-Batch-${suffix}`,
        startDate: new Date('2026-06-01T00:00:00.000Z'),
        capacity: 20,
      },
    })
    batchId = batch.id

    const assessment = await db.assessment.create({
      data: {
        companyId: ybwId,
        batchId,
        title: `Module 1 Test ${suffix}`,
        date: new Date('2026-06-15T00:00:00.000Z'),
        maxScore: 100,
      },
    })
    assessmentId = assessment.id
  })

  afterAll(async () => {
    await db.document.deleteMany({
      where: { uploadedBy: { in: [saUserId, ybwAdminId, ybwHrId] } },
    })
    await db.auditLog.deleteMany({
      where: { userId: { in: [saUserId, ybwAdminId, ybwHrId, lqsHrId, mgrUserId, empUserId] } },
    })
    await db.studentDraft.deleteMany({ where: { companyId: ybwId } })
    await db.assessmentResult.deleteMany({ where: { companyId: ybwId } })
    await db.assessment.deleteMany({ where: { companyId: ybwId } })
    await db.feePayment.deleteMany({ where: { companyId: ybwId } })
    await db.studentEnrollment.deleteMany({ where: { companyId: ybwId } })
    await db.student.deleteMany({ where: { companyId: ybwId } })
    await db.batch.deleteMany({ where: { companyId: ybwId } })
    await db.course.deleteMany({ where: { companyId: ybwId } })
    await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: [mgrEmpId, empEmpId] } } })
    await db.employee.deleteMany({ where: { id: { in: [mgrEmpId, empEmpId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [ybwId, lqsId] } } })
    await db.company.deleteMany({ where: { id: { in: [ybwId, lqsId] } } })
    await db.user.deleteMany({
      where: { id: { in: [saUserId, ybwAdminId, ybwHrId, lqsHrId, mgrUserId, empUserId] } },
    })
    await db.$disconnect()
  })

  it('supports draft lifecycle: partial save, resume, optimistic conflict, exclusion from lists, failed submit recovery, and atomic conversion', async () => {
    currentAuthUser = { id: ybwHrId, role: 'HR', employeeId: null }
    const candidateEmail = `Draft.Candidate.${suffix}@Example.COM`
    const candidateName = `Draft Candidate ${suffix}`
    const candidateUserFilter = {
      OR: [
        { email: { equals: candidateEmail, mode: 'insensitive' as const } },
        { name: candidateName },
      ],
    }
    expect(await db.user.count({ where: candidateUserFilter })).toBe(0)

    // 1. Create partial draft without Student ID or phone
    const createDraftRes = await draftsPOST(
      jsonReq('http://localhost:3001/api/student-drafts', 'POST', {
        companyId: ybwId,
        currentStep: 'PERSONAL',
        data: {
          name: candidateName,
          registrationSource: 'REFERRAL',
        },
      })
    )
    expect(createDraftRes.status).toBe(201)
    const draft1 = (await createDraftRes.json()).data
    expect(draft1.version).toBe(1)
    expect(draft1.reservedCode).toBeNull()

    // 2. Draft MUST NOT appear in official student lists, exports, or active counts
    const studentListBeforeSubmit = await (
      await studentsGET(new Request('http://localhost:3001/api/students'))
    ).json()
    expect(
      studentListBeforeSubmit.data.some((s: { name: string }) => s.name === candidateName)
    ).toBe(false)
    const csvBeforeSubmit = await (
      await exportGET(new Request('http://localhost:3001/api/export/students'), {
        params: Promise.resolve({ type: 'students' }),
      })
    ).text()
    expect(csvBeforeSubmit).not.toContain(candidateName)

    // 3. Resume draft list & single draft fetch
    const draftListRes = await (
      await draftsGET(new Request('http://localhost:3001/api/student-drafts'))
    ).json()
    expect(draftListRes.data.some((d: { id: string }) => d.id === draft1.id)).toBe(true)

    // 4. Sequential update (Step 2: Contact & Draft ID with leading zeros)
    const draftCode = `00405-${suffix}`
    const patch1Res = await draftByIdPATCH(
      jsonReq(`http://localhost:3001/api/student-drafts/${draft1.id}`, 'PATCH', {
        expectedVersion: 1,
        currentStep: 'CONTACT',
        data: {
          code: `  ${draftCode}  `,
          email: candidateEmail,
          city: 'Pune',
          postalCode: '011001',
        },
      }),
      { params: Promise.resolve({ id: draft1.id }) }
    )
    expect(patch1Res.status).toBe(200)
    const patched1 = (await patch1Res.json()).data
    expect(patched1.version).toBe(2)
    expect(patched1.reservedCode).toBe(draftCode)

    // 5. Stale update with old version=1 is rejected (409)
    const staleRes = await draftByIdPATCH(
      jsonReq(`http://localhost:3001/api/student-drafts/${draft1.id}`, 'PATCH', {
        expectedVersion: 1,
        data: { city: 'Mumbai' },
      }),
      { params: Promise.resolve({ id: draft1.id }) }
    )
    expect(staleRes.status).toBe(409)
    expect((await staleRes.json()).code).toBe('STALE_DRAFT')

    // 6. Another draft cannot reserve the same active draft Student ID (409)
    const collidingDraftRes = await draftsPOST(
      jsonReq('http://localhost:3001/api/student-drafts', 'POST', {
        companyId: ybwId,
        data: { code: draftCode, name: 'Collision Draft' },
      })
    )
    expect(collidingDraftRes.status).toBe(409)

    // 7. Failed final submission (missing primary mobile) returns 400 with field issues and preserves draft intact
    const failedSubmitRes = await draftSubmitPOST(
      jsonReq(`http://localhost:3001/api/student-drafts/${draft1.id}/submit`, 'POST', {
        expectedVersion: 2,
      }),
      { params: Promise.resolve({ id: draft1.id }) }
    )
    expect(failedSubmitRes.status).toBe(400)
    const failedSubmitJson = await failedSubmitRes.json()
    expect(failedSubmitJson.field).toBe('phone')
    expect(Array.isArray(failedSubmitJson.issues)).toBe(true)

    const recoveredDraft = await (
      await draftByIdGET(new Request(`http://localhost:3001/api/student-drafts/${draft1.id}`), {
        params: Promise.resolve({ id: draft1.id }),
      })
    ).json()
    expect(recoveredDraft.data.status).toBe('DRAFT')
    expect(recoveredDraft.data.reservedCode).toBe(draftCode)

    // 8. Upload educational certificate (not resume) during draft
    const certPresignRes = await presignPOST(
      jsonReq('http://localhost:3001/api/documents/presign', 'POST', {
        ownerType: 'STUDENT_DRAFT',
        ownerId: draft1.id,
        type: 'EDUCATION_CERTIFICATE',
        fileName: 'degree.pdf',
        mime: 'application/pdf',
        size: 1024,
      })
    )
    expect(certPresignRes.status).toBe(200)

    // 9. Successful final submission WITHOUT resume and WITHOUT batch (courseId only)
    const submitRes = await draftSubmitPOST(
      jsonReq(`http://localhost:3001/api/student-drafts/${draft1.id}/submit`, 'POST', {
        expectedVersion: 2,
        data: {
          phone: '+91 98111-22334',
          courseId,
          trainingMode: 'HYBRID',
          educations: [
            {
              level: 'SSLC',
              boardOrUniversity: 'State Board',
              passingYear: 2018,
              gradingSystem: 'PERCENTAGE',
              scoreValue: '88.50',
            },
            {
              level: 'UG',
              degreeName: 'B.E. Computer Science',
              institution: 'Pune Institute',
              startYear: 2020,
              passingYear: 2024,
              academicStatus: 'COMPLETED',
              gradingSystem: 'CGPA',
              scoreValue: '8.65',
              maxScale: '10',
              activeBacklogs: 0,
            },
          ],
          careerPreference: {
            experienceType: 'EXPERIENCED',
            totalExperienceYears: '1.5',
            previousCompany: 'Beta Labs',
            previousDesignation: 'Intern',
            currentCtcAmount: '25000',
            currentCtcFrequency: 'MONTHLY',
            expectedCtcAmount: '600000',
            expectedCtcFrequency: 'ANNUAL',
            preferredJobRoles: ['Full Stack Engineer', 'Backend Developer'],
            preferredLocations: ['Pune', 'Bengaluru'],
            willingToRelocate: true,
            availabilityStatus: 'IMMEDIATE',
          },
          skills: [
            { name: 'TypeScript', category: 'Language', proficiencyLevel: 'ADVANCED', duration: '2 years' },
            { name: 'PostgreSQL', category: 'Database', proficiencyLevel: 'INTERMEDIATE' },
          ],
          certifications: [
            { name: 'SQL Specialist', provider: 'Coursera', completionDate: '2025-05-10' },
          ],
          languagesKnown: ['English', 'Hindi', 'english'],
          linkedinUrl: 'https://linkedin.com/in/draft-candidate',
        },
      }),
      { params: Promise.resolve({ id: draft1.id }) }
    )
    expect(submitRes.status).toBe(201)
    const submitted = (await submitRes.json()).data
    const studentId = submitted.student.id as string

    expect(submitted.student.code).toBe(draftCode)
    expect(submitted.student.phone).toBe('+919811122334')
    expect(submitted.student.postalCode).toBe('011001')
    expect(submitted.student.intendedCourseId).toBe(courseId)
    expect(submitted.student.enrollments).toHaveLength(0)
    expect(submitted.student.educations).toHaveLength(2)
    expect(submitted.student.skills).toHaveLength(2)
    expect(submitted.student.certifications).toHaveLength(1)
    expect(submitted.student.languagesKnown).toEqual(['English', 'Hindi'])
    expect(submitted.student.careerPreference.currentCtcAmount).toBe('25000.00')
    expect(submitted.student.careerPreference.currentCtcFrequency).toBe('MONTHLY')
    expect(submitted.student.careerPreference.expectedCtcAmount).toBe('600000.00')
    expect(submitted.student.careerPreference.expectedCtcFrequency).toBe('ANNUAL')

    // Document ownership transferred from draft to submitted student without exposing fileKey
    expect(submitted.student.documents).toHaveLength(1)
    expect(submitted.student.documents[0].ownerType).toBe('STUDENT')
    expect(submitted.student.documents[0]).not.toHaveProperty('fileKey')

    // Registration without resume succeeded, and readiness check returns pending
    expect(submitted.student.resumeAvailability.hasResume).toBe(false)
    expect(submitted.student.resumeAvailability.placementReady).toBe(false)
    expect(submitted.student.resumeAvailability.status).toBe('PENDING_RESUME')

    // No User account created for submitted student
    expect(submitted.student).not.toHaveProperty('userId')
    expect(await db.user.count({ where: candidateUserFilter })).toBe(0)

    // 10. Repeated final submission is blocked (409) and creates no duplicates
    const repeatSubmitRes = await draftSubmitPOST(
      jsonReq(`http://localhost:3001/api/student-drafts/${draft1.id}/submit`, 'POST', {}),
      { params: Promise.resolve({ id: draft1.id }) }
    )
    expect(repeatSubmitRes.status).toBe(409)
    expect((await repeatSubmitRes.json()).code).toBe('ALREADY_SUBMITTED')
    expect(await db.student.count({ where: { code: draftCode } })).toBe(1)

    // 11. Discarding a converted draft is rejected (409)
    const delConvertedRes = await draftByIdDELETE(
      new Request(`http://localhost:3001/api/student-drafts/${draft1.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: draft1.id }) }
    )
    expect(delConvertedRes.status).toBe(409)
  })

  it('enforces granular education/skill/certification CRUD, email editing, and resume readiness gate', async () => {
    currentAuthUser = { id: ybwAdminId, role: 'COMPANY_ADMIN', employeeId: null }

    const createRes = await draftsPOST(
      jsonReq('http://localhost:3001/api/student-drafts', 'POST', {
        companyId: ybwId,
        data: {
          code: `00777-${suffix}`,
          name: 'Profile Granular Student',
          phone: '09988776655',
          batchId,
          educations: [{ level: 'SSLC', passingYear: 2017 }],
          skills: [{ name: 'Python' }],
          certifications: [{ name: 'Python Basics', provider: 'YBW' }],
        },
      })
    )
    const draftId = (await createRes.json()).data.id as string
    const submitRes = await draftSubmitPOST(
      jsonReq(`http://localhost:3001/api/student-drafts/${draftId}/submit`, 'POST', {}),
      { params: Promise.resolve({ id: draftId }) }
    )
    expect(submitRes.status).toBe(201)
    const studentId = (await submitRes.json()).data.student.id as string

    // Email editing & clearing via PATCH /api/students/[id]
    const emailSetRes = await studentByIdPATCH(
      jsonReq(`http://localhost:3001/api/students/${studentId}`, 'PATCH', {
        email: '  Updated.Email@Example.COM  ',
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(emailSetRes.status).toBe(200)
    expect((await emailSetRes.json()).data.email).toBe('updated.email@example.com')

    const emailClearRes = await studentByIdPATCH(
      jsonReq(`http://localhost:3001/api/students/${studentId}`, 'PATCH', { email: '' }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(emailClearRes.status).toBe(200)
    expect((await emailClearRes.json()).data.email).toBeNull()

    // Add, edit, and delete individual education entry without replacing SSLC
    const addEduRes = await educationsPOST(
      jsonReq(`http://localhost:3001/api/students/${studentId}/educations`, 'POST', {
        level: 'UG',
        degreeName: 'B.Sc IT',
        passingYear: 2022,
        gradingSystem: 'PERCENTAGE',
        scoreValue: '75',
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(addEduRes.status).toBe(201)
    const ugId = (await addEduRes.json()).data.id as string

    const patchEduRes = await educationItemPATCH(
      jsonReq(`http://localhost:3001/api/students/${studentId}/educations/${ugId}`, 'PATCH', {
        scoreValue: '78.5',
      }),
      { params: Promise.resolve({ id: studentId, educationId: ugId }) }
    )
    expect(patchEduRes.status).toBe(200)
    expect((await patchEduRes.json()).data.scoreValue).toBe('78.50')

    const delEduRes = await educationItemDELETE(
      new Request(`http://localhost:3001/api/students/${studentId}/educations/${ugId}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: studentId, educationId: ugId }) }
    )
    expect(delEduRes.status).toBe(200)

    const profileAfterEdu = await (
      await studentByIdGET(new Request(`http://localhost:3001/api/students/${studentId}`), {
        params: Promise.resolve({ id: studentId }),
      })
    ).json()
    expect(profileAfterEdu.data.educations).toHaveLength(1)
    expect(profileAfterEdu.data.educations[0].level).toBe('SSLC')

    // Skill case/whitespace duplicate rejected (409); add/edit/delete works
    const dupSkillRes = await skillsPOST(
      jsonReq(`http://localhost:3001/api/students/${studentId}/skills`, 'POST', {
        name: '  python ',
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(dupSkillRes.status).toBe(409)

    const addSkillRes = await skillsPOST(
      jsonReq(`http://localhost:3001/api/students/${studentId}/skills`, 'POST', {
        name: 'SQL',
        proficiencyLevel: 'INTERMEDIATE',
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(addSkillRes.status).toBe(201)
    const sqlId = (await addSkillRes.json()).data.id as string
    expect(
      (
        await skillItemPATCH(
          jsonReq(`http://localhost:3001/api/students/${studentId}/skills/${sqlId}`, 'PATCH', {
            proficiencyLevel: 'ADVANCED',
          }),
          { params: Promise.resolve({ id: studentId, skillId: sqlId }) }
        )
      ).status
    ).toBe(200)
    expect(
      (
        await skillItemDELETE(
          new Request(`http://localhost:3001/api/students/${studentId}/skills/${sqlId}`, {
            method: 'DELETE',
          }),
          { params: Promise.resolve({ id: studentId, skillId: sqlId }) }
        )
      ).status
    ).toBe(200)

    // Certifications add/edit/delete
    const addCertRes = await certificationsPOST(
      jsonReq(`http://localhost:3001/api/students/${studentId}/certifications`, 'POST', {
        name: 'AWS CCP',
        provider: 'AWS',
      }),
      { params: Promise.resolve({ id: studentId }) }
    )
    expect(addCertRes.status).toBe(201)
    const certId = (await addCertRes.json()).data.id as string
    expect(
      (
        await certificationItemPATCH(
          jsonReq(
            `http://localhost:3001/api/students/${studentId}/certifications/${certId}`,
            'PATCH',
            { completionDate: '2026-03-10' }
          ),
          { params: Promise.resolve({ id: studentId, certificationId: certId }) }
        )
      ).status
    ).toBe(200)
    expect(
      (
        await certificationItemDELETE(
          new Request(
            `http://localhost:3001/api/students/${studentId}/certifications/${certId}`,
            { method: 'DELETE' }
          ),
          { params: Promise.resolve({ id: studentId, certificationId: certId }) }
        )
      ).status
    ).toBe(200)

    // Resume readiness before vs after RESUME upload
    const pendingRes = await (
      await resumeReadinessGET(
        new Request(`http://localhost:3001/api/students/${studentId}/resume-readiness`),
        { params: Promise.resolve({ id: studentId }) }
      )
    ).json()
    expect(pendingRes.data.placementReady).toBe(false)
    await expect(assertStudentResumeReadyForPlacement(studentId, db)).rejects.toMatchObject({
      status: 409,
    })

    const resumePresignRes = await presignPOST(
      jsonReq('http://localhost:3001/api/documents/presign', 'POST', {
        ownerType: 'STUDENT',
        ownerId: studentId,
        type: 'RESUME',
        fileName: 'candidate-resume.pdf',
        mime: 'application/pdf',
        size: 4096,
      })
    )
    expect(resumePresignRes.status).toBe(200)

    const readyRes = await (
      await resumeReadinessGET(
        new Request(`http://localhost:3001/api/students/${studentId}/resume-readiness`),
        { params: Promise.resolve({ id: studentId }) }
      )
    ).json()
    expect(readyRes.data.hasResume).toBe(true)
    expect(readyRes.data.placementReady).toBe(true)
    expect(readyRes.data.status).toBe('READY')
    await expect(assertStudentResumeReadyForPlacement(studentId, db)).resolves.toMatchObject({
      placementReady: true,
    })
  })

  it('enforces Student ID locking, SUPER_ADMIN-only audited correction, archived ID reservation, and preserves related records', async () => {
    currentAuthUser = { id: ybwHrId, role: 'HR', employeeId: null }

    // Create an archived student whose ID must stay reserved
    const archDraftRes = await draftsPOST(
      jsonReq('http://localhost:3001/api/student-drafts', 'POST', {
        companyId: ybwId,
        data: { code: `ARCH-${suffix}`, name: 'Archived Owner', phone: '9876543210' },
      })
    )
    const archDraftId = (await archDraftRes.json()).data.id as string
    const archSubRes = await draftSubmitPOST(
      jsonReq(`http://localhost:3001/api/student-drafts/${archDraftId}/submit`, 'POST', {}),
      { params: Promise.resolve({ id: archDraftId }) }
    )
    const archivedStudentId = (await archSubRes.json()).data.student.id as string
    await archiveStudentPOST(
      new Request(`http://localhost:3001/api/students/${archivedStudentId}/archive`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: archivedStudentId }) }
    )

    // Create main student with batch enrollment, fee payment, assessment result, document, education, skill
    const mainDraftRes = await draftsPOST(
      jsonReq('http://localhost:3001/api/student-drafts', 'POST', {
        companyId: ybwId,
        data: {
          code: `ORIG-${suffix}`,
          name: 'Correction Target',
          phone: '09123456789',
          batchId,
          educations: [{ level: 'UG', degreeName: 'BCA' }],
          skills: [{ name: 'Java' }],
        },
      })
    )
    const mainDraftId = (await mainDraftRes.json()).data.id as string
    const mainSubRes = await draftSubmitPOST(
      jsonReq(`http://localhost:3001/api/student-drafts/${mainDraftId}/submit`, 'POST', {}),
      { params: Promise.resolve({ id: mainDraftId }) }
    )
    const stuId = (await mainSubRes.json()).data.student.id as string

    currentAuthUser = { id: ybwAdminId, role: 'COMPANY_ADMIN', employeeId: null }
    const feeResponse = await feesPOST(
      jsonReq('http://localhost:3001/api/fees', 'POST', {
        studentId: stuId,
        courseId,
        amount: 10000,
        method: 'UPI',
        reference: `FEE-${suffix}`,
      })
    )
    currentAuthUser = { id: ybwHrId, role: 'HR', employeeId: null }
    expect(feeResponse.status).toBe(201)
    await db.assessmentResult.create({
      data: {
        companyId: ybwId,
        assessmentId,
        studentId: stuId,
        score: 88,
      },
    })
    await presignPOST(
      jsonReq('http://localhost:3001/api/documents/presign', 'POST', {
        ownerType: 'STUDENT',
        ownerId: stuId,
        type: 'RESUME',
        fileName: 'orig-resume.pdf',
        mime: 'application/pdf',
        size: 2048,
      })
    )

    // HR and COMPANY_ADMIN cannot change submitted Student ID via PATCH or correct-id
    for (const actor of [
      { id: ybwHrId, role: 'HR', employeeId: null },
      { id: ybwAdminId, role: 'COMPANY_ADMIN', employeeId: null },
    ]) {
      currentAuthUser = actor
      expect(
        (
          await studentsPATCH(
            jsonReq(`http://localhost:3001/api/students?id=${stuId}`, 'PATCH', {
              code: `HACK-${suffix}`,
            })
          )
        ).status
      ).toBe(403)
      expect(
        (
          await studentByIdPATCH(
            jsonReq(`http://localhost:3001/api/students/${stuId}`, 'PATCH', {
              code: `HACK-${suffix}`,
            }),
            { params: Promise.resolve({ id: stuId }) }
          )
        ).status
      ).toBe(403)
      expect(
        (
          await correctStudentIdPOST(
            jsonReq(`http://localhost:3001/api/students/${stuId}/correct-id`, 'POST', {
              newCode: `HACK-${suffix}`,
              reason: 'Unauthorized change',
            }),
            { params: Promise.resolve({ id: stuId }) }
          )
        ).status
      ).toBe(403)
    }

    // SUPER_ADMIN cannot bypass reason/audit through ordinary PATCH
    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
    expect(
      (
        await studentByIdPATCH(
          jsonReq(`http://localhost:3001/api/students/${stuId}`, 'PATCH', {
            code: `BYPASS-${suffix}`,
          }),
          { params: Promise.resolve({ id: stuId }) }
        )
      ).status
    ).toBe(400)

    // SUPER_ADMIN correction requires reason & rejects archived Student ID reservation
    expect(
      (
        await correctStudentIdPOST(
          jsonReq(`http://localhost:3001/api/students/${stuId}/correct-id`, 'POST', {
            newCode: `00900-${suffix}`,
            reason: 'bad',
          }),
          { params: Promise.resolve({ id: stuId }) }
        )
      ).status
    ).toBe(400)

    expect(
      (
        await correctStudentIdPOST(
          jsonReq(`http://localhost:3001/api/students/${stuId}/correct-id`, 'POST', {
            newCode: `ARCH-${suffix}`,
            reason: 'Attempt to reuse archived ID',
          }),
          { params: Promise.resolve({ id: stuId }) }
        )
      ).status
    ).toBe(409)

    // Valid SUPER_ADMIN correction preserves PK and all related records + writes AuditLog
    const correctedCode = `00900-${suffix}`
    const correctRes = await correctStudentIdPOST(
      jsonReq(`http://localhost:3001/api/students/${stuId}/correct-id`, 'POST', {
        newCode: `  ${correctedCode}  `,
        reason: 'Fixed admission register typo',
      }),
      { params: Promise.resolve({ id: stuId }) }
    )
    expect(correctRes.status).toBe(200)
    const correctedJson = (await correctRes.json()).data
    expect(correctedJson.id).toBe(stuId)
    expect(correctedJson.code).toBe(correctedCode)

    const fullAfterCorrection = await (
      await studentByIdGET(new Request(`http://localhost:3001/api/students/${stuId}`), {
        params: Promise.resolve({ id: stuId }),
      })
    ).json()
    expect(fullAfterCorrection.data.id).toBe(stuId)
    expect(fullAfterCorrection.data.code).toBe(correctedCode)
    expect(fullAfterCorrection.data.enrollments).toHaveLength(1)
    expect(fullAfterCorrection.data.payments).toHaveLength(1)
    expect(fullAfterCorrection.data.results).toHaveLength(1)
    expect(fullAfterCorrection.data.educations).toHaveLength(1)
    expect(fullAfterCorrection.data.skills).toHaveLength(1)
    expect(fullAfterCorrection.data.documents).toHaveLength(1)

    const correctionAudit = await db.auditLog.findFirst({
      where: {
        entity: 'Student',
        entityId: stuId,
        action: AUDIT_ACTIONS.STUDENT_ID_CORRECT,
      },
      orderBy: { createdAt: 'desc' },
    })
    expect(correctionAudit).not.toBeNull()
    const meta = JSON.parse(correctionAudit!.meta || '{}') as Record<string, unknown>
    expect(meta.previousCode).toBe(`ORIG-${suffix}`)
    expect(meta.newCode).toBe(correctedCode)
    expect(meta.reason).toBe('Fixed admission register typo')
    expect(meta.actorId).toBe(saUserId)

    // Archive & restore preserve all Phase 02A profile data and block mutations while archived
    expect(
      (
        await archiveStudentPOST(
          new Request(`http://localhost:3001/api/students/${stuId}/archive`, { method: 'POST' }),
          { params: Promise.resolve({ id: stuId }) }
        )
      ).status
    ).toBe(200)
    expect(
      (
        await skillsPOST(
          jsonReq(`http://localhost:3001/api/students/${stuId}/skills`, 'POST', { name: 'Docker' }),
          { params: Promise.resolve({ id: stuId }) }
        )
      ).status
    ).toBe(409)

    expect(
      (
        await restoreStudentPOST(
          new Request(`http://localhost:3001/api/students/${stuId}/restore`, { method: 'POST' }),
          { params: Promise.resolve({ id: stuId }) }
        )
      ).status
    ).toBe(200)

    // Non-YBW HR, MANAGER, EMPLOYEE denied across draft and profile APIs
    for (const denied of [
      { id: lqsHrId, role: 'HR', employeeId: null },
      { id: mgrUserId, role: 'MANAGER', employeeId: mgrEmpId },
      { id: empUserId, role: 'EMPLOYEE', employeeId: empEmpId },
    ]) {
      currentAuthUser = denied
      expect((await draftsGET(new Request('http://localhost:3001/api/student-drafts'))).status).toBe(403)
      expect(
        (
          await draftsPOST(
            jsonReq('http://localhost:3001/api/student-drafts', 'POST', {
              companyId: ybwId,
              data: { name: 'Denied' },
            })
          )
        ).status
      ).toBe(403)
      expect(
        (
          await studentByIdGET(new Request(`http://localhost:3001/api/students/${stuId}`), {
            params: Promise.resolve({ id: stuId }),
          })
        ).status
      ).toBe(403)
      expect(
        (
          await documentsGET(
            new Request(`http://localhost:3001/api/documents?ownerType=STUDENT&ownerId=${stuId}`)
          )
        ).status
      ).toBe(403)
    }
  })
})
