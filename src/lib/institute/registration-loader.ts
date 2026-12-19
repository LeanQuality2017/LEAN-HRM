import { db } from '@/lib/db'
import { buildInstituteCompanyFilter, getInstituteScope } from '@/lib/institute/scope'
import {
  getStudentResumeReadiness,
  listOwnedDocumentsMetadata,
} from '@/lib/institute/student-documents'
import { serializeMoney } from '@/lib/shared/money'
import type { AuthContext } from '@/lib/api-auth'
import type {
  BatchOption,
  CourseOption,
  InstituteCompanyOption,
  SubmittedStudentConfirmation,
} from '@/components/institute/students/registration-types'
import type { InitialDraftRecord } from '@/components/institute/students/use-student-draft'

export async function loadRegistrationOptions(
  auth: Pick<AuthContext, 'userId' | 'role'>
): Promise<{
  scopeIds: string[] | null
  companies: InstituteCompanyOption[]
  courses: CourseOption[]
  batches: BatchOption[]
}> {
  const scopeIds = await getInstituteScope(auth)
  const scopeFilter = buildInstituteCompanyFilter(scopeIds)

  const [companies, courses, batches] = await Promise.all([
    db.company.findMany({
      where: {
        type: 'INSTITUTE',
        isActive: true,
        ...(scopeIds !== null ? { id: { in: scopeIds } } : {}),
      },
      select: { id: true, code: true, name: true },
      orderBy: { code: 'asc' },
    }),
    db.course.findMany({
      where: scopeFilter,
      orderBy: { name: 'asc' },
      select: {
        id: true,
        companyId: true,
        code: true,
        name: true,
        durationWeeks: true,
        fee: true,
      },
    }),
    db.batch.findMany({
      where: scopeFilter,
      orderBy: { startDate: 'desc' },
      include: { course: { select: { name: true, code: true } } },
    }),
  ])

  return {
    scopeIds,
    companies,
    courses: courses.map((c) => ({
      id: c.id,
      companyId: c.companyId,
      code: c.code,
      name: c.name,
      durationWeeks: c.durationWeeks,
      fee: serializeMoney(c.fee),
    })),
    batches: batches.map((b) => ({
      id: b.id,
      companyId: b.companyId,
      courseId: b.courseId,
      name: b.name,
      startDate: b.startDate.toISOString(),
      endDate: b.endDate ? b.endDate.toISOString() : null,
      capacity: b.capacity,
      status: b.status,
      courseName: b.course.name,
      courseCode: b.course.code,
    })),
  }
}

export async function loadScopedStudentDraft(
  draftId: string,
  scopeIds: string[] | null
): Promise<{
  draft: InitialDraftRecord | null
  convertedConfirmation: SubmittedStudentConfirmation | null
}> {
  const row = await db.studentDraft.findUnique({
    where: { id: draftId },
    include: {
      updatedBy: { select: { id: true, name: true, email: true } },
    },
  })

  if (!row) {
    return { draft: null, convertedConfirmation: null }
  }
  if (scopeIds !== null && !scopeIds.includes(row.companyId)) {
    return { draft: null, convertedConfirmation: null }
  }

  const docs = await listOwnedDocumentsMetadata('STUDENT_DRAFT', row.id, db)
  const serializedDocs = docs.map((d) => ({
    ...d,
    expiryDate: d.expiryDate ? d.expiryDate.toISOString() : null,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  }))

  let convertedConfirmation: SubmittedStudentConfirmation | null = null
  if (row.status === 'CONVERTED' && row.convertedStudentId) {
    const student = await db.student.findUnique({
      where: { id: row.convertedStudentId },
      select: {
        id: true,
        code: true,
        name: true,
        phone: true,
        email: true,
        status: true,
      },
    })
    if (student) {
      const studentDocs = await listOwnedDocumentsMetadata('STUDENT', student.id, db)
      const resumeReadiness = getStudentResumeReadiness(studentDocs)
      convertedConfirmation = {
        draftId: row.id,
        student: {
          ...student,
          hasResume: resumeReadiness.hasResume,
        },
      }
    }
  }

  return {
    draft: {
      id: row.id,
      companyId: row.companyId,
      status: row.status,
      currentStep: row.currentStep,
      version: row.version,
      payload: row.payload,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
      convertedStudentId: row.convertedStudentId,
      documents: serializedDocs,
    },
    convertedConfirmation,
  }
}
