import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import { HR_ROLES, ROLES } from '@/lib/constants'
import { toIsoDateOnly } from '@/lib/employees/employment-policy'
import { canAdminFullyScopeEmployee } from '@/lib/employees/profile-policy'
import {
  extractCompanyIds,
  isExitClearanceComplete,
} from '@/lib/employees/lifecycle-policy'

// GET /api/employees/[id]/lifecycle
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const { id } = await context.params

    const employee = await db.employee.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        employeeCode: true,
        status: true,
        exitDate: true,
        probationStatus: true,
        probationStartDate: true,
        probationEndDate: true,
        probationConfirmedAt: true,
        probationNotes: true,
        previousEmployeeId: true,
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            isActive: true,
          },
        },
        previousEmployee: {
          select: { id: true, employeeCode: true, exitDate: true },
        },
        rejoinedAs: {
          orderBy: { createdAt: 'desc' },
          select: { id: true, employeeCode: true, joinedAt: true, status: true },
        },
        assignments: {
          orderBy: [{ isActive: 'desc' }, { isPrimary: 'desc' }],
          select: {
            id: true,
            companyId: true,
            isPrimary: true,
            isActive: true,
            endedAt: true,
            company: { select: { id: true, code: true, name: true } },
          },
        },
      },
    })

    if (!employee) throw new ApiError(404, 'Employee not found')

    const isSelf = auth.userId === employee.userId || auth.employeeId === employee.id
    let administeredIds: string[] | null = null
    if (!isSelf) {
      if (!HR_ROLES.includes(auth.role)) throw new ApiError(403, 'Forbidden')
      administeredIds = await getAdministeredCompanyIds(auth)
      const allEmpCompanyIds = employee.assignments.map((a) => a.companyId)
      const activeEmpCompanyIds = employee.assignments
        .filter((a) => a.isActive)
        .map((a) => a.companyId)
      const scopeCheckIds = activeEmpCompanyIds.length > 0 ? activeEmpCompanyIds : allEmpCompanyIds
      const inScope =
        administeredIds === null ||
        scopeCheckIds.some((cid) => administeredIds!.includes(cid))
      if (!inScope) {
        throw new ApiError(403, 'Forbidden: employee outside administered companies')
      }
    }

    const activeCompanyIds = employee.assignments
      .filter((a) => a.isActive)
      .map((a) => a.companyId)
    const coversAll =
      auth.role === ROLES.SUPER_ADMIN ||
      canAdminFullyScopeEmployee(administeredIds, activeCompanyIds)

    const visibleAssignments =
      isSelf || administeredIds === null
        ? employee.assignments
        : employee.assignments.filter((a) => administeredIds!.includes(a.companyId))

    const companyMap = new Map(
      employee.assignments.map((a) => [a.companyId, a.company])
    )

    const [
      probationHistory,
      probationRequests,
      resignations,
      exits,
      activeAssetCount,
      settlementCases,
    ] = await Promise.all([
      db.employeeProbationHistory.findMany({
        where: { employeeId: employee.id },
        orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
        take: 30,
        select: {
          id: true,
          action: true,
          previousStatus: true,
          newStatus: true,
          previousStartDate: true,
          newStartDate: true,
          previousEndDate: true,
          newEndDate: true,
          effectiveDate: true,
          reason: true,
          createdAt: true,
          actor: { select: { name: true, role: true } },
        },
      }),
      db.probationActionRequest.findMany({
        where: { employeeId: employee.id },
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: {
          id: true,
          requestType: true,
          status: true,
          proposedEndDate: true,
          proposedConfirmedAt: true,
          effectiveDate: true,
          reason: true,
          notes: true,
          decisionReason: true,
          reviewedAt: true,
          createdAt: true,
          requestedBy: { select: { id: true, name: true, role: true } },
          reviewedBy: { select: { id: true, name: true, role: true } },
        },
      }),
      db.employeeResignationRequest.findMany({
        where: { employeeId: employee.id },
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: {
          id: true,
          companyIds: true,
          resignationDate: true,
          reason: true,
          proposedLastWorkingDate: true,
          noticePeriodDays: true,
          isDuringProbation: true,
          remarks: true,
          status: true,
          hrRecommendation: true,
          hrComments: true,
          hrReviewedAt: true,
          saDecisionReason: true,
          saApprovedAt: true,
          approvedLastWorkingDate: true,
          actualLastWorkingDate: true,
          noticeShortfallDays: true,
          noticeBuyoutRequested: true,
          withdrawalReason: true,
          withdrawalRequestedAt: true,
          withdrawalDecisionReason: true,
          withdrawalDecidedAt: true,
          createdAt: true,
          submittedBy: { select: { id: true, name: true } },
          hrReviewer: { select: { name: true } },
          saApprover: { select: { name: true } },
        },
      }),
      db.employeeExitRecord.findMany({
        where: { employeeId: employee.id },
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: {
          id: true,
          resignationRequestId: true,
          exitType: true,
          status: true,
          companyIds: true,
          effectiveDate: true,
          actualLastWorkingDate: true,
          appliedAt: true,
          reason: true,
          remarks: true,
          workHandoverDone: true,
          assetReturnDone: true,
          hrClearanceDone: true,
          accountsClearanceDone: true,
          itClearanceDone: true,
          exitInterviewDone: true,
          exitInterviewNotes: true,
          clearanceRemarks: true,
          relievingLetterStatus: true,
          relievingLetterIssuedAt: true,
          relievingLetterOverrideReason: true,
          experienceLetterStatus: true,
          experienceLetterIssuedAt: true,
          createdAt: true,
          createdBy: { select: { name: true } },
        },
      }),
      db.assetAssignment.count({
        where: { employeeId: employee.id, outcome: 'ACTIVE' },
      }),
      isSelf
        ? Promise.resolve([])
        : db.fullAndFinalCase.findMany({
            where: {
              employeeId: employee.id,
              ...(administeredIds === null ? {} : { companyId: { in: administeredIds } }),
            },
            orderBy: { createdAt: 'desc' },
            take: 10,
            select: {
              id: true,
              companyId: true,
              status: true,
              exitDate: true,
              company: { select: { code: true, name: true } },
            },
          }),
    ])

    // Filter resignations and exits by scope for partial-scope HR/CA
    const filterByScope = <T extends { companyIds: unknown }>(rows: T[]): T[] => {
      if (isSelf || administeredIds === null) return rows
      return rows.filter((r) =>
        extractCompanyIds(r.companyIds).some((cid) => administeredIds!.includes(cid))
      )
    }

    const scopedResignations = filterByScope(resignations)
    const scopedExits = filterByScope(exits)

    const resolveCompanies = (raw: unknown) =>
      extractCompanyIds(raw).map((cid) => companyMap.get(cid) ?? { id: cid, code: cid, name: cid })

    return Response.json({
      ok: true,
      data: {
        employee: {
          id: employee.id,
          employeeCode: employee.employeeCode,
          name: employee.user.name,
          email: employee.user.email,
          employmentStatus: employee.status,
          loginActive: employee.user.isActive,
          exitDate: toIsoDateOnly(employee.exitDate),
          probationStatus: employee.probationStatus,
          probationStartDate: toIsoDateOnly(employee.probationStartDate),
          probationEndDate: toIsoDateOnly(employee.probationEndDate),
          probationConfirmedAt: toIsoDateOnly(employee.probationConfirmedAt),
          probationNotes: employee.probationNotes,
          previousEmployee: employee.previousEmployee
            ? {
                id: employee.previousEmployee.id,
                employeeCode: employee.previousEmployee.employeeCode,
                exitDate: toIsoDateOnly(employee.previousEmployee.exitDate),
              }
            : null,
          rejoinedAs: employee.rejoinedAs.map((r) => ({
            id: r.id,
            employeeCode: r.employeeCode,
            joinedAt: toIsoDateOnly(r.joinedAt),
            status: r.status,
          })),
        },
        assignments: visibleAssignments.map((a) => ({
          id: a.id,
          companyId: a.companyId,
          isPrimary: a.isPrimary,
          isActive: a.isActive,
          endedAt: toIsoDateOnly(a.endedAt),
          company: a.company,
        })),
        probationHistory: probationHistory.map((p) => ({
          id: p.id,
          action: p.action,
          previousStatus: p.previousStatus,
          newStatus: p.newStatus,
          previousStartDate: toIsoDateOnly(p.previousStartDate),
          newStartDate: toIsoDateOnly(p.newStartDate),
          previousEndDate: toIsoDateOnly(p.previousEndDate),
          newEndDate: toIsoDateOnly(p.newEndDate),
          effectiveDate: toIsoDateOnly(p.effectiveDate),
          reason: p.reason,
          createdAt: p.createdAt.toISOString(),
          actorName: p.actor.name,
        })),
        probationRequests: probationRequests.map((r) => ({
          id: r.id,
          requestType: r.requestType,
          status: r.status,
          proposedEndDate: toIsoDateOnly(r.proposedEndDate),
          proposedConfirmedAt: toIsoDateOnly(r.proposedConfirmedAt),
          effectiveDate: toIsoDateOnly(r.effectiveDate),
          reason: r.reason,
          notes: r.notes,
          decisionReason: r.decisionReason,
          reviewedAt: r.reviewedAt ? r.reviewedAt.toISOString() : null,
          createdAt: r.createdAt.toISOString(),
          requestedByName: r.requestedBy.name,
          reviewedByName: r.reviewedBy?.name ?? null,
        })),
        resignations: scopedResignations.map((r) => ({
          id: r.id,
          companyIds: extractCompanyIds(r.companyIds),
          companies: resolveCompanies(r.companyIds),
          resignationDate: toIsoDateOnly(r.resignationDate),
          reason: r.reason,
          proposedLastWorkingDate: toIsoDateOnly(r.proposedLastWorkingDate),
          noticePeriodDays: r.noticePeriodDays,
          isDuringProbation: r.isDuringProbation,
          remarks: r.remarks,
          status: r.status,
          hrRecommendation: r.hrRecommendation,
          hrComments: r.hrComments,
          hrReviewedAt: r.hrReviewedAt ? r.hrReviewedAt.toISOString() : null,
          hrReviewerName: r.hrReviewer?.name ?? null,
          saDecisionReason: r.saDecisionReason,
          saApprovedAt: r.saApprovedAt ? r.saApprovedAt.toISOString() : null,
          saApproverName: r.saApprover?.name ?? null,
          approvedLastWorkingDate: toIsoDateOnly(r.approvedLastWorkingDate),
          actualLastWorkingDate: toIsoDateOnly(r.actualLastWorkingDate),
          noticeShortfallDays: r.noticeShortfallDays,
          noticeBuyoutRequested: r.noticeBuyoutRequested,
          withdrawalReason: r.withdrawalReason,
          withdrawalRequestedAt: r.withdrawalRequestedAt ? r.withdrawalRequestedAt.toISOString() : null,
          withdrawalDecisionReason: r.withdrawalDecisionReason,
          withdrawalDecidedAt: r.withdrawalDecidedAt ? r.withdrawalDecidedAt.toISOString() : null,
          createdAt: r.createdAt.toISOString(),
          submittedByName: r.submittedBy.name,
        })),
        exits: scopedExits.map((e) => ({
          id: e.id,
          resignationRequestId: e.resignationRequestId,
          exitType: e.exitType,
          status: e.status,
          companyIds: extractCompanyIds(e.companyIds),
          companies: resolveCompanies(e.companyIds),
          effectiveDate: toIsoDateOnly(e.effectiveDate),
          actualLastWorkingDate: toIsoDateOnly(e.actualLastWorkingDate),
          appliedAt: e.appliedAt ? e.appliedAt.toISOString() : null,
          reason: e.reason,
          remarks: e.remarks,
          workHandoverDone: e.workHandoverDone,
          assetReturnDone: e.assetReturnDone,
          hrClearanceDone: e.hrClearanceDone,
          accountsClearanceDone: e.accountsClearanceDone,
          itClearanceDone: e.itClearanceDone,
          exitInterviewDone: e.exitInterviewDone,
          exitInterviewNotes: e.exitInterviewNotes,
          clearanceRemarks: e.clearanceRemarks,
          clearanceComplete: isExitClearanceComplete(e),
          relievingLetterStatus: e.relievingLetterStatus,
          relievingLetterIssuedAt: toIsoDateOnly(e.relievingLetterIssuedAt),
          relievingLetterOverrideReason: e.relievingLetterOverrideReason,
          experienceLetterStatus: e.experienceLetterStatus,
          experienceLetterIssuedAt: toIsoDateOnly(e.experienceLetterIssuedAt),
          createdAt: e.createdAt.toISOString(),
          createdByName: e.createdBy.name,
        })),
        references: {
          activeAssetCount,
          settlementCases: settlementCases.map((s) => ({
            id: s.id,
            companyCode: s.company.code,
            companyName: s.company.name,
            status: s.status,
            exitDate: toIsoDateOnly(s.exitDate),
          })),
        },
        permissions: {
          isSelf,
          canRecommendProbation:
            !isSelf &&
            auth.role === ROLES.COMPANY_ADMIN &&
            coversAll,
          canApproveProbation: !isSelf && auth.role === ROLES.SUPER_ADMIN,
          canSubmitResignation: isSelf && activeCompanyIds.length > 0,
          canHrReviewResignation: !isSelf && auth.role === ROLES.HR,
          canSaApproveResignation: !isSelf && auth.role === ROLES.SUPER_ADMIN,
          canCreateExit: !isSelf && HR_ROLES.includes(auth.role),
          canTerminate: !isSelf && auth.role === ROLES.SUPER_ADMIN,
          canManageClearance: !isSelf && HR_ROLES.includes(auth.role),
          canOverrideRelievingLetter: !isSelf && auth.role === ROLES.SUPER_ADMIN,
          canDisableLogin: !isSelf && auth.role === ROLES.SUPER_ADMIN && employee.user.isActive,
          canRejoin:
            !isSelf &&
            auth.role === ROLES.SUPER_ADMIN &&
            employee.status !== 'ACTIVE' &&
            activeCompanyIds.length === 0 &&
            employee.rejoinedAs.every((r) => r.status !== 'ACTIVE'),
        },
      },
    })
  })
}
