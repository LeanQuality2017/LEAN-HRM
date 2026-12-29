import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ApiError, type AuthContext } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { getInstituteScope, assertRecordInInstituteScope } from '@/lib/institute/scope'
import { HR_ROLES } from '@/lib/constants'
import { serializeMoney } from '@/lib/shared/money'
import { checkStudentResumeReadiness, RESUME_REQUIRED_REASON } from '@/lib/institute/student-documents'
import { canManagePlacement, canViewPlacementSalary, type PlacementActor } from './placement-permissions'
import { normalizeHiringCompany, normalizeRecruiter, normalizeOptionalEmail, normalizeOptionalPhone } from './placement-partners'
import { normalizeExternalCandidate } from './placement-candidates'
import { canTransitionPlacement } from './placement-workflow'

export type DbClient = Prisma.TransactionClient | typeof db

export async function requirePlacementScope(
  auth: Pick<AuthContext, 'userId' | 'role'>
): Promise<string[] | null> {
  if (!isInstituteEnabled()) {
    throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
  }
  if (!HR_ROLES.includes(auth.role)) {
    throw new ApiError(403, 'Forbidden: insufficient permissions')
  }
  return getInstituteScope(auth)
}

export function getPlacementActor(
  auth: Pick<AuthContext, 'role'>,
  scopeIds: string[] | null
): PlacementActor {
  return { role: auth.role, instituteIds: scopeIds }
}

export function assertPlacementManageAccess(
  auth: Pick<AuthContext, 'role'>,
  scopeIds: string[] | null,
  companyId: string
): void {
  if (!canManagePlacement(getPlacementActor(auth, scopeIds), companyId)) {
    throw new ApiError(403, 'Forbidden: institute placement operation out of scope')
  }
}

export function canViewSalaryForCompany(
  auth: Pick<AuthContext, 'role'>,
  scopeIds: string[] | null,
  companyId: string
): boolean {
  return canViewPlacementSalary(getPlacementActor(auth, scopeIds), companyId)
}

export function serializeMoneyOrNull(value: Prisma.Decimal | string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null
  return serializeMoney(value)
}

export function parseOptionalDate(input: unknown, label: string): Date | null {
  if (input === null || input === undefined) return null
  if (typeof input !== 'string') throw new ApiError(400, `${label} must be a valid date`)
  const trimmed = input.trim()
  if (!trimmed) return null
  const parsed = new Date(trimmed)
  if (!Number.isFinite(parsed.getTime())) {
    throw new ApiError(400, `${label} must be a valid date`)
  }
  return parsed
}

export function parseRequiredDate(input: unknown, label: string): Date {
  const parsed = parseOptionalDate(input, label)
  if (!parsed) throw new ApiError(400, `${label} is required`)
  return parsed
}

export function assertNotFutureDate(date: Date, label: string, now = new Date()): void {
  if (date.getTime() > now.getTime()) {
    throw new ApiError(400, `${label} cannot be in the future`)
  }
}

export function mapDomainError(err: unknown, fallback = 'Invalid placement request'): never {
  if (err instanceof ApiError) throw err
  const message = err instanceof Error && err.message ? err.message : fallback
  throw new ApiError(400, message)
}

export function normalizeHiringCompanyOrThrow(input: { name: unknown; website?: unknown; location?: unknown }) {
  try {
    return normalizeHiringCompany(input)
  } catch (err) {
    mapDomainError(err, 'Invalid hiring company details')
  }
}

export function normalizeRecruiterOrThrow(input: { companyId: unknown; name: unknown; email?: unknown; phone?: unknown }) {
  try {
    return normalizeRecruiter(input)
  } catch (err) {
    mapDomainError(err, 'Invalid recruiter details')
  }
}

export function normalizeCandidateOrThrow(input: {
  fullName: unknown
  email?: unknown
  phone?: unknown
  source?: unknown
}) {
  try {
    return normalizeExternalCandidate(input)
  } catch (err) {
    mapDomainError(err, 'Invalid external candidate details')
  }
}

export function normalizeOptionalEmailOrThrow(value: unknown, label: string): string | null {
  try {
    return normalizeOptionalEmail(value, label)
  } catch (err) {
    mapDomainError(err, `Invalid ${label.toLowerCase()}`)
  }
}

export function normalizeOptionalPhoneOrThrow(value: unknown, label: string): string | null {
  try {
    return normalizeOptionalPhone(value, label)
  } catch (err) {
    mapDomainError(err, `Invalid ${label.toLowerCase()}`)
  }
}

export function normalizeNameForUniqueness(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  return 'code' in err && (err as { code?: unknown }).code === 'P2002'
}

export async function assertStudentResumeReady(studentId: string, client: DbClient = db): Promise<void> {
  const readiness = await checkStudentResumeReadiness(studentId, client)
  if (!readiness.placementReady) {
    throw new ApiError(409, RESUME_REQUIRED_REASON, {
      field: 'resume',
      code: 'RESUME_REQUIRED',
    })
  }
}

export async function assertExternalCandidateResumeReady(
  client: DbClient,
  candidate: { id: string; companyId: string; resumeDocumentId: string | null }
): Promise<void> {
  if (!candidate.resumeDocumentId) {
    throw new ApiError(409, RESUME_REQUIRED_REASON, {
      field: 'resume',
      code: 'RESUME_REQUIRED',
    })
  }
  const doc = await client.document.findUnique({
    where: { id: candidate.resumeDocumentId },
    select: { id: true, ownerType: true, ownerId: true, type: true, deletedAt: true },
  })
  if (
    !doc ||
    doc.deletedAt ||
    doc.ownerType !== 'EXTERNAL_CANDIDATE' ||
    doc.ownerId !== candidate.id ||
    doc.type !== 'RESUME'
  ) {
    throw new ApiError(409, RESUME_REQUIRED_REASON, {
      field: 'resume',
      code: 'RESUME_REQUIRED',
    })
  }
}

export async function assertDocumentBelongsToOwner(
  client: DbClient,
  documentId: string,
  options: { ownerType: string; ownerId: string; type: string; label: string }
): Promise<void> {
  const doc = await client.document.findUnique({
    where: { id: documentId },
    select: { id: true, ownerType: true, ownerId: true, type: true, deletedAt: true },
  })
  if (
    !doc ||
    doc.deletedAt ||
    doc.ownerType !== options.ownerType ||
    doc.ownerId !== options.ownerId ||
    doc.type !== options.type
  ) {
    throw new ApiError(400, `Invalid ${options.label} attachment`)
  }
}

export async function assertOfferLetterBelongsToOffer(
  client: DbClient,
  offerId: string,
  documentId: string
): Promise<void> {
  await assertDocumentBelongsToOwner(client, documentId, {
    ownerType: 'PLACEMENT_OFFER',
    ownerId: offerId,
    type: 'OFFER_LETTER',
    label: 'offer letter',
  })
}

export async function assertHiringCompanyAccessible(
  client: DbClient,
  scopeIds: string[] | null,
  hiringCompanyId: string
): Promise<{ id: string; companyId: string; name: string; archivedAt: Date | null }> {
  const hiringCompany = await client.hiringCompany.findUnique({
    where: { id: hiringCompanyId },
    select: { id: true, companyId: true, name: true, archivedAt: true },
  })
  assertRecordInInstituteScope(hiringCompany, scopeIds, 'Hiring company')
  if (hiringCompany.archivedAt) {
    throw new ApiError(409, 'Archived hiring companies cannot be used for new referrals')
  }
  return hiringCompany
}

export async function syncReferralFollowUpDate(
  client: DbClient,
  referralId: string
): Promise<void> {
  const next = await client.placementFollowUp.findFirst({
    where: { referralId, completedAt: null },
    orderBy: { dueAt: 'asc' },
    select: { dueAt: true },
  })
  await client.placementReferral.update({
    where: { id: referralId },
    data: { nextFollowUpAt: next?.dueAt ?? null },
  })
}

export function isTrainingCompletedForPlacement(student: {
  trainingCompletedAt: Date | null
  status: string
}): boolean {
  return student.trainingCompletedAt !== null || student.status === 'TRAINED'
}

export function parseExperienceYears(input: unknown): Prisma.Decimal | null {
  if (input === null || input === undefined) return null
  if (typeof input === 'string' && input.trim() === '') return null
  if (typeof input !== 'string' && typeof input !== 'number') {
    throw new ApiError(400, 'Total experience must be a non-negative number')
  }
  const text = typeof input === 'number' ? input.toString() : input.trim()
  if (!/^(?:0|[1-9]\d{0,1})(?:\.\d)?$/.test(text)) {
    throw new ApiError(400, 'Total experience must be between 0 and 99.9 years with one decimal place')
  }
  const amount = new Prisma.Decimal(text)
  if (amount.greaterThan(99.9) || amount.isNegative()) {
    throw new ApiError(400, 'Total experience must be between 0 and 99.9 years')
  }
  return amount.toDecimalPlaces(1)
}

export async function assertRecruiterInHiringCompany(
  client: DbClient,
  recruiterId: string,
  hiringCompanyId: string,
  companyId: string
): Promise<{ id: string; companyId: string; hiringCompanyId: string; archivedAt: Date | null }> {
  const recruiter = await client.recruiter.findUnique({
    where: { id: recruiterId },
    select: { id: true, companyId: true, hiringCompanyId: true, archivedAt: true },
  })
  if (
    !recruiter ||
    recruiter.companyId !== companyId ||
    recruiter.hiringCompanyId !== hiringCompanyId ||
    recruiter.archivedAt
  ) {
    throw new ApiError(400, 'Recruiter must be an active recruiter for the selected hiring company')
  }
  return recruiter
}

export function buildEarlyInterviewApprovalData(
  approved: boolean,
  reason: string | null | undefined,
  userId: string
): {
  earlyInterviewApproved: boolean
  earlyInterviewApprovedById: string | null
  earlyInterviewReason: string | null
} {
  if (!approved) {
    return {
      earlyInterviewApproved: false,
      earlyInterviewApprovedById: null,
      earlyInterviewReason: null,
    }
  }
  return {
    earlyInterviewApproved: true,
    earlyInterviewApprovedById: userId,
    earlyInterviewReason: reason?.trim() || null,
  }
}

export async function confirmReferralJoining(
  client: DbClient,
  auth: Pick<AuthContext, 'userId' | 'name'>,
  referral: {
    id: string
    companyId: string
    status: string
    studentId: string | null
    externalCandidateId: string | null
    actualJoiningDate: Date | null
    confirmedBy: string | null
  },
  actualJoiningDateInput: unknown,
  now = new Date()
): Promise<{ actualJoiningDate: Date; confirmedBy: string }> {
  const actualJoiningDate = parseRequiredDate(actualJoiningDateInput, 'Actual joining date')
  assertNotFutureDate(actualJoiningDate, 'Actual joining date', now)
  const confirmedBy = referral.confirmedBy?.trim() || auth.name?.trim() || auth.userId
  if (referral.status !== 'JOINED') {
    const evidence = {
      joining: { status: 'JOINED', actualJoiningDate, confirmedBy },
      asOf: now,
    }
    if (!canTransitionPlacement(referral.status, 'JOINED', evidence)) {
      throw new ApiError(409, `Referral cannot be marked JOINED from status ${referral.status}`)
    }
    const acceptedOffer = await client.placementOffer.findFirst({
      where: { referralId: referral.id, status: 'OFFER_ACCEPTED' },
      select: { id: true },
    })
    if (!acceptedOffer) {
      throw new ApiError(409, 'An accepted offer is required before confirming joining')
    }
  }
  await client.placementOffer.updateMany({
    where: { referralId: referral.id, status: 'OFFER_ACCEPTED' },
    data: { actualJoiningDate, confirmedBy },
  })
  // Only a confirmed actual joining marks the candidate as placed; training data is untouched.
  if (referral.studentId) {
    await client.student.update({
      where: { id: referral.studentId },
      data: { status: 'PLACED' },
    })
  }
  if (referral.externalCandidateId) {
    await client.externalCandidate.update({
      where: { id: referral.externalCandidateId },
      data: { status: 'PLACED' },
    })
  }
  return { actualJoiningDate, confirmedBy }
}

export async function findPlacementStaffRecipientIds(
  client: DbClient,
  companyId: string
): Promise<string[]> {
  const users = await client.user.findMany({
    where: {
      isActive: true,
      OR: [
        { role: 'SUPER_ADMIN' },
        {
          role: { in: ['HR', 'COMPANY_ADMIN'] },
          companyScopes: { some: { companyId } },
        },
      ],
    },
    select: { id: true },
  })
  return Array.from(new Set(users.map((user) => user.id)))
}

export async function createPlacementStaffNotifications(
  client: DbClient,
  userIds: ReadonlyArray<string>,
  payload: { title: string; message: string; link: string }
): Promise<number> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)))
  if (uniqueIds.length === 0) return 0
  await client.notification.createMany({
    data: uniqueIds.map((userId) => ({
      userId,
      title: payload.title,
      message: payload.message,
      link: payload.link,
    })),
  })
  return uniqueIds.length
}

export async function notifyPlacementStaff(
  client: DbClient,
  companyId: string,
  payload: { title: string; message: string; link: string }
): Promise<number> {
  const recipients = await findPlacementStaffRecipientIds(client, companyId)
  return createPlacementStaffNotifications(client, recipients, payload)
}
