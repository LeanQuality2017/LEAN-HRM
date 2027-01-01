import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import {
  AUDIT_ACTIONS,
  EXIT_STATUS,
  EXIT_TYPE,
  HR_ROLES,
  LETTER_ISSUANCE_STATUS,
  LIFECYCLE_REASON_MIN,
  RESIGNATION_STATUS,
  ROLES,
  todayISO,
} from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { parseIsoDateStrict, toIsoDateOnly } from '@/lib/employees/employment-policy'
import { canAdminFullyScopeEmployee } from '@/lib/employees/profile-policy'
import {
  exitActionSchema,
  extractCompanyIds,
  isExitClearanceComplete,
  isFutureExitDate,
} from '@/lib/employees/lifecycle-policy'
import {
  applyExitAssignmentEndings,
  lockEmployeeLifecycle,
} from '@/lib/employees/lifecycle-service'
import { handleBackdatedExitPayrollImpact } from '@/lib/payroll/backdated-exit'

// PATCH /api/employees/[id]/lifecycle/exits/[exitId]
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; exitId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id, exitId } = await context.params
    const body = validateBody(exitActionSchema, await req.json())

    const administeredIds = await getAdministeredCompanyIds(auth)

    const result = await db.$transaction(async (tx) => {
      await lockEmployeeLifecycle(tx, id)

      const exit = await tx.employeeExitRecord.findFirst({
        where: { id: exitId, employeeId: id },
        select: {
          id: true,
          employeeId: true,
          resignationRequestId: true,
          exitType: true,
          status: true,
          companyIds: true,
          effectiveDate: true,
          actualLastWorkingDate: true,
          appliedAt: true,
          workHandoverDone: true,
          assetReturnDone: true,
          hrClearanceDone: true,
          accountsClearanceDone: true,
          itClearanceDone: true,
          exitInterviewDone: true,
          employee: { select: { userId: true } },
          resignationRequest: { select: { status: true } },
        },
      })
      if (!exit) throw new ApiError(404, 'Exit record not found')
      if (exit.status === EXIT_STATUS.CANCELLED) {
        throw new ApiError(409, 'Cannot modify a cancelled exit record')
      }
      if (auth.userId === exit.employee.userId || auth.employeeId === exit.employeeId) {
        throw new ApiError(403, 'Forbidden: cannot modify your own exit record')
      }

      const exitCompanyIds = extractCompanyIds(exit.companyIds)
      const coversAll =
        auth.role === ROLES.SUPER_ADMIN ||
        canAdminFullyScopeEmployee(administeredIds, exitCompanyIds)
      if (!coversAll) {
        throw new ApiError(403, 'Forbidden: exit covers companies outside your scope')
      }

      if (body.action === 'UPDATE_CLEARANCE') {
        const updated = await tx.employeeExitRecord.update({
          where: { id: exit.id },
          data: {
            workHandoverDone: body.workHandoverDone,
            assetReturnDone: body.assetReturnDone,
            hrClearanceDone: body.hrClearanceDone,
            accountsClearanceDone: body.accountsClearanceDone,
            itClearanceDone: body.itClearanceDone,
            exitInterviewDone: body.exitInterviewDone,
            exitInterviewNotes: body.exitInterviewNotes,
            clearanceRemarks: body.clearanceRemarks,
          },
          select: {
            id: true,
            workHandoverDone: true,
            assetReturnDone: true,
            hrClearanceDone: true,
            accountsClearanceDone: true,
            itClearanceDone: true,
            exitInterviewDone: true,
          },
        })

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.EMPLOYEE_EXIT_CLEARANCE_UPDATE,
          'EmployeeExitRecord',
          exit.id,
          {
            employeeId: exit.employeeId,
            clearanceComplete: isExitClearanceComplete(updated),
          }
        )

        return { id: exit.id, clearanceComplete: isExitClearanceComplete(updated) }
      }

      if (body.action === 'ISSUE_RELIEVING_LETTER') {
        const clearanceComplete = isExitClearanceComplete(exit)
        if (!clearanceComplete) {
          if (auth.role !== ROLES.SUPER_ADMIN) {
            throw new ApiError(
              403,
              'Forbidden: only Super Admin can issue a relieving letter before clearance is complete'
            )
          }
          if (!body.overrideReason || body.overrideReason.length < LIFECYCLE_REASON_MIN) {
            throw new ApiError(
              400,
              `Override reason (at least ${LIFECYCLE_REASON_MIN} characters) is required before clearance completion`
            )
          }
        }

        const issuedDateObj = body.issuedAt
          ? parseIsoDateStrict(body.issuedAt)!
          : parseIsoDateStrict(todayISO())!

        await tx.employeeExitRecord.update({
          where: { id: exit.id },
          data: {
            relievingLetterStatus: LETTER_ISSUANCE_STATUS.ISSUED,
            relievingLetterIssuedAt: issuedDateObj,
            relievingLetterOverrideReason: clearanceComplete ? null : body.overrideReason ?? null,
            relievingLetterAuthorizedById: auth.userId,
          },
        })

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.EMPLOYEE_EXIT_LETTER_ISSUE,
          'EmployeeExitRecord',
          exit.id,
          {
            employeeId: exit.employeeId,
            letterType: 'RELIEVING',
            overrideBeforeClearance: !clearanceComplete,
          }
        )

        return {
          id: exit.id,
          relievingLetterStatus: LETTER_ISSUANCE_STATUS.ISSUED,
          overrideUsed: !clearanceComplete,
        }
      }

      if (body.action === 'ISSUE_EXPERIENCE_LETTER') {
        const issuedDateObj = body.issuedAt
          ? parseIsoDateStrict(body.issuedAt)!
          : parseIsoDateStrict(todayISO())!

        await tx.employeeExitRecord.update({
          where: { id: exit.id },
          data: {
            experienceLetterStatus: LETTER_ISSUANCE_STATUS.ISSUED,
            experienceLetterIssuedAt: issuedDateObj,
            experienceLetterAuthorizedById: auth.userId,
          },
        })

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.EMPLOYEE_EXIT_LETTER_ISSUE,
          'EmployeeExitRecord',
          exit.id,
          {
            employeeId: exit.employeeId,
            letterType: 'EXPERIENCE',
          }
        )

        return {
          id: exit.id,
          experienceLetterStatus: LETTER_ISSUANCE_STATUS.ISSUED,
        }
      }

      // COMPLETE_EXIT
      if (exit.exitType === EXIT_TYPE.TERMINATION && auth.role !== ROLES.SUPER_ADMIN) {
        throw new ApiError(403, 'Forbidden: only Super Admin can complete a termination')
      }
      if (exit.status === EXIT_STATUS.COMPLETED) {
        throw new ApiError(409, 'Exit is already completed')
      }
      if (exit.resignationRequest?.status === RESIGNATION_STATUS.WITHDRAWAL_REQUESTED) {
        throw new ApiError(
          409,
          'Cannot complete exit while a resignation withdrawal request is pending'
        )
      }

      const effIso = toIsoDateOnly(exit.effectiveDate) ?? todayISO()
      if (isFutureExitDate(effIso, todayISO()) && !body.actualLastWorkingDate) {
        throw new ApiError(
          400,
          'Future-dated exit cannot be completed early without recording an actual last working date on or before today'
        )
      }

      const endedAt = body.actualLastWorkingDate
        ? parseIsoDateStrict(body.actualLastWorkingDate)!
        : exit.actualLastWorkingDate ?? exit.effectiveDate
      const endedIso = toIsoDateOnly(endedAt) ?? todayISO()
      if (isFutureExitDate(endedIso, todayISO())) {
        throw new ApiError(400, 'Actual last working date cannot be in the future when completing exit')
      }

      // Update actualLwd & mark COMPLETED conditionally
      const claimed = await tx.employeeExitRecord.updateMany({
        where: {
          id: exit.id,
          status: { in: [EXIT_STATUS.SCHEDULED, EXIT_STATUS.IN_CLEARANCE] },
        },
        data: {
          status: EXIT_STATUS.COMPLETED,
          actualLastWorkingDate: endedAt,
          ...(body.remarks !== undefined ? { remarks: body.remarks } : {}),
        },
      })
      if (claimed.count !== 1) {
        throw new ApiError(409, 'Exit record was already completed concurrently')
      }

      const endingOutcome = await applyExitAssignmentEndings(tx, {
        exitRecordId: exit.id,
        endedAt,
      })

      await handleBackdatedExitPayrollImpact(tx, {
        employeeId: exit.employeeId,
        companyIds: exitCompanyIds,
        exitDate: endedAt,
        actorUserId: auth.userId,
        trigger: 'COMPLETE_EXIT',
      })

      if (exit.resignationRequestId) {
        await tx.employeeResignationRequest.update({
          where: { id: exit.resignationRequestId },
          data: {
            status: RESIGNATION_STATUS.COMPLETED,
            actualLastWorkingDate: endedAt,
          },
        })
      }

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.EMPLOYEE_EXIT_COMPLETE,
        'EmployeeExitRecord',
        exit.id,
        {
          employeeId: exit.employeeId,
          exitType: exit.exitType,
          endedCount: endingOutcome.endedCount,
          remainingActiveCount: endingOutcome.remainingActiveCount,
        }
      )

      return {
        id: exit.id,
        status: EXIT_STATUS.COMPLETED,
        endedCount: endingOutcome.endedCount,
        remainingActiveCount: endingOutcome.remainingActiveCount,
      }
    })

    return Response.json({ ok: true, data: result })
  })
}
