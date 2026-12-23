import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import {
  ApiError,
  assertCompanyInScope,
  type AuthContext,
} from '@/lib/api-auth'
import {
  ASSET_ASSIGNMENT_OUTCOME,
  ASSET_STATUS,
  AUDIT_ACTIONS,
} from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import {
  ASSET_SUMMARY_INCLUDE,
  type AssetSummaryDTO,
} from '@/lib/assets/queries'
import {
  getAssetMetadataStatusError,
  resolveAssetReturnPlan,
} from '@/lib/assets/status'

export interface AssetCreateInput {
  companyId: string
  assetTag: string
  category: string
  make?: string | null
  model: string
  serialNumber?: string | null
  condition: string
  notes?: string | null
}

export interface AssetUpdateInput {
  assetTag?: string
  category?: string
  make?: string | null
  model?: string
  serialNumber?: string | null
  status?: string
  condition?: string
  notes?: string | null
}

export interface AssetIssueInput {
  employeeId: string
  issueCondition?: string
  issueNotes?: string | null
  acknowledgementRef?: string | null
}

export interface AssetReturnRequestInput {
  outcome: string
  returnCondition?: string | null
  nextAssetStatus?: string
  closeNotes?: string | null
}

const ASSIGNMENT_EMPLOYEE_INCLUDE = {
  employee: {
    select: {
      id: true,
      employeeCode: true,
      user: { select: { name: true } },
    },
  },
} as const satisfies Prisma.AssetAssignmentInclude

export type AssetAssignmentMutationDTO = Prisma.AssetAssignmentGetPayload<{
  include: typeof ASSIGNMENT_EMPLOYEE_INCLUDE
}>

/**
 * Registers a new asset in an active administered company inside a transaction
 * with an audit log entry.
 */
export async function createAsset(
  auth: AuthContext,
  administeredIds: string[] | null,
  body: AssetCreateInput
): Promise<AssetSummaryDTO> {
  assertCompanyInScope(body.companyId, administeredIds)

  const company = await db.company.findUnique({
    where: { id: body.companyId },
    select: { id: true, code: true, isActive: true },
  })
  if (!company || !company.isActive) {
    throw new ApiError(404, 'Active company not found')
  }

  return db.$transaction(async (tx) => {
    const created = await tx.asset.create({
      data: {
        companyId: body.companyId,
        assetTag: body.assetTag,
        category: body.category,
        make: body.make,
        model: body.model,
        serialNumber: body.serialNumber,
        condition: body.condition,
        notes: body.notes,
      },
      include: ASSET_SUMMARY_INCLUDE,
    })

    await logAudit(tx, auth.userId, AUDIT_ACTIONS.ASSET_CREATED, 'Asset', created.id, {
      companyId: created.companyId,
      assetTag: created.assetTag,
      category: created.category,
      serialNumber: created.serialNumber,
    })

    return created
  })
}

/**
 * Updates asset metadata, condition, or non-custody status for an administered asset.
 */
export async function updateAsset(
  auth: AuthContext,
  administeredIds: string[] | null,
  id: string,
  body: AssetUpdateInput
): Promise<AssetSummaryDTO> {
  const existing = await db.asset.findUnique({
    where: { id },
    select: { id: true, companyId: true, status: true, assetTag: true },
  })
  if (!existing) {
    throw new ApiError(404, 'Asset not found')
  }
  assertCompanyInScope(existing.companyId, administeredIds)

  const statusError = getAssetMetadataStatusError(existing.status, body.status)
  if (statusError) {
    throw new ApiError(409, statusError)
  }

  return db.$transaction(async (tx) => {
    const row = await tx.asset.update({
      where: { id: existing.id },
      data: {
        ...(body.assetTag !== undefined ? { assetTag: body.assetTag } : {}),
        ...(body.category !== undefined ? { category: body.category } : {}),
        ...(body.make !== undefined ? { make: body.make } : {}),
        ...(body.model !== undefined ? { model: body.model } : {}),
        ...(body.serialNumber !== undefined ? { serialNumber: body.serialNumber } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
        ...(body.condition !== undefined ? { condition: body.condition } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
      },
      include: ASSET_SUMMARY_INCLUDE,
    })

    await logAudit(tx, auth.userId, AUDIT_ACTIONS.ASSET_UPDATED, 'Asset', row.id, {
      companyId: row.companyId,
      assetTag: row.assetTag,
      changes: Object.keys(body),
    })

    return row
  })
}

/**
 * Atomically issues an AVAILABLE asset to an active same-company employee.
 */
export async function issueAsset(
  auth: AuthContext,
  administeredIds: string[] | null,
  id: string,
  body: AssetIssueInput
): Promise<AssetAssignmentMutationDTO> {
  const asset = await db.asset.findUnique({
    where: { id },
    select: { id: true, companyId: true, assetTag: true, status: true, condition: true },
  })
  if (!asset) {
    throw new ApiError(404, 'Asset not found')
  }
  assertCompanyInScope(asset.companyId, administeredIds)

  const employee = await db.employee.findUnique({
    where: { id: body.employeeId },
    select: {
      id: true,
      employeeCode: true,
      status: true,
      assignments: {
        where: { companyId: asset.companyId, isActive: true },
        select: { id: true },
      },
    },
  })
  if (!employee) {
    throw new ApiError(404, 'Employee not found')
  }
  if (employee.status !== 'ACTIVE') {
    throw new ApiError(409, 'Cannot issue asset to an inactive employee')
  }
  if (employee.assignments.length === 0) {
    throw new ApiError(
      403,
      'Forbidden: employee is not assigned to the asset owning company'
    )
  }

  const issueCondition = body.issueCondition ?? asset.condition

  return db.$transaction(async (tx) => {
    // Atomic guard: only transitions if Asset is currently AVAILABLE
    const locked = await tx.asset.updateMany({
      where: { id: asset.id, status: ASSET_STATUS.AVAILABLE },
      data: { status: ASSET_STATUS.ISSUED, condition: issueCondition },
    })
    if (locked.count === 0) {
      throw new ApiError(409, 'Asset is not available for issue')
    }

    const assignment = await tx.assetAssignment.create({
      data: {
        assetId: asset.id,
        employeeId: employee.id,
        outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE,
        issuedById: auth.userId,
        issueCondition,
        issueNotes: body.issueNotes ?? null,
        acknowledgementRef: body.acknowledgementRef ?? null,
      },
      include: ASSIGNMENT_EMPLOYEE_INCLUDE,
    })

    await logAudit(tx, auth.userId, AUDIT_ACTIONS.ASSET_ISSUED, 'Asset', asset.id, {
      companyId: asset.companyId,
      assetTag: asset.assetTag,
      assignmentId: assignment.id,
      employeeId: employee.id,
      employeeCode: employee.employeeCode,
      issueCondition,
      acknowledgementRef: assignment.acknowledgementRef,
    })

    return assignment
  })
}

/**
 * Atomically closes an ACTIVE asset assignment as RETURNED or LOST.
 */
export async function returnAsset(
  auth: AuthContext,
  administeredIds: string[] | null,
  id: string,
  body: AssetReturnRequestInput
): Promise<AssetAssignmentMutationDTO | null> {
  const asset = await db.asset.findUnique({
    where: { id },
    select: { id: true, companyId: true, assetTag: true, status: true },
  })
  if (!asset) {
    throw new ApiError(404, 'Asset not found')
  }
  assertCompanyInScope(asset.companyId, administeredIds)

  if (asset.status !== ASSET_STATUS.ISSUED) {
    throw new ApiError(409, 'Asset is not currently issued')
  }

  const plan = resolveAssetReturnPlan(body, new Date())

  return db.$transaction(async (tx) => {
    const active = await tx.assetAssignment.findFirst({
      where: { assetId: asset.id, outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE },
      select: { id: true, employeeId: true },
    })
    if (!active) {
      throw new ApiError(409, 'No active assignment found for this asset')
    }

    const closed = await tx.assetAssignment.updateMany({
      where: { id: active.id, outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE },
      data: plan.isLost
        ? {
            outcome: ASSET_ASSIGNMENT_OUTCOME.LOST,
            returnedAt: null,
            lostAt: plan.lostAt,
            closedById: auth.userId,
            returnCondition: null,
            closeNotes: plan.closeNotes,
          }
        : {
            outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
            returnedAt: plan.returnedAt,
            lostAt: null,
            closedById: auth.userId,
            returnCondition: plan.returnCondition,
            closeNotes: plan.closeNotes,
          },
    })
    if (closed.count === 0) {
      throw new ApiError(409, 'Asset assignment was already closed concurrently')
    }

    await tx.asset.update({
      where: { id: asset.id },
      data: plan.isLost
        ? { status: ASSET_STATUS.LOST }
        : {
            status: plan.nextAssetStatus,
            ...(body.returnCondition ? { condition: body.returnCondition } : {}),
          },
    })

    const assignmentRow = await tx.assetAssignment.findUnique({
      where: { id: active.id },
      include: ASSIGNMENT_EMPLOYEE_INCLUDE,
    })

    await logAudit(tx, auth.userId, plan.auditAction, 'Asset', asset.id, {
      companyId: asset.companyId,
      assetTag: asset.assetTag,
      assignmentId: active.id,
      employeeId: active.employeeId,
      outcome: body.outcome,
      nextAssetStatus: plan.nextAssetStatus,
      ...(plan.isLost ? {} : { returnCondition: body.returnCondition }),
      closeNotes: plan.closeNotes,
    })

    return assignmentRow
  })
}
