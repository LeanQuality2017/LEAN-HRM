import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import type { AuthContext } from '@/lib/api-auth'
import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { isPayrollEnabled, isInstituteEnabled } from '@/lib/feature-gates'
import { DEFAULT_TIMEZONE, startOfZonedDay } from '@/lib/shared/timezone'
import { FULL_AND_FINAL_STATUS, ROLES } from '@/lib/constants'
import { round, toDecimal, ZERO } from '@/lib/shared/money'
import {
  buildMonthlyPayrollSeries,
  computeAttendancePercent,
  getMonthDateBoundsUtc,
  getTrailingMonthBuckets,
  sanitizeActivityMeta,
  type MonthlyAttendancePoint,
  type MonthlyPayrollPoint,
  type MonthBucket,
} from './owner-metrics'

export interface OwnerCompanyOption {
  id: string
  code: string
  name: string
  type: string
  timezone: string
}

export interface OwnerCompanyComparisonRow {
  id: string
  code: string
  name: string
  type: string
  activeEmployees: number
  presentToday: number
  absentToday: number
  onLeaveToday: number
  attendancePercent: number | null
  hasPayrollRunThisMonth: boolean
  payrollRunStatus: string | null
}

export interface OwnerPendingItem {
  id: string
  category:
    | 'leave'
    | 'leave_cancel'
    | 'salary'
    | 'activation'
    | 'probation'
    | 'resignation'
    | 'profile_change'
    | 'settlement'
  label: string
  count: number
  href: string
  requiresStepUp?: boolean
  description: string
}

export interface OwnerInstituteOverview {
  companyId: string
  companyCode: string
  activeStudents: number
  admissionsThisMonth: number
  activeEnrollments: number
  placedStudents: number
  upcomingInterviews: number
}

export interface OwnerActivityItem {
  id: string
  action: string
  entity: string
  summary: string
  actorName: string
  createdAt: string
}

export interface OwnerDashboardData {
  companies: OwnerCompanyOption[]
  selectedCompany: OwnerCompanyOption | null
  payrollEnabled: boolean
  instituteEnabled: boolean
  hasInstituteScope: boolean
  currentMonthLabel: string
  currentMonthKey: string
  trailingMonths: MonthBucket[]

  // Core KPIs (all deduplicated across consolidated scope, excluding SUPER_ADMIN owners)
  kpis: {
    activeEmployees: number
    presentToday: number
    absentToday: number
    onLeaveToday: number
    notMarkedToday: number
    pendingApprovals: number
    newJoinersThisMonth: number
    probationConfirmationsDue: number
    upcomingExits: number
    hasPayrollRunThisMonth: boolean
    payrollRunsThisMonthCount: number
  }

  hasSharedEmployees: boolean
  sumCompanyHeadcount: number

  companyComparison: OwnerCompanyComparisonRow[]
  monthlyAttendanceTrend: MonthlyAttendancePoint[]
  pendingActions: OwnerPendingItem[]
  instituteOverview: OwnerInstituteOverview | null
  recentActivity: OwnerActivityItem[]
}

export interface OwnerFinancialsPayload {
  companyId: string | null
  currentMonthKey: string
  currentMonthLabel: string
  payrollEnabled: boolean
  instituteEnabled: boolean
  hasInstituteScope: boolean
  payroll: {
    monthlyGross: string
    monthlyNet: string
    runCount: number
    byCompany: Record<string, { gross: string; net: string; status: string | null; hasRun: boolean }>
    trend: MonthlyPayrollPoint[]
  } | null
  institute: {
    feeCollectionsThisMonth: string
    outstandingFees: string
  } | null
}

const PRESENT_STATUSES = ['PRESENT', 'LATE', 'HALF_DAY', 'WFH'] as const
const NON_OWNER_ROLES = [ROLES.EMPLOYEE, ROLES.HR, ROLES.COMPANY_ADMIN] as const

function companyIdsInJson(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((v): v is string => typeof v === 'string')
}

/**
 * Loads non-sensitive operational Owner Dashboard data for SUPER_ADMIN.
 *
 * Financial Privacy Guarantee:
 * ZERO raw salary amounts, payroll expenses, or fee collections are queried or
 * returned from this function. Those are fetched exclusively via
 * `loadOwnerFinancials` on explicit user reveal.
 */
export async function loadOwnerDashboardData(
  auth: AuthContext,
  requestedCompanyId?: string | null
): Promise<OwnerDashboardData> {
  if (auth.role !== ROLES.SUPER_ADMIN) {
    throw new Error('Owner dashboard is restricted to SUPER_ADMIN')
  }

  const payrollEnabled = isPayrollEnabled()
  const instituteEnabled = isInstituteEnabled()
  const now = new Date()

  const companies = await db.company.findMany({
    where: { isActive: true },
    select: { id: true, code: true, name: true, type: true, timezone: true },
    orderBy: { code: 'asc' },
  })

  const normalizedReqId = requestedCompanyId?.trim() || ''
  const selectedCompany = normalizedReqId
    ? companies.find((c) => c.id === normalizedReqId) ?? null
    : null

  const scopedCompanies = selectedCompany ? [selectedCompany] : companies
  const scopedIds = scopedCompanies.map((c) => c.id)
  const isConsolidated = selectedCompany === null

  const primaryTz = selectedCompany?.timezone || DEFAULT_TIMEZONE
  const trailingMonths = getTrailingMonthBuckets(now, primaryTz, 6)
  const currentBucket = trailingMonths[trailingMonths.length - 1]
  const trendStart = getMonthDateBoundsUtc(trailingMonths[0].year, trailingMonths[0].month).start
  const trendEnd = getMonthDateBoundsUtc(currentBucket.year, currentBucket.month).end
  const currentMonthBounds = getMonthDateBoundsUtc(currentBucket.year, currentBucket.month)

  // Compute company-local "today" UTC-midnight date for every scoped company
  const todayByCompany = new Map<string, Date>()
  for (const c of scopedCompanies) {
    todayByCompany.set(c.id, startOfZonedDay(now, c.timezone || DEFAULT_TIMEZONE))
  }
  const uniqueTodayDates = Array.from(new Set(Array.from(todayByCompany.values()).map((d) => d.getTime()))).map(
    (ms) => new Date(ms)
  )
  const primaryToday = startOfZonedDay(now, primaryTz)
  const next30Days = new Date(primaryToday.getTime() + 30 * 86_400_000)

  const instituteCompany = instituteEnabled
    ? scopedCompanies.find((c) => c.type === 'INSTITUTE') ?? null
    : null
  const hasInstituteScope = Boolean(instituteCompany)

  if (scopedIds.length === 0) {
    return {
      companies,
      selectedCompany,
      payrollEnabled,
      instituteEnabled,
      hasInstituteScope: false,
      currentMonthLabel: currentBucket.label,
      currentMonthKey: currentBucket.key,
      trailingMonths,
      kpis: {
        activeEmployees: 0,
        presentToday: 0,
        absentToday: 0,
        onLeaveToday: 0,
        notMarkedToday: 0,
        pendingApprovals: 0,
        newJoinersThisMonth: 0,
        probationConfirmationsDue: 0,
        upcomingExits: 0,
        hasPayrollRunThisMonth: false,
        payrollRunsThisMonthCount: 0,
      },
      hasSharedEmployees: false,
      sumCompanyHeadcount: 0,
      companyComparison: [],
      monthlyAttendanceTrend: trailingMonths.map((b) => ({
        key: b.key,
        label: b.label,
        present: 0,
        absent: 0,
        onLeave: 0,
        total: 0,
      })),
      pendingActions: [],
      instituteOverview: null,
      recentActivity: [],
    }
  }

  // Parallel non-sensitive aggregates
  const [
    activeAssignments,
    todayAttendanceRows,
    approvedLeavesToday,
    sixMonthAttendanceBuckets,
    newJoinersCount,
    probationDueCount,
    scheduledExits,
    approvedResignations,
    currentMonthRunsMeta,
    pendingLeavesCount,
    pendingCancelCount,
    pendingSalaryProposalsCount,
    pendingActivationsCount,
    pendingProbationRequestsCount,
    pendingResignations,
    pendingProfileChangesCount,
    openExitFfCount,
    recentAuditRows,
    instituteData,
  ] = await Promise.all([
    // Active non-owner assignments in scope (for exact deduplicated headcount + per-company counts)
    db.employeeCompanyAssignment.findMany({
      where: {
        companyId: { in: scopedIds },
        isActive: true,
        employee: { status: 'ACTIVE', ...EXCLUDE_OWNER_EMPLOYEE_WHERE },
      },
      select: { employeeId: true, companyId: true },
    }),

    // Today's attendance records for scoped companies at their local dates
    db.attendance.findMany({
      where: {
        companyId: { in: scopedIds },
        date: { in: uniqueTodayDates },
        employee: { status: 'ACTIVE', ...EXCLUDE_OWNER_EMPLOYEE_WHERE },
      },
      select: { employeeId: true, companyId: true, date: true, status: true, checkIn: true },
    }),

    // Approved leaves covering today (deduplicated against Attendance.status = 'LEAVE')
    db.leaveRequest.findMany({
      where: {
        status: 'APPROVED',
        startDate: { lte: primaryToday },
        endDate: { gte: primaryToday },
        employee: {
          status: 'ACTIVE',
          ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
          assignments: { some: { companyId: { in: scopedIds }, isActive: true } },
        },
      },
      select: {
        employeeId: true,
        leaveType: { select: { companyId: true } },
      },
    }),

    // 6-month attendance trend aggregated in PostgreSQL
    db.$queryRaw<
      Array<{ ym: string; onLeave: number; absent: number; present: number }>
    >`
      SELECT
        to_char(a."date" AT TIME ZONE 'UTC', 'YYYY-MM') AS "ym",
        COUNT(*) FILTER (WHERE a."status" = 'LEAVE')::int AS "onLeave",
        COUNT(*) FILTER (WHERE a."status" = 'ABSENT')::int AS "absent",
        COUNT(*) FILTER (
          WHERE a."status" <> 'LEAVE'
            AND a."status" <> 'ABSENT'
            AND (
              a."checkIn" IS NOT NULL
              OR a."status" IN ('PRESENT', 'LATE', 'HALF_DAY', 'WFH')
            )
        )::int AS "present"
      FROM "Attendance" a
      INNER JOIN "Employee" e ON e."id" = a."employeeId"
      INNER JOIN "User" u ON u."id" = e."userId"
      WHERE a."companyId" = ANY(${scopedIds}::text[])
        AND a."date" >= ${trendStart}
        AND a."date" < ${trendEnd}
        AND u."role" <> ${ROLES.SUPER_ADMIN}
      GROUP BY 1
    `,

    // New joiners in current calendar month (distinct active non-owner employees)
    db.employee.count({
      where: {
        status: 'ACTIVE',
        ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
        joinedAt: { gte: currentMonthBounds.start, lt: currentMonthBounds.end },
        ...(isConsolidated ? {} : { assignments: { some: { companyId: { in: scopedIds }, isActive: true } } }),
      },
    }),

    // Employees on probation due within next 30 days (or already overdue)
    db.employee.count({
      where: {
        status: 'ACTIVE',
        ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
        probationStatus: { in: ['ON_PROBATION', 'EXTENDED'] },
        probationEndDate: { lte: next30Days },
        ...(isConsolidated ? {} : { assignments: { some: { companyId: { in: scopedIds }, isActive: true } } }),
      },
    }),

    // Upcoming scheduled/in-clearance exits
    db.employeeExitRecord.findMany({
      where: {
        status: { in: ['SCHEDULED', 'IN_CLEARANCE'] },
        effectiveDate: { gte: primaryToday },
        employee: EXCLUDE_OWNER_EMPLOYEE_WHERE,
      },
      select: { employeeId: true, companyIds: true },
    }),

    // Approved resignations awaiting exit date
    db.employeeResignationRequest.findMany({
      where: {
        status: 'APPROVED',
        approvedLastWorkingDate: { gte: primaryToday },
        employee: EXCLUDE_OWNER_EMPLOYEE_WHERE,
      },
      select: { employeeId: true, companyIds: true },
    }),

    // Metadata only for current month payroll runs (NO amounts loaded!)
    payrollEnabled
      ? db.payrollRun.findMany({
          where: {
            companyId: { in: scopedIds },
            month: currentBucket.month,
            year: currentBucket.year,
          },
          select: { companyId: true, status: true },
        })
      : Promise.resolve([]),

    // Pending Action Center counts
    db.leaveRequest.count({
      where: {
        status: 'PENDING',
        employee: {
          userId: { not: auth.userId },
          user: { role: { in: [...NON_OWNER_ROLES] } },
          ...(isConsolidated ? {} : { assignments: { some: { companyId: { in: scopedIds }, isActive: true } } }),
        },
      },
    }),

    db.leaveRequest.count({
      where: {
        cancellationStatus: 'PENDING_CANCEL',
        employee: {
          userId: { not: auth.userId },
          user: { role: { in: [...NON_OWNER_ROLES] } },
          ...(isConsolidated ? {} : { assignments: { some: { companyId: { in: scopedIds }, isActive: true } } }),
        },
      },
    }),

    payrollEnabled
      ? db.salaryStructureProposal.count({
          where: {
            status: 'PENDING_APPROVAL',
            companyId: { in: scopedIds },
            employee: EXCLUDE_OWNER_EMPLOYEE_WHERE,
          },
        })
      : Promise.resolve(0),

    db.employeeActivationRequest.count({
      where: {
        status: 'PENDING',
        companyId: { in: scopedIds },
        employee: EXCLUDE_OWNER_EMPLOYEE_WHERE,
      },
    }),

    db.probationActionRequest.count({
      where: {
        status: 'PENDING_SA',
        employee: {
          ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
          ...(isConsolidated ? {} : { assignments: { some: { companyId: { in: scopedIds }, isActive: true } } }),
        },
      },
    }),

    db.employeeResignationRequest.findMany({
      where: {
        status: { in: ['PENDING_SA', 'WITHDRAWAL_REQUESTED'] },
        employee: EXCLUDE_OWNER_EMPLOYEE_WHERE,
      },
      select: { id: true, companyIds: true },
    }),

    db.employeeProfileChangeRequest.count({
      where: {
        status: 'PENDING',
        companyId: { in: scopedIds },
        employee: EXCLUDE_OWNER_EMPLOYEE_WHERE,
      },
    }),

    payrollEnabled
      ? db.fullAndFinalCase.count({
          where: {
            status: { not: FULL_AND_FINAL_STATUS.PAID },
            companyId: { in: scopedIds },
          },
        })
      : Promise.resolve(0),

    // Recent important administrative audit logs (sanitized, no raw meta secrets!)
    db.auditLog.findMany({
      where: {
        action: { notIn: ['LOGIN_SUCCESS', 'STEP_UP_SUCCESS'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 8,
      select: {
        id: true,
        action: true,
        entity: true,
        createdAt: true,
        user: { select: { name: true } },
      },
    }),

    // YBW Institute non-financial overview (only when institute enabled and in scope)
    instituteCompany
      ? (async (): Promise<OwnerInstituteOverview> => {
          const cid = instituteCompany.id
          const [activeStudents, admissionsThisMonth, activeEnrollments, placedStudents, upcomingInterviews] =
            await Promise.all([
              db.student.count({
                where: { companyId: cid, archivedAt: null, status: { not: 'DROPPED' } },
              }),
              db.student.count({
                where: {
                  companyId: cid,
                  archivedAt: null,
                  registrationDate: { gte: currentMonthBounds.start, lt: currentMonthBounds.end },
                },
              }),
              db.studentEnrollment.count({
                where: { companyId: cid, status: 'ACTIVE', student: { archivedAt: null } },
              }),
              db.student.count({
                where: {
                  companyId: cid,
                  archivedAt: null,
                  OR: [
                    { placements: { some: { status: 'JOINED', archivedAt: null } } },
                    {
                      placementReferrals: {
                        some: {
                          status: 'JOINED',
                          actualJoiningDate: { not: null },
                          confirmedBy: { not: null },
                        },
                      },
                    },
                  ],
                },
              }),
              db.placementInterview.count({
                where: {
                  companyId: cid,
                  status: 'SCHEDULED',
                  scheduledAt: { gte: now },
                },
              }),
            ])
          return {
            companyId: cid,
            companyCode: instituteCompany.code,
            activeStudents,
            admissionsThisMonth,
            activeEnrollments,
            placedStudents,
            upcomingInterviews,
          }
        })()
      : Promise.resolve(null),
  ])

  // Build per-company employee sets & deduplicated consolidated headcount
  const empSetByCompany = new Map<string, Set<string>>()
  const allActiveEmpIds = new Set<string>()
  for (const c of scopedCompanies) {
    empSetByCompany.set(c.id, new Set())
  }
  for (const row of activeAssignments) {
    allActiveEmpIds.add(row.employeeId)
    empSetByCompany.get(row.companyId)?.add(row.employeeId)
  }

  // Filter today's attendance rows strictly to each company's own local date
  const presentSetAll = new Set<string>()
  const absentSetAll = new Set<string>()
  const leaveSetAll = new Set<string>()
  const presentByCompany = new Map<string, Set<string>>()
  const absentByCompany = new Map<string, Set<string>>()
  const leaveByCompany = new Map<string, Set<string>>()
  for (const c of scopedCompanies) {
    presentByCompany.set(c.id, new Set())
    absentByCompany.set(c.id, new Set())
    leaveByCompany.set(c.id, new Set())
  }

  for (const row of todayAttendanceRows) {
    const companyToday = todayByCompany.get(row.companyId)
    if (!companyToday || row.date.getTime() !== companyToday.getTime()) continue

    const isPresent =
      row.checkIn !== null || (PRESENT_STATUSES as readonly string[]).includes(row.status)
    if (row.status === 'LEAVE') {
      leaveSetAll.add(row.employeeId)
      leaveByCompany.get(row.companyId)?.add(row.employeeId)
    } else if (row.status === 'ABSENT') {
      absentSetAll.add(row.employeeId)
      absentByCompany.get(row.companyId)?.add(row.employeeId)
    } else if (isPresent) {
      presentSetAll.add(row.employeeId)
      presentByCompany.get(row.companyId)?.add(row.employeeId)
    }
  }

  // Merge approved leaves covering today (don't double-count staff already marked present)
  for (const lv of approvedLeavesToday) {
    const cid = lv.leaveType.companyId
    if (!presentSetAll.has(lv.employeeId)) {
      leaveSetAll.add(lv.employeeId)
    }
    if (scopedIds.includes(cid) && !presentByCompany.get(cid)?.has(lv.employeeId)) {
      leaveByCompany.get(cid)?.add(lv.employeeId)
    }
  }

  // Avoid double-counting an employee in absent if they are present or on leave
  for (const id of Array.from(absentSetAll)) {
    if (presentSetAll.has(id) || leaveSetAll.has(id)) {
      absentSetAll.delete(id)
    }
  }

  const activeEmployees = allActiveEmpIds.size
  const presentToday = presentSetAll.size
  const onLeaveToday = leaveSetAll.size
  const absentToday = absentSetAll.size
  const notMarkedToday = Math.max(0, activeEmployees - presentToday - onLeaveToday - absentToday)

  // Deduplicate upcoming exits across scheduled exits & approved resignations
  const upcomingExitIds = new Set<string>()
  const scopedSet = new Set(scopedIds)
  for (const ex of scheduledExits) {
    const cids = companyIdsInJson(ex.companyIds)
    if (isConsolidated || cids.some((id) => scopedSet.has(id))) {
      upcomingExitIds.add(ex.employeeId)
    }
  }
  for (const res of approvedResignations) {
    const cids = companyIdsInJson(res.companyIds)
    if (isConsolidated || cids.some((id) => scopedSet.has(id))) {
      upcomingExitIds.add(res.employeeId)
    }
  }

  // Scope pending resignations strictly by companyIds JSON when filtered
  const pendingResignationCount = pendingResignations.filter((r) => {
    if (isConsolidated) return true
    const cids = companyIdsInJson(r.companyIds)
    return cids.some((id) => scopedSet.has(id))
  }).length

  const payrollMetaByCompany = new Map<string, string>()
  for (const run of currentMonthRunsMeta) {
    payrollMetaByCompany.set(run.companyId, run.status)
  }

  const companyComparison: OwnerCompanyComparisonRow[] = scopedCompanies.map((c) => {
    const active = empSetByCompany.get(c.id)?.size ?? 0
    const present = presentByCompany.get(c.id)?.size ?? 0
    const leave = leaveByCompany.get(c.id)?.size ?? 0
    const absSet = absentByCompany.get(c.id) ?? new Set<string>()
    let absent = 0
    for (const id of absSet) {
      if (!presentByCompany.get(c.id)?.has(id) && !leaveByCompany.get(c.id)?.has(id)) {
        absent += 1
      }
    }
    const status = payrollMetaByCompany.get(c.id) ?? null
    return {
      id: c.id,
      code: c.code,
      name: c.name,
      type: c.type,
      activeEmployees: active,
      presentToday: present,
      absentToday: absent,
      onLeaveToday: leave,
      attendancePercent: computeAttendancePercent(present, active),
      hasPayrollRunThisMonth: status !== null,
      payrollRunStatus: status,
    }
  })

  const sumCompanyHeadcount = companyComparison.reduce((sum, r) => sum + r.activeEmployees, 0)
  const hasSharedEmployees = isConsolidated && sumCompanyHeadcount > activeEmployees

  const pendingActions: OwnerPendingItem[] = [
    {
      id: 'leave',
      category: 'leave',
      label: 'Leave approvals',
      count: pendingLeavesCount,
      href: '/leaves/approvals',
      description: 'Pending staff leave requests awaiting owner decision',
    },
    {
      id: 'leave_cancel',
      category: 'leave_cancel',
      label: 'Leave cancellations',
      count: pendingCancelCount,
      href: '/leaves/approvals',
      description: 'Cancellation requests for pending or approved leaves',
    },
    ...(payrollEnabled
      ? [
          {
            id: 'salary',
            category: 'salary' as const,
            label: 'Salary approvals',
            count: pendingSalaryProposalsCount,
            href: '/settings/payroll/salary-structures',
            description: 'Pending salary proposals requiring independent approval',
          },
        ]
      : []),
    {
      id: 'activation',
      category: 'activation',
      label: 'Employee activation',
      count: pendingActivationsCount,
      href: '/employees/activation-requests',
      description: 'Submitted employee onboarding activations awaiting review',
    },
    {
      id: 'probation',
      category: 'probation',
      label: 'Probation requests',
      count: pendingProbationRequestsCount,
      href: '/employees/lifecycle',
      description: 'Pending confirmation or extension requests',
    },
    {
      id: 'resignation',
      category: 'resignation',
      label: 'Resignation decisions',
      count: pendingResignationCount,
      href: '/employees/lifecycle',
      description: 'Pending resignation approvals and withdrawal requests',
    },
    {
      id: 'profile_change',
      category: 'profile_change',
      label: 'Profile change requests',
      count: pendingProfileChangesCount,
      href: '/employees/lifecycle',
      description: 'Pending employee identity/contact update requests',
    },
    ...(payrollEnabled
      ? [
          {
            id: 'settlement',
            category: 'settlement' as const,
            label: 'Full & Final cases',
            count: openExitFfCount,
            href: '/payroll/settlement',
            requiresStepUp: true,
            description: 'Open exit settlements (password step-up required to pay)',
          },
        ]
      : []),
  ]

  const pendingApprovals = pendingActions.reduce((sum, item) => sum + item.count, 0)

  const recentActivity: OwnerActivityItem[] = recentAuditRows.map((row) => ({
    id: row.id,
    action: row.action,
    entity: row.entity,
    summary: sanitizeActivityMeta(row.action, row.entity),
    actorName: row.user?.name || 'System',
    createdAt: row.createdAt.toISOString(),
  }))

  const attendanceTrendMap = new Map(sixMonthAttendanceBuckets.map((row) => [row.ym, row]))
  const monthlyAttendanceTrend: MonthlyAttendancePoint[] = trailingMonths.map((b) => {
    const row = attendanceTrendMap.get(b.key)
    const present = row?.present ?? 0
    const absent = row?.absent ?? 0
    const onLeave = row?.onLeave ?? 0
    return {
      key: b.key,
      label: b.label,
      present,
      absent,
      onLeave,
      total: present + absent + onLeave,
    }
  })

  return {
    companies,
    selectedCompany,
    payrollEnabled,
    instituteEnabled,
    hasInstituteScope,
    currentMonthLabel: currentBucket.label,
    currentMonthKey: currentBucket.key,
    trailingMonths,
    kpis: {
      activeEmployees,
      presentToday,
      absentToday,
      onLeaveToday,
      notMarkedToday,
      pendingApprovals,
      newJoinersThisMonth: newJoinersCount,
      probationConfirmationsDue: probationDueCount,
      upcomingExits: upcomingExitIds.size,
      hasPayrollRunThisMonth: currentMonthRunsMeta.length > 0,
      payrollRunsThisMonthCount: currentMonthRunsMeta.length,
    },
    hasSharedEmployees,
    sumCompanyHeadcount,
    companyComparison,
    monthlyAttendanceTrend,
    pendingActions,
    instituteOverview: instituteData,
    recentActivity,
  }
}

/**
 * Loads masked monetary aggregates ONLY when explicitly requested via the
 * authenticated SUPER_ADMIN reveal API route (`/api/dashboard/owner-financials`).
 *
 * Uses Prisma.Decimal arithmetic exclusively — zero floating-point math.
 */
export async function loadOwnerFinancials(
  auth: AuthContext,
  requestedCompanyId?: string | null
): Promise<OwnerFinancialsPayload> {
  if (auth.role !== ROLES.SUPER_ADMIN) {
    throw new Error('Owner financials are restricted to SUPER_ADMIN')
  }

  const payrollEnabled = isPayrollEnabled()
  const instituteEnabled = isInstituteEnabled()
  const now = new Date()

  const companies = await db.company.findMany({
    where: { isActive: true },
    select: { id: true, code: true, type: true, timezone: true },
    orderBy: { code: 'asc' },
  })

  const normalizedReqId = requestedCompanyId?.trim() || ''
  const selectedCompany = normalizedReqId
    ? companies.find((c) => c.id === normalizedReqId) ?? null
    : null
  const scopedCompanies = selectedCompany ? [selectedCompany] : companies
  const scopedIds = scopedCompanies.map((c) => c.id)

  const primaryTz = selectedCompany?.timezone || DEFAULT_TIMEZONE
  const trailingMonths = getTrailingMonthBuckets(now, primaryTz, 6)
  const currentBucket = trailingMonths[trailingMonths.length - 1]
  const currentMonthBounds = getMonthDateBoundsUtc(currentBucket.year, currentBucket.month)

  const instituteCompany = instituteEnabled
    ? scopedCompanies.find((c) => c.type === 'INSTITUTE') ?? null
    : null

  const yearMonthPairs = trailingMonths.map((b) => ({ year: b.year, month: b.month }))

  const [payrollRuns, instituteFeeResult] = await Promise.all([
    payrollEnabled && scopedIds.length > 0
      ? db.payrollRun.findMany({
          where: {
            companyId: { in: scopedIds },
            OR: yearMonthPairs,
          },
          select: {
            companyId: true,
            year: true,
            month: true,
            status: true,
            totalGross: true,
            totalNet: true,
          },
        })
      : Promise.resolve([]),

    instituteCompany
      ? (async () => {
          const cid = instituteCompany.id
          const [periodGrouped, outstandingRows] = await Promise.all([
            db.feePayment.groupBy({
              by: ['kind'],
              where: {
                companyId: cid,
                status: 'CONFIRMED',
                paidAt: { gte: currentMonthBounds.start, lt: currentMonthBounds.end },
              },
              _sum: { amount: true },
            }),
            db.$queryRaw<Array<{ totalOutstanding: string }>>`
              SELECT COALESCE(SUM(
                GREATEST(
                  0::numeric,
                  sfa."netAgreedFee"
                    + COALESCE(ch.charges_total, 0::numeric)
                    - COALESCE(pay.paid_total, 0::numeric)
                )
              ), 0::numeric)::text AS "totalOutstanding"
              FROM "StudentFeeAccount" sfa
              INNER JOIN "Student" st ON st."id" = sfa."studentId"
              LEFT JOIN (
                SELECT "feeAccountId", SUM("totalAmount") AS charges_total
                FROM "StudentFeeCharge"
                WHERE "isVoided" = false
                GROUP BY "feeAccountId"
              ) ch ON ch."feeAccountId" = sfa."id"
              LEFT JOIN (
                SELECT "feeAccountId",
                  SUM(
                    CASE
                      WHEN kind = 'PAYMENT' THEN amount
                      WHEN kind = 'REFUND' THEN -amount
                      ELSE 0::numeric
                    END
                  ) AS paid_total
                FROM "FeePayment"
                WHERE status = 'CONFIRMED' AND "feeAccountId" IS NOT NULL
                GROUP BY "feeAccountId"
              ) pay ON pay."feeAccountId" = sfa."id"
              WHERE sfa."companyId" = ${cid}
                AND sfa."status" = 'ACTIVE'
                AND st."archivedAt" IS NULL
            `,
          ])

          let collected = ZERO
          for (const g of periodGrouped) {
            const sum = g._sum.amount ? toDecimal(g._sum.amount) : ZERO
            if (g.kind === 'PAYMENT') collected = collected.add(sum)
            else if (g.kind === 'REFUND') collected = collected.sub(sum)
          }

          return {
            periodCollected: round(collected, 2).toFixed(2),
            totalOutstanding: round(
              toDecimal(outstandingRows[0]?.totalOutstanding ?? '0'),
              2
            ).toFixed(2),
          }
        })()
      : Promise.resolve(null),
  ])

  let payrollPayload: OwnerFinancialsPayload['payroll'] = null
  if (payrollEnabled) {
    let monthlyGross = ZERO
    let monthlyNet = ZERO
    let runCount = 0
    const byCompany: Record<string, { gross: string; net: string; status: string | null; hasRun: boolean }> = {}

    for (const c of scopedCompanies) {
      byCompany[c.id] = { gross: '0.00', net: '0.00', status: null, hasRun: false }
    }

    for (const run of payrollRuns) {
      if (run.year === currentBucket.year && run.month === currentBucket.month) {
        monthlyGross = monthlyGross.add(toDecimal(run.totalGross))
        monthlyNet = monthlyNet.add(toDecimal(run.totalNet))
        runCount += 1
        byCompany[run.companyId] = {
          gross: round(toDecimal(run.totalGross), 2).toFixed(2),
          net: round(toDecimal(run.totalNet), 2).toFixed(2),
          status: run.status,
          hasRun: true,
        }
      }
    }

    payrollPayload = {
      monthlyGross: round(monthlyGross, 2).toFixed(2),
      monthlyNet: round(monthlyNet, 2).toFixed(2),
      runCount,
      byCompany,
      trend: buildMonthlyPayrollSeries(trailingMonths, payrollRuns),
    }
  }

  return {
    companyId: selectedCompany?.id ?? null,
    currentMonthKey: currentBucket.key,
    currentMonthLabel: currentBucket.label,
    payrollEnabled,
    instituteEnabled,
    hasInstituteScope: Boolean(instituteCompany),
    payroll: payrollPayload,
    institute: instituteFeeResult
      ? {
          feeCollectionsThisMonth: instituteFeeResult.periodCollected,
          outstandingFees: instituteFeeResult.totalOutstanding,
        }
      : null,
  }
}

export type OwnerDashboardPrismaError = Prisma.PrismaClientKnownRequestError
