import { db } from '@/lib/db'
import { Prisma } from '@prisma/client'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ADMIN_ROLES, LEAVE_STATUS, ATTENDANCE_STATUS, AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, leavePatchSchema } from '@/lib/validation'
import { sendLeaveStatusEmail } from '@/lib/mail'
import {
  assertCanApply,
  computeAvailableBalance,
  computeLeavePreview,
  formatLeaveDays,
  getLeaveYear,
  getLeaveYearBoundaries,
  hasDeductionDrift,
  LeaveBalanceError,
  parseDeductionPayload,
  serializeDeductionPayload,
} from '@/lib/leave'
import { executeApprovedLeaveCancellationReconciliation } from '@/lib/leave/cancellation-runner'
import { assertAttendanceNotLocked } from '@/lib/attendance/lock'
import { normalizeDateKey, dateKeyToUtcDate, DEFAULT_TIMEZONE } from '@/lib/shared/timezone'
import { resolveDisplayName } from '@/lib/display-name'

// PATCH /api/leaves/:id - approve/reject/cancel (COMPANY_ADMIN or SUPER_ADMIN only; HR cannot approve/reject)
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id required')
    const body = validateBody(leavePatchSchema, await req.json())
    const status = body.status
    const cancelReason = (body.reason ?? body.comment ?? '').trim()
    if (status === LEAVE_STATUS.CANCELLED && cancelReason.length < 3) {
      throw new ApiError(400, 'Cancellation reason must be at least 3 characters')
    }

    const leave = await db.leaveRequest.findUnique({
      where: { id },
      include: {
        employee: {
          include: {
            assignments: { where: { isActive: true } },
            user: { select: { name: true, email: true, role: true } },
          },
        },
        leaveType: { select: { name: true, isUnpaid: true, companyId: true } },
      },
    })
    if (!leave) throw new ApiError(404, 'Leave not found')

    if (leave.status !== LEAVE_STATUS.PENDING && leave.status !== LEAVE_STATUS.APPROVED) {
      throw new ApiError(
        400,
        'Leave requests in terminal status (REJECTED/CANCELLED) cannot be modified'
      )
    }
    if (leave.status === LEAVE_STATUS.APPROVED && status === LEAVE_STATUS.APPROVED) {
      throw new ApiError(400, 'Leave request is already approved')
    }

    // Employee cannot review/approve own leave request
    if (leave.employee.userId === auth.userId) {
      throw new ApiError(403, 'Employees cannot approve their own leave request')
    }

    // Enforce authorization against the actual leave company AND active employee-company assignment
    const leaveCompanyId =
      leave.leaveType.companyId ?? leave.employee.assignments[0]?.companyId
    if (!leaveCompanyId) {
      throw new ApiError(400, 'Leave company could not be resolved')
    }
    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(leaveCompanyId, administeredIds)

    const hasActiveAssignment = leave.employee.assignments.some(
      (a) => a.companyId === leaveCompanyId && a.isActive !== false
    )
    if (!hasActiveAssignment) {
      throw new ApiError(
        400,
        'Employee no longer has an active assignment in the leave request company'
      )
    }

    // Role-based leave approval routing
    const requesterRole = leave.employee.user?.role ?? ROLES.EMPLOYEE
    if (requesterRole === ROLES.COMPANY_ADMIN || requesterRole === ROLES.SUPER_ADMIN) {
      if (auth.role !== ROLES.SUPER_ADMIN) {
        throw new ApiError(
          403,
          'Forbidden: Company Admin and Super Admin leave requests can only be reviewed by Super Admin'
        )
      }
    } else if (auth.role !== ROLES.COMPANY_ADMIN && auth.role !== ROLES.SUPER_ADMIN) {
      throw new ApiError(
        403,
        'Forbidden: only Company Admin or Super Admin can review leave requests'
      )
    }

    const updated = await db.$transaction(async (tx) => {
      // Serialize concurrent leave approvals/rejections/cancellations for this employee+company
      if (typeof tx.$queryRaw === 'function') {
        const lockKey = `leave_emp_${leave.employeeId}_${leaveCompanyId}`
        await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey}))) AS _lock`
      }

      // Re-read the target leave inside the lock so status, deductions, external allocations,
      // and snapshots are always fresh from PostgreSQL.
      const freshLeave = await tx.leaveRequest.findUnique({
        where: { id },
        include: {
          employee: {
            include: {
              assignments: { where: { isActive: true } },
              user: { select: { name: true, email: true, role: true } },
            },
          },
          leaveType: { select: { name: true, isUnpaid: true, companyId: true } },
        },
      })
      if (!freshLeave) {
        throw new ApiError(404, 'Leave not found')
      }
      if (
        freshLeave.status !== LEAVE_STATUS.PENDING &&
        freshLeave.status !== LEAVE_STATUS.APPROVED
      ) {
        throw new ApiError(409, 'Already processed')
      }
      if (freshLeave.status === LEAVE_STATUS.APPROVED && status === LEAVE_STATUS.APPROVED) {
        throw new ApiError(409, 'Already processed')
      }

      const requesterDisplayName = resolveDisplayName({
        preferredName: freshLeave.employee.preferredName,
        firstName: freshLeave.employee.firstName,
        name: freshLeave.employee.user?.name ?? null,
        email: freshLeave.employee.user?.email ?? null,
      })

      const year = getLeaveYear(freshLeave.startDate)
      const isUnpaid = freshLeave.leaveType?.isUnpaid ?? false
      const expectedStatus = status === LEAVE_STATUS.APPROVED ? LEAVE_STATUS.PENDING : freshLeave.status

      const updateRes = await tx.leaveRequest.updateMany({
        where: { id, status: expectedStatus },
        data: {
          status,
          reviewComment: body.comment ?? null,
          reviewedById: auth.userId,
          reviewedAt: new Date(),
          ...(status === LEAVE_STATUS.CANCELLED
            ? {
                cancellationStatus: LEAVE_STATUS.CANCELLED,
                cancellationReason: cancelReason,
                cancellationRequestedAt: new Date(),
                cancellationReviewedById: auth.userId,
                cancellationReviewedAt: new Date(),
                cancellationReviewComment: body.comment ?? cancelReason,
              }
            : {}),
        },
      })

      if (updateRes.count === 0) {
        throw new ApiError(409, 'Already processed')
      }

      // Never fall back to another company for attendance updates
      const attendanceCompanyId = leaveCompanyId
      const leaveStart = new Date(freshLeave.startDate)
      const leaveEnd = new Date(freshLeave.endDate)

      const company = await tx.company.findUnique({
        where: { id: attendanceCompanyId },
        select: { timezone: true },
      })
      const timeZone = company?.timezone || DEFAULT_TIMEZONE

      // Lock coverage: verify dates are not inside a locked payroll month
      if (
        status === LEAVE_STATUS.APPROVED ||
        ((status === LEAVE_STATUS.REJECTED || status === LEAVE_STATUS.CANCELLED) &&
          expectedStatus === LEAVE_STATUS.APPROVED)
      ) {
        for (let d = new Date(leaveStart); d <= leaveEnd; d = new Date(d.getTime() + 86400000)) {
          const day = dateKeyToUtcDate(normalizeDateKey(d, timeZone))
          try {
            await assertAttendanceNotLocked(attendanceCompanyId, day, tx)
          } catch (err) {
            if (err instanceof ApiError && err.status === 409) {
              throw new ApiError(
                409,
                'Cannot process leave: attendance for this pay period is locked by a processed payroll run. Please ask Super Admin to revert the payroll run first.'
              )
            }
            throw err
          }
        }
      }

      let approvalPreview: Awaited<ReturnType<typeof computeLeavePreview>> | null = null
      let finalDeductibleDays = new Prisma.Decimal(freshLeave.deductibleDays.toString())
      let driftConfirmed = false

      if (status === LEAVE_STATUS.APPROVED) {
        const preview = await computeLeavePreview({
          employeeId: freshLeave.employeeId,
          leaveTypeId: freshLeave.leaveTypeId,
          startKey: normalizeDateKey(freshLeave.startDate, timeZone),
          endKey: normalizeDateKey(freshLeave.endDate, timeZone),
          excludeRequestId: id,
          mode: 'APPROVAL',
          tx,
        })
        approvalPreview = preview

        if (preview.unconfiguredSaturdays.length > 0) {
          throw new ApiError(
            409,
            `Cannot approve leave: unconfigured Saturday(s) in range (${preview.unconfiguredSaturdays.join(', ')}). Super Admin must configure them on the Working Calendar first.`,
            {
              code: 'UNCONFIGURED_SATURDAYS',
              unconfiguredSaturdays: preview.unconfiguredSaturdays,
            }
          )
        }

        if (preview.mixedPolicyBlocked) {
          throw new ApiError(
            409,
            preview.mixedPolicyBlockReason ??
              'Mixed leave type sandwich policy is not configured for this company.',
            { code: 'MIXED_POLICY_UNCONFIGURED' }
          )
        }

        if (!preview.hasWorkingDay) {
          throw new ApiError(
            409,
            'The working calendar changed after this request was submitted: the range no longer contains working days. Reject and re-apply the request.'
          )
        }

        const parsedStored = parseDeductionPayload(freshLeave.deductionBreakdown)
        const storedBreakdown = parsedStored?.days ?? null

        const drifted = hasDeductionDrift({
          storedDeductibleDays: formatLeaveDays(freshLeave.deductibleDays),
          storedLopSandwichDays: formatLeaveDays(freshLeave.lopSandwichDays),
          storedBreakdown,
          revised: {
            breakdown: preview.breakdown,
            ownSandwichDays: new Prisma.Decimal(preview.sandwichDays),
            totalDeductibleDays: new Prisma.Decimal(preview.totalDeductibleDays),
            lopSandwichDays: new Prisma.Decimal(preview.lopSandwichDays),
            externalDeductions: preview.externalDeductions.map((e) => ({
              leaveTypeId: e.leaveTypeId,
              leaveTypeName: e.leaveTypeName,
              days: new Prisma.Decimal(e.days),
              dates: e.dates,
            })),
            attributedDates: preview.attributedDates,
            mixedTypeInvolved: preview.mixedTypeInvolved,
            mixedPolicyBlocked: preview.mixedPolicyBlocked,
            mixedPolicyBlockReason: preview.mixedPolicyBlockReason,
            breakdownHash: preview.breakdownHash,
          },
        })

        if (drifted) {
          if (
            body.confirmRevisedDeduction !== true ||
            body.expectedBreakdownHash !== preview.breakdownHash
          ) {
            throw new ApiError(
              409,
              'The working calendar or adjacent leave deductions changed since submission. Review the original vs revised breakdown and confirm to approve.',
              {
                code: 'DEDUCTION_DRIFT_CONFIRMATION_REQUIRED',
                original: {
                  deductibleDays: formatLeaveDays(freshLeave.deductibleDays),
                  sandwichDays: formatLeaveDays(freshLeave.sandwichDays),
                  lopSandwichDays: formatLeaveDays(freshLeave.lopSandwichDays),
                  breakdown: storedBreakdown ?? [],
                },
                revised: {
                  deductibleDays: preview.totalDeductibleDays,
                  sandwichDays: preview.sandwichDays,
                  lopSandwichDays: preview.lopSandwichDays,
                  breakdown: preview.breakdown,
                  breakdownHash: preview.breakdownHash,
                  externalDeductions: preview.externalDeductions,
                },
              }
            )
          }
          driftConfirmed = true
        }

        finalDeductibleDays = new Prisma.Decimal(preview.totalDeductibleDays)

        // Persist revised breakdown, attributed dates, and policy snapshot
        await tx.leaveRequest.update({
          where: { id },
          data: {
            deductibleDays: finalDeductibleDays,
            sandwichDays: new Prisma.Decimal(preview.sandwichDays),
            lopSandwichDays: new Prisma.Decimal(preview.lopSandwichDays),
            deductionBreakdown: serializeDeductionPayload(
              preview.breakdown,
              preview.externalDeductions
            ) as unknown as Prisma.InputJsonValue,
            mixedPolicySnapshot: preview.mixedTypeInvolved
              ? preview.mixedLeaveSandwichPolicy
              : null,
            sandwichAttributedDates: preview.attributedDates,
          },
        })

        // Deduct from request's own leaveType balance
        if (!isUnpaid && finalDeductibleDays.greaterThan(0)) {
          const leaveBalance = await tx.leaveBalance.findUnique({
            where: {
              employeeId_leaveTypeId_year: {
                employeeId: freshLeave.employeeId,
                leaveTypeId: freshLeave.leaveTypeId,
                year,
              },
            },
          })

          const available = new Prisma.Decimal(preview.availableBalance)
          try {
            assertCanApply({
              available,
              requestedDays: finalDeductibleDays,
              isUnpaid,
            })
          } catch (err) {
            if (err instanceof LeaveBalanceError) {
              throw new ApiError(400, err.message)
            }
            throw err
          }

          const otherPendingDays = new Prisma.Decimal(preview.pending)
          if (leaveBalance) {
            const minRequiredRemaining = finalDeductibleDays.add(otherPendingDays)
            const updatedCount = await tx.$executeRaw`
              UPDATE "LeaveBalance"
              SET "used" = "used" + ${finalDeductibleDays}
              WHERE "id" = ${leaveBalance.id}
                AND ("credited" + "carriedForward" - "lapsed" - "encashed") - "used" >= ${minRequiredRemaining}
            `
            if (updatedCount === 0) {
              throw new ApiError(400, 'Insufficient leave balance')
            }
          } else {
            await tx.leaveBalance.create({
              data: {
                employeeId: freshLeave.employeeId,
                leaveTypeId: freshLeave.leaveTypeId,
                year,
                credited: new Prisma.Decimal('0.00'),
                used: finalDeductibleDays,
              },
            })
          }
        }

        // Deduct any external leave type sandwich days (e.g. mixed policy PRECEDING/FOLLOWING)
        const { yearStart, yearEnd } = getLeaveYearBoundaries(year)
        for (const ext of preview.externalDeductions) {
          const extDays = new Prisma.Decimal(ext.days)
          if (extDays.lessThanOrEqualTo(0)) continue
          const extLt = await tx.leaveType.findUnique({
            where: { id: ext.leaveTypeId },
            select: { isUnpaid: true },
          })
          if (extLt?.isUnpaid) continue

          const [extBal, extPending] = await Promise.all([
            tx.leaveBalance.findUnique({
              where: {
                employeeId_leaveTypeId_year: {
                  employeeId: freshLeave.employeeId,
                  leaveTypeId: ext.leaveTypeId,
                  year,
                },
              },
            }),
            tx.leaveRequest.findMany({
              where: {
                employeeId: freshLeave.employeeId,
                leaveTypeId: ext.leaveTypeId,
                status: LEAVE_STATUS.PENDING,
                startDate: { gte: yearStart, lte: yearEnd },
              },
              select: { deductibleDays: true },
            }),
          ])
          const extPendingSum = extPending.reduce(
            (sum, r) => sum.add(new Prisma.Decimal(r.deductibleDays.toString())),
            new Prisma.Decimal('0.00')
          )
          const extAvailable = computeAvailableBalance({
            credited: extBal?.credited ?? 0,
            carriedForward: extBal?.carriedForward ?? 0,
            used: extBal?.used ?? 0,
            encashed: extBal?.encashed ?? 0,
            lapsed: extBal?.lapsed ?? 0,
            pending: extPendingSum,
          }).available

          if (extAvailable.lessThan(extDays)) {
            throw new ApiError(
              400,
              `Insufficient balance in ${ext.leaveTypeName} for mixed-leave sandwich deduction (${ext.days} day(s)).`
            )
          }

          if (extBal) {
            const minReq = extDays.add(extPendingSum)
            const upd = await tx.$executeRaw`
              UPDATE "LeaveBalance"
              SET "used" = "used" + ${extDays}
              WHERE "id" = ${extBal.id}
                AND ("credited" + "carriedForward" - "lapsed" - "encashed") - "used" >= ${minReq}
            `
            if (upd === 0) {
              throw new ApiError(400, `Insufficient balance in ${ext.leaveTypeName}`)
            }
          }
        }
      } else if (
        (status === LEAVE_STATUS.REJECTED || status === LEAVE_STATUS.CANCELLED) &&
        expectedStatus === LEAVE_STATUS.APPROVED
      ) {
        await executeApprovedLeaveCancellationReconciliation(tx, {
          freshLeave,
          leaveCompanyId: attendanceCompanyId,
          timeZone,
          actorUserId: auth.userId,
        })
      }

      const rec = await tx.leaveRequest.findUnique({ where: { id } })

      // On approval, mark attendance as LEAVE for the working days of the range.
      if (status === LEAVE_STATUS.APPROVED) {
        const workingDays = (approvalPreview?.breakdown ?? []).filter(
          (day) => day.status === 'WORKING_DAY' && day.reason === 'WORKING_LEAVE_DAY'
        )
        for (const workingDay of workingDays) {
          const day = dateKeyToUtcDate(workingDay.dateKey)
          const existing = await tx.attendance.findUnique({
            where: {
              employeeId_companyId_date: {
                employeeId: freshLeave.employeeId,
                companyId: attendanceCompanyId,
                date: day,
              },
            },
          })
          if (existing) {
            await tx.attendance.update({
              where: {
                employeeId_companyId_date: {
                  employeeId: freshLeave.employeeId,
                  companyId: attendanceCompanyId,
                  date: day,
                },
              },
              data: { status: ATTENDANCE_STATUS.LEAVE, note: 'Approved leave' },
            })
          } else {
            await tx.attendance.create({
              data: {
                employeeId: freshLeave.employeeId,
                companyId: attendanceCompanyId,
                date: day,
                status: ATTENDANCE_STATUS.LEAVE,
                source: 'MANUAL',
                note: 'Approved leave',
              },
            })
          }
        }
        await tx.notification.create({
          data: {
            userId: freshLeave.employee.userId,
            title: 'Leave approved',
            message: `${requesterDisplayName}, your leave (${finalDeductibleDays.toFixed(2)} day(s)) was approved.`,
            link: '/leaves',
          },
        })
      } else if (status === LEAVE_STATUS.REJECTED) {
        await tx.notification.create({
          data: {
            userId: freshLeave.employee.userId,
            title: 'Leave rejected',
            message: body.comment
              ? `${requesterDisplayName}, ${body.comment}`
              : `${requesterDisplayName}, your leave request was rejected.`,
            link: '/leaves',
          },
        })
      }

      const auditAction =
        status === LEAVE_STATUS.APPROVED ? AUDIT_ACTIONS.LEAVE_APPROVE : AUDIT_ACTIONS.LEAVE_REJECT
      await logAudit(tx, auth.userId, auditAction, 'LeaveRequest', id, {
        deductibleDays: finalDeductibleDays.toFixed(2),
        originalDeductibleDays: formatLeaveDays(freshLeave.deductibleDays),
        driftConfirmed,
        employeeId: freshLeave.employeeId,
        companyId: leaveCompanyId,
        status,
      })

      return rec
    })

    if (
      leave.employee.user?.email &&
      (status === LEAVE_STATUS.APPROVED || status === LEAVE_STATUS.REJECTED)
    ) {
      sendLeaveStatusEmail(leave.employee.user.email, {
        name: leave.employee.user.name || 'Employee',
        leaveType: leave.leaveType?.name || 'Leave',
        startDate: new Date(leave.startDate).toISOString().split('T')[0],
        endDate: new Date(leave.endDate).toISOString().split('T')[0],
        status,
        reviewerComment: body.comment,
      }).catch((err) => console.error('[EMAIL:LEAVE_STATUS_ERROR]', err))
    }

    return Response.json({
      ok: true,
      data: updated
        ? {
            ...updated,
            deductibleDays: formatLeaveDays(updated.deductibleDays),
            sandwichDays: formatLeaveDays(updated.sandwichDays),
            lopSandwichDays: formatLeaveDays(updated.lopSandwichDays),
          }
        : updated,
    })
  })
}
