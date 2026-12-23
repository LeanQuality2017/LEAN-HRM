import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import {
  EXIT_STATUS,
  HR_ROLES,
  PROBATION_ACTION_STATUS,
  RESIGNATION_STATUS,
} from '@/lib/constants'
import { toIsoDateOnly } from '@/lib/employees/employment-policy'
import { extractCompanyIds } from '@/lib/employees/lifecycle-policy'

// GET /api/lifecycle/queue
// Discoverable scoped review queue for pending probation requests,
// resignations, withdrawals, and active exits.
export async function GET() {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)

    const companyScopeFilter =
      administeredIds === null
        ? {}
        : {
            employee: {
              assignments: {
                some: { companyId: { in: administeredIds }, isActive: true },
              },
            },
          }

    const [probationRequests, resignations, activeExits] = await Promise.all([
      db.probationActionRequest.findMany({
        where: {
          status: PROBATION_ACTION_STATUS.PENDING_SA,
          ...companyScopeFilter,
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true,
          employeeId: true,
          requestType: true,
          status: true,
          proposedEndDate: true,
          proposedConfirmedAt: true,
          effectiveDate: true,
          reason: true,
          createdAt: true,
          employee: {
            select: {
              employeeCode: true,
              user: { select: { name: true } },
            },
          },
          requestedBy: { select: { name: true } },
        },
      }),
      db.employeeResignationRequest.findMany({
        where: {
          status: {
            in: [
              RESIGNATION_STATUS.PENDING_HR,
              RESIGNATION_STATUS.PENDING_SA,
              RESIGNATION_STATUS.WITHDRAWAL_REQUESTED,
            ],
          },
          ...companyScopeFilter,
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true,
          employeeId: true,
          companyIds: true,
          resignationDate: true,
          proposedLastWorkingDate: true,
          noticePeriodDays: true,
          status: true,
          hrRecommendation: true,
          createdAt: true,
          employee: {
            select: {
              employeeCode: true,
              user: { select: { name: true } },
            },
          },
        },
      }),
      db.employeeExitRecord.findMany({
        where: {
          status: { in: [EXIT_STATUS.SCHEDULED, EXIT_STATUS.IN_CLEARANCE] },
          ...companyScopeFilter,
        },
        orderBy: { effectiveDate: 'asc' },
        take: 100,
        select: {
          id: true,
          employeeId: true,
          companyIds: true,
          exitType: true,
          status: true,
          effectiveDate: true,
          workHandoverDone: true,
          assetReturnDone: true,
          hrClearanceDone: true,
          accountsClearanceDone: true,
          itClearanceDone: true,
          employee: {
            select: {
              employeeCode: true,
              user: { select: { name: true } },
            },
          },
        },
      }),
    ])

    const scopedResignations =
      administeredIds === null
        ? resignations
        : resignations.filter((r) =>
            extractCompanyIds(r.companyIds).some((cid) => administeredIds.includes(cid))
          )
    const scopedExits =
      administeredIds === null
        ? activeExits
        : activeExits.filter((e) =>
            extractCompanyIds(e.companyIds).some((cid) => administeredIds.includes(cid))
          )

    return Response.json({
      ok: true,
      data: {
        probationRequests: probationRequests.map((r) => ({
          id: r.id,
          employeeId: r.employeeId,
          employeeCode: r.employee.employeeCode,
          employeeName: r.employee.user.name,
          requestType: r.requestType,
          status: r.status,
          proposedEndDate: toIsoDateOnly(r.proposedEndDate),
          proposedConfirmedAt: toIsoDateOnly(r.proposedConfirmedAt),
          effectiveDate: toIsoDateOnly(r.effectiveDate),
          reason: r.reason,
          requestedByName: r.requestedBy.name,
          createdAt: r.createdAt.toISOString(),
        })),
        resignations: scopedResignations.map((r) => ({
          id: r.id,
          employeeId: r.employeeId,
          employeeCode: r.employee.employeeCode,
          employeeName: r.employee.user.name,
          resignationDate: toIsoDateOnly(r.resignationDate),
          proposedLastWorkingDate: toIsoDateOnly(r.proposedLastWorkingDate),
          noticePeriodDays: r.noticePeriodDays,
          status: r.status,
          hrRecommendation: r.hrRecommendation,
          createdAt: r.createdAt.toISOString(),
        })),
        activeExits: scopedExits.map((e) => ({
          id: e.id,
          employeeId: e.employeeId,
          employeeCode: e.employee.employeeCode,
          employeeName: e.employee.user.name,
          exitType: e.exitType,
          status: e.status,
          effectiveDate: toIsoDateOnly(e.effectiveDate),
          clearanceDoneCount: [
            e.workHandoverDone,
            e.assetReturnDone,
            e.hrClearanceDone,
            e.accountsClearanceDone,
            e.itClearanceDone,
          ].filter(Boolean).length,
          clearanceTotalCount: 5,
        })),
      },
    })
  })
}
