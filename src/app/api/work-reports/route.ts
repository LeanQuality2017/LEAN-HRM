import { isOwnerRole } from '@/lib/employees/owner-eligibility'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope } from '@/lib/api-auth'
import { MANAGEMENT_ROLES, REPORT_STATUS } from '@/lib/constants'
import { validateBody, workReportCreateSchema } from '@/lib/validation'
import { parsePaginationParams } from '@/lib/pagination'
import { resolveAttendanceCompanyId } from '@/lib/attendance'
import { dateKeyToUtcDate, DEFAULT_TIMEZONE, normalizeDateKey } from '@/lib/shared/timezone'
import { redactErrorForLog } from '@/lib/log-safe'

// POST /api/work-reports - submit daily EOD report
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'])
    if (isOwnerRole(auth.role)) {
      throw new ApiError(403, 'Forbidden: business owner accounts are excluded from personal daily work reports')
    }
    if (!auth.employeeId) throw new ApiError(400, 'Not an employee account')
    const employeeId = auth.employeeId
    const body = validateBody(workReportCreateSchema, await req.json())

    // Resolve primary/earliest active company assignment
    let companyId: string
    try {
      companyId = await resolveAttendanceCompanyId(employeeId)
    } catch (err) {
      console.error('[attendance-scope]', redactErrorForLog(err))
      throw new ApiError(400, 'No company assignment found')
    }

    const company = await db.company.findUnique({
      where: { id: companyId },
      select: { timezone: true },
    })
    const tz = company?.timezone || DEFAULT_TIMEZONE
    const trimmedDate = body.date.trim()
    let date: Date
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)) {
      date = dateKeyToUtcDate(trimmedDate)
    } else {
      const parsed = new Date(trimmedDate)
      if (!Number.isFinite(parsed.getTime())) {
        throw new ApiError(400, 'Invalid date')
      }
      date = dateKeyToUtcDate(normalizeDateKey(parsed, tz))
    }

    const { report, existed } = await db.$transaction(async (tx) => {
      const existing = await tx.dailyWorkReport.findUnique({
        where: {
          employeeId_companyId_date: {
            employeeId,
            companyId,
            date,
          },
        },
      })
      if (existing) {
        if (existing.status === REPORT_STATUS.REVIEWED) {
          throw new ApiError(400, 'Reviewed work reports are immutable and cannot be re-submitted')
        }
        const updated = await tx.dailyWorkReport.updateMany({
          where: { id: existing.id, status: { not: REPORT_STATUS.REVIEWED } },
          data: {
            tasks: body.tasks,
            hoursWorked: body.hoursWorked ?? 8,
            blockers: body.blockers ?? null,
            status: REPORT_STATUS.SUBMITTED,
          },
        })
        if (updated.count === 0) {
          throw new ApiError(409, 'Reviewed work reports are immutable and cannot be re-submitted')
        }
        return {
          report: await tx.dailyWorkReport.findUniqueOrThrow({ where: { id: existing.id } }),
          existed: true,
        }
      }

      const created = await tx.dailyWorkReport.create({
        data: {
          employeeId,
          companyId,
          date,
          tasks: body.tasks,
          hoursWorked: body.hoursWorked ?? 8,
          blockers: body.blockers ?? null,
        },
      })
      return { report: created, existed: false }
    })

    return Response.json({ ok: true, data: report }, { status: existed ? 200 : 201 })
  })
}

// GET /api/work-reports - mine (?scope=mine) or team/all (?scope=all&employeeId=&companyId=&status=)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const url = new URL(req.url)
    const scope = url.searchParams.get('scope') || 'mine'
    const employeeId = url.searchParams.get('employeeId') || undefined
    const companyId = url.searchParams.get('companyId') || undefined
    const status = url.searchParams.get('status') || undefined

    const scopedIds = await getScopedCompanyIds(auth)
    if (companyId) {
      assertCompanyInScope(companyId, scopedIds)
    }

    const where: Prisma.DailyWorkReportWhereInput = {}
    if (scope === 'all') {
      if (!MANAGEMENT_ROLES.includes(auth.role)) throw new ApiError(403, 'Forbidden')
      if (employeeId) where.employeeId = employeeId
      if (companyId) {
        where.companyId = companyId
      } else if (scopedIds) {
        where.companyId = { in: scopedIds }
      }

    } else {
      if (!auth.employeeId) return Response.json({ ok: true, data: [], page: 1, pageSize: 25, total: 0 })
      where.employeeId = auth.employeeId
    }
    if (status) where.status = status

    const { page, pageSize, skip } = parsePaginationParams(url)

    const [total, data] = await Promise.all([
      db.dailyWorkReport.count({ where }),
      db.dailyWorkReport.findMany({
        where,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: pageSize,
        include: {
          employee: { select: { employeeCode: true, user: { select: { name: true } } } },
          company: { select: { code: true } },
          comments: { include: { user: { select: { name: true } } } },
        },
      }),
    ])

    return Response.json({ ok: true, data, page, pageSize, total })
  })
}
