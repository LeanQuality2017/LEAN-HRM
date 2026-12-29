import { AUDIT_ACTIONS, FEE_KIND, ROLE_LABELS, fmtMoney } from '@/lib/constants'
import { DOCUMENT_TYPE_LABELS, type DocumentType } from '@/lib/documents/constants'

export interface StudentHistoryAuditInput {
  id: string
  action: string
  entity: string
  entityId: string | null
  meta: string | null
  createdAt: Date | string
  user: {
    name: string
    role: string
  } | null
}

export interface StudentHistoryEnrollmentInput {
  id: string
  status: string
  enrolledAt: Date | string
  batch: {
    name: string
    course: {
      code: string
      name: string
    }
  }
}

export interface StudentHistoryPaymentInput {
  id: string
  invoiceNo: string
  kind: string
  status: string
  amount: string
  method: string
  paidAt: Date | string
  receivedBy?: { name: string } | null
}

export interface StudentHistoryItem {
  id: string
  occurredAt: string
  title: string
  module: string
  summary: string | null
  actorName: string | null
  actorRoleLabel: string | null
  source: 'AUDIT' | 'RECORD'
}

export interface StudentHistoryResponseData {
  studentId: string
  timeZone: string
  items: StudentHistoryItem[]
  page: number
  pageSize: number
  total: number
  hasMore: boolean
}

function parseSafeMeta(raw: string | null): Record<string, unknown> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return {}
  } catch {
    return {}
  }
}

function asCleanText(val: unknown, maxLen = 120): string | null {
  if (typeof val !== 'string') return null
  const trimmed = val.trim()
  if (!trimmed) return null
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed
}

function formatDocumentType(rawType: unknown): string {
  const key = typeof rawType === 'string' ? rawType : ''
  return DOCUMENT_TYPE_LABELS[key as DocumentType] ?? (key ? key.replaceAll('_', ' ') : 'Document')
}

function formatRoleLabel(role: string | null | undefined): string | null {
  if (!role) return null
  return ROLE_LABELS[role] ?? role.replaceAll('_', ' ')
}

function toIsoString(value: Date | string): string {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? new Date(0).toISOString() : value.toISOString()
  }
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? new Date(0).toISOString() : parsed.toISOString()
}

function verifyCompanyMatch(meta: Record<string, unknown>, companyId: string): boolean {
  const metaCompany = asCleanText(meta.companyId, 64)
  return !metaCompany || metaCompany === companyId
}

/**
 * Pure builder for the student-specific chronological history timeline.
 * - Verifies student and company ownership on every audit event.
 * - Strips all internal database IDs, raw JSON, tokens, and private storage keys.
 * - Avoids duplicate events when both StudentDraft submission and Student creation log the same operation.
 * - Includes explicit historical business records (enrollments, unlogged legacy fee rows) without fabricating actors.
 */
export function buildStudentHistoryResponse(params: {
  studentId: string
  companyId: string
  timeZone?: string
  convertedDraftId?: string | null
  ownedEducationIds: ReadonlySet<string>
  ownedSkillIds: ReadonlySet<string>
  ownedCertificationIds: ReadonlySet<string>
  ownedDocumentIds: ReadonlySet<string>
  ownedPaymentIds: ReadonlySet<string>
  includeFees: boolean
  auditLogs: ReadonlyArray<StudentHistoryAuditInput>
  enrollments: ReadonlyArray<StudentHistoryEnrollmentInput>
  payments: ReadonlyArray<StudentHistoryPaymentInput>
  page: number
  pageSize: number
}): StudentHistoryResponseData {
  const {
    studentId,
    companyId,
    timeZone = 'Asia/Kolkata',
    convertedDraftId = null,
    ownedEducationIds,
    ownedSkillIds,
    ownedCertificationIds,
    ownedDocumentIds,
    ownedPaymentIds,
    includeFees,
    auditLogs,
    enrollments,
    payments,
    page,
    pageSize,
  } = params

  const items: StudentHistoryItem[] = []
  let hasStudentCreateAudit = false
  let hasDraftSubmitAudit = false
  const loggedFeeCreatePaymentIds = new Set<string>()

  for (const log of auditLogs) {
    const meta = parseSafeMeta(log.meta)
    if (!verifyCompanyMatch(meta, companyId)) continue

    if (log.entity === 'Student' && log.entityId === studentId && log.action === AUDIT_ACTIONS.STUDENT_CREATE) {
      hasStudentCreateAudit = true
    }
    if (
      log.entity === 'StudentDraft' &&
      log.action === AUDIT_ACTIONS.STUDENT_DRAFT_SUBMIT &&
      ((convertedDraftId && log.entityId === convertedDraftId) || meta.studentId === studentId)
    ) {
      hasDraftSubmitAudit = true
    }
  }

  for (const log of auditLogs) {
    const meta = parseSafeMeta(log.meta)
    if (!verifyCompanyMatch(meta, companyId)) continue

    const actorName = log.user?.name?.trim() || null
    const actorRoleLabel = formatRoleLabel(log.user?.role)
    const occurredAt = toIsoString(log.createdAt)

    // 1. Direct Student entity events
    if (log.entity === 'Student' && log.entityId === studentId) {
      if (log.action === AUDIT_ACTIONS.STUDENT_CREATE) {
        const code = asCleanText(meta.code, 64)
        const summaryParts = [
          code ? `Student ID ${code}` : null,
          hasDraftSubmitAudit ? 'Submitted from registration draft' : null,
        ].filter(Boolean)
        items.push({
          id: `audit:${log.id}`,
          occurredAt,
          title: 'Student registered',
          module: 'Profile',
          summary: summaryParts.length > 0 ? summaryParts.join(' · ') : null,
          actorName,
          actorRoleLabel,
          source: 'AUDIT',
        })
        continue
      }

      if (log.action === AUDIT_ACTIONS.STUDENT_UPDATE) {
        if (meta.action === 'DOCUMENT_SOFT_DELETE' || meta.action === 'DOCUMENT_REMOVE') {
          const typeLabel = formatDocumentType(meta.documentType)
          const fileName = asCleanText(meta.fileName, 100)
          items.push({
            id: `audit:${log.id}`,
            occurredAt,
            title: 'Document removed',
            module: 'Documents',
            summary: [typeLabel, fileName].filter(Boolean).join(' · ') || null,
            actorName,
            actorRoleLabel,
            source: 'AUDIT',
          })
        } else {
          const status = asCleanText(meta.status, 40)
          items.push({
            id: `audit:${log.id}`,
            occurredAt,
            title: 'Student profile updated',
            module: 'Profile',
            summary: status ? `Status: ${status.replaceAll('_', ' ')}` : null,
            actorName,
            actorRoleLabel,
            source: 'AUDIT',
          })
        }
        continue
      }

      if (log.action === AUDIT_ACTIONS.STUDENT_ID_CORRECT) {
        const prev = asCleanText(meta.previousCode, 64)
        const next = asCleanText(meta.newCode, 64)
        const reason = asCleanText(meta.reason, 120)
        const transition = prev && next ? `${prev} -> ${next}` : null
        items.push({
          id: `audit:${log.id}`,
          occurredAt,
          title: 'Student ID corrected',
          module: 'Profile',
          summary: [transition, reason].filter(Boolean).join(' · ') || null,
          actorName,
          actorRoleLabel,
          source: 'AUDIT',
        })
        continue
      }

      if (log.action === AUDIT_ACTIONS.STUDENT_ARCHIVE) {
        items.push({
          id: `audit:${log.id}`,
          occurredAt,
          title: 'Student archived',
          module: 'Profile',
          summary: 'Record moved to archived list',
          actorName,
          actorRoleLabel,
          source: 'AUDIT',
        })
        continue
      }

      if (log.action === AUDIT_ACTIONS.STUDENT_RESTORE) {
        items.push({
          id: `audit:${log.id}`,
          occurredAt,
          title: 'Student restored',
          module: 'Profile',
          summary: 'Record returned to active status',
          actorName,
          actorRoleLabel,
          source: 'AUDIT',
        })
        continue
      }
    }

    // 2. Draft submission (skip duplicate when STUDENT_CREATE already logged for the same conversion)
    if (
      log.entity === 'StudentDraft' &&
      log.action === AUDIT_ACTIONS.STUDENT_DRAFT_SUBMIT &&
      ((convertedDraftId && log.entityId === convertedDraftId) || meta.studentId === studentId)
    ) {
      if (!hasStudentCreateAudit) {
        const code = asCleanText(meta.code, 64)
        items.push({
          id: `audit:${log.id}`,
          occurredAt,
          title: 'Registration draft submitted',
          module: 'Registration',
          summary: code ? `Student ID ${code}` : null,
          actorName,
          actorRoleLabel,
          source: 'AUDIT',
        })
      }
      continue
    }

    // 3. Education records
    if (
      log.entity === 'StudentEducation' &&
      (meta.studentId === studentId || (log.entityId && ownedEducationIds.has(log.entityId)))
    ) {
      const level = asCleanText(meta.level, 40)
      const degree = asCleanText(meta.degreeName, 80)
      const title =
        log.action === AUDIT_ACTIONS.STUDENT_EDUCATION_CREATE
          ? 'Education added'
          : log.action === AUDIT_ACTIONS.STUDENT_EDUCATION_DELETE
            ? 'Education removed'
            : 'Education updated'
      items.push({
        id: `audit:${log.id}`,
        occurredAt,
        title,
        module: 'Education',
        summary: [level, degree].filter(Boolean).join(' · ') || null,
        actorName,
        actorRoleLabel,
        source: 'AUDIT',
      })
      continue
    }

    // 4. Skills
    if (
      log.entity === 'StudentSkill' &&
      (meta.studentId === studentId || (log.entityId && ownedSkillIds.has(log.entityId)))
    ) {
      const name = asCleanText(meta.name, 80)
      const title =
        log.action === AUDIT_ACTIONS.STUDENT_SKILL_CREATE
          ? 'Skill added'
          : log.action === AUDIT_ACTIONS.STUDENT_SKILL_DELETE
            ? 'Skill removed'
            : 'Skill updated'
      items.push({
        id: `audit:${log.id}`,
        occurredAt,
        title,
        module: 'Career & Skills',
        summary: name,
        actorName,
        actorRoleLabel,
        source: 'AUDIT',
      })
      continue
    }

    // 5. Certifications
    if (
      log.entity === 'StudentCertification' &&
      (meta.studentId === studentId || (log.entityId && ownedCertificationIds.has(log.entityId)))
    ) {
      const name = asCleanText(meta.name, 80)
      const title =
        log.action === AUDIT_ACTIONS.STUDENT_CERTIFICATION_CREATE
          ? 'Certification added'
          : log.action === AUDIT_ACTIONS.STUDENT_CERTIFICATION_DELETE
            ? 'Certification removed'
            : 'Certification updated'
      items.push({
        id: `audit:${log.id}`,
        occurredAt,
        title,
        module: 'Career & Skills',
        summary: name,
        actorName,
        actorRoleLabel,
        source: 'AUDIT',
      })
      continue
    }

    // 6. Document uploads (exclude DOCUMENT_DOWNLOAD read events)
    if (log.entity === 'Document' && log.action === AUDIT_ACTIONS.DOCUMENT_UPLOAD) {
      const isStudentOwner = meta.ownerType === 'STUDENT' && meta.ownerId === studentId
      const isConvertedDraftDoc =
        Boolean(convertedDraftId) &&
        meta.ownerType === 'STUDENT_DRAFT' &&
        meta.ownerId === convertedDraftId
      const isOwnedCurrentDoc = Boolean(log.entityId && ownedDocumentIds.has(log.entityId))
      if (!isStudentOwner && !isConvertedDraftDoc && !isOwnedCurrentDoc) continue

      const typeLabel = formatDocumentType(meta.type)
      const fileName = asCleanText(meta.fileName, 100)
      items.push({
        id: `audit:${log.id}`,
        occurredAt,
        title: `${typeLabel} uploaded`,
        module: 'Documents',
        summary: fileName,
        actorName,
        actorRoleLabel,
        source: 'AUDIT',
      })
      continue
    }

    // 7. Fee payment & receipt lifecycle events (only when caller is authorized for fees)
    if (
      includeFees &&
      log.entity === 'FeePayment' &&
      (meta.studentId === studentId || (log.entityId && ownedPaymentIds.has(log.entityId)))
    ) {
      if (log.action === AUDIT_ACTIONS.FEE_CREATE && log.entityId) {
        loggedFeeCreatePaymentIds.add(log.entityId)
      }
      const invoiceNo = asCleanText(meta.invoiceNo, 64)
      const amount = typeof meta.amount === 'string' || typeof meta.amount === 'number'
        ? fmtMoney(meta.amount)
        : null
      const method = asCleanText(meta.method, 32)?.replaceAll('_', ' ') ?? null
      const reason = asCleanText(meta.reason, 100)

      let title = 'Fee record updated'
      if (log.action === AUDIT_ACTIONS.FEE_CREATE) title = 'Fee payment recorded'
      else if (log.action === AUDIT_ACTIONS.FEE_REFUND) title = 'Fee refund recorded'
      else if (log.action === AUDIT_ACTIONS.FEE_CHEQUE_CLEAR) title = 'Cheque cleared'
      else if (log.action === AUDIT_ACTIONS.FEE_CHEQUE_BOUNCE) title = 'Cheque bounced'
      else if (log.action === AUDIT_ACTIONS.FEE_VOID) title = 'Fee record voided'

      items.push({
        id: `audit:${log.id}`,
        occurredAt,
        title,
        module: 'Fees',
        summary: [invoiceNo, amount !== '—' ? amount : null, method, reason]
          .filter(Boolean)
          .join(' · ') || null,
        actorName,
        actorRoleLabel,
        source: 'AUDIT',
      })
    }
  }

  // 8. Explicitly identified historical business records not captured in AuditLog
  for (const en of enrollments) {
    items.push({
      id: `record:enrollment:${en.id}`,
      occurredAt: toIsoString(en.enrolledAt),
      title: 'Training batch enrollment',
      module: 'Training',
      summary: `${en.batch.course.name} (${en.batch.course.code}) · ${en.batch.name}`,
      actorName: null,
      actorRoleLabel: null,
      source: 'RECORD',
    })
  }

  if (includeFees) {
    for (const p of payments) {
      if (loggedFeeCreatePaymentIds.has(p.id)) continue
      const title =
        p.kind === FEE_KIND.REFUND ? 'Fee refund recorded' : 'Fee payment recorded'
      items.push({
        id: `record:fee:${p.id}`,
        occurredAt: toIsoString(p.paidAt),
        title,
        module: 'Fees',
        summary: `${p.invoiceNo} · ${fmtMoney(p.amount)} · ${p.method.replaceAll('_', ' ')} (${p.status})`,
        actorName: p.receivedBy?.name?.trim() || null,
        actorRoleLabel: null,
        source: 'RECORD',
      })
    }
  }

  items.sort((a, b) => {
    const timeDiff = new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()
    if (timeDiff !== 0) return timeDiff
    return a.id.localeCompare(b.id)
  })

  const total = items.length
  const safePageSize = Math.max(1, Math.min(50, pageSize))
  const safePage = Math.max(1, page)
  const start = (safePage - 1) * safePageSize
  const paged = items.slice(start, start + safePageSize)

  return {
    studentId,
    timeZone,
    items: paged,
    page: safePage,
    pageSize: safePageSize,
    total,
    hasMore: start + paged.length < total,
  }
}
