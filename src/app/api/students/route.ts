import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { hashPassword } from '@/lib/password'
import { ROLES, STUDENT_STATUS } from '@/lib/constants'
import { validateBody, studentCreateSchema, studentUpdateSchema } from '@/lib/validation'
import { serializeMoney } from '@/lib/payroll/money'
import {
  getInstituteScope,
  buildInstituteCompanyFilter,
  assertRecordInInstituteScope,
  resolveCreateCompanyId,
} from '@/lib/institute/scope'

type StudentWithMoney = Prisma.StudentGetPayload<{
  include: {
    enrollments: { include: { batch: { include: { course: true } } } }
    payments: true
  }
}>

function serializeStudentWithMoney(student: StudentWithMoney) {
  return {
    ...student,
    payments: student.payments.map((payment) => ({
      ...payment,
      amount: serializeMoney(payment.amount),
    })),
    enrollments: student.enrollments.map((enrollment) => ({
      ...enrollment,
      batch: {
        ...enrollment.batch,
        course: {
          ...enrollment.batch.course,
          fee: serializeMoney(enrollment.batch.course.fee),
        },
      },
    })),
  }
}

// GET /api/students - list institute students or fetch single student (?id=); STUDENT sees own record only
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }

    const id = req ? new URL(req.url).searchParams.get('id') : null

    if (auth.role === ROLES.STUDENT) {
      if (id) {
        const student = await db.student.findUnique({
          where: { id },
          include: {
            enrollments: { include: { batch: { include: { course: true } } } },
            payments: true,
          },
        })
        if (!student || student.userId !== auth.userId) {
          throw new ApiError(404, 'Student not found')
        }
        return Response.json({ ok: true, data: serializeStudentWithMoney(student) })
      }
      const data = await db.student.findMany({
        where: { userId: auth.userId },
        orderBy: { code: 'asc' },
        include: {
          enrollments: { include: { batch: { include: { course: true } } } },
          payments: true,
        },
      })
      return Response.json({ ok: true, data: data.map(serializeStudentWithMoney) })
    }

    const scopeIds = await getInstituteScope(auth)

    if (id) {
      const student = await db.student.findUnique({
        where: { id },
        include: {
          enrollments: { include: { batch: { include: { course: true } } } },
          payments: true,
        },
      })
      assertRecordInInstituteScope(student, scopeIds, 'Student')
      return Response.json({ ok: true, data: serializeStudentWithMoney(student) })
    }

    const where: Prisma.StudentWhereInput = buildInstituteCompanyFilter(scopeIds)
    const data = await db.student.findMany({
      where,
      orderBy: { code: 'asc' },
      include: {
        enrollments: { include: { batch: { include: { course: true } } } },
        payments: true,
      },
    })
    return Response.json({ ok: true, data: data.map(serializeStudentWithMoney) })
  })
}

// POST /api/students - register student (optionally with portal login)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const body = validateBody(studentCreateSchema, await req.json())

    let batchRecord: { id: string; companyId: string } | null = null
    if (body.batchId) {
      batchRecord = await db.batch.findUnique({
        where: { id: body.batchId },
        select: { id: true, companyId: true },
      })
      if (!batchRecord) {
        throw new ApiError(400, 'Batch not found')
      }
    }

    const companyId = await resolveCreateCompanyId(scopeIds, {
      requestedCompanyId: body.companyId,
      parentCompanyId: batchRecord?.companyId,
      parentLabel: 'Batch',
    })

    const student = await db.$transaction(async (tx) => {
      let userId: string | null = null
      if (body.email && body.password) {
        const email = body.email.toLowerCase().trim()
        const exists = await tx.user.findUnique({ where: { email } })
        if (exists) throw new ApiError(409, 'A user with this email already exists')
        const u = await tx.user.create({
          data: {
            email,
            name: body.name,
            role: ROLES.STUDENT,
            phone: body.phone ?? null,
            passwordHash: hashPassword(body.password),
          },
        })
        userId = u.id
      }

      const count = await tx.student.count()
      const code = 'STU-' + String(count + 1).padStart(4, '0')
      const createdStudent = await tx.student.create({
        data: {
          companyId,
          userId,
          code,
          name: body.name,
          email: body.email ?? null,
          phone: body.phone ?? null,
          qualification: body.qualification ?? null,
          status: body.status ?? STUDENT_STATUS.ENQUIRY,
        },
      })

      if (body.batchId) {
        await tx.studentEnrollment.create({
          data: { companyId, studentId: createdStudent.id, batchId: body.batchId },
        })
        if (createdStudent.status === STUDENT_STATUS.ENQUIRY) {
          await tx.student.update({
            where: { id: createdStudent.id },
            data: { status: STUDENT_STATUS.ENROLLED },
          })
          createdStudent.status = STUDENT_STATUS.ENROLLED
        }
      }

      return createdStudent
    })

    return Response.json({ ok: true, data: student })
  })
}

// PATCH /api/students?id= - update student
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.student.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Student')

    const body = validateBody(studentUpdateSchema, await req.json())
    const student = await db.student.update({
      where: { id },
      data: {
        name: body.name ?? undefined,
        email: body.email ?? undefined,
        phone: body.phone ?? undefined,
        qualification: body.qualification ?? undefined,
        status: body.status ?? undefined,
      },
    })
    return Response.json({ ok: true, data: student })
  })
}

// DELETE /api/students?id= - delete student
export async function DELETE(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)

    const id = new URL(req.url).searchParams.get('id')
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.student.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Student')

    await db.student.delete({ where: { id } })
    return Response.json({ ok: true })
  })
}
