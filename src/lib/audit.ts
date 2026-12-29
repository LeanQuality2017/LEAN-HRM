import { db } from '@/lib/db'
import type { Prisma } from '@prisma/client'
import type { AuditOutcome } from '@/lib/constants'
import { redactSalaryAuditMeta } from '@/lib/shared/salary-visibility'
import { redactAuditMetaForWrite } from '@/lib/shared/audit-redaction'
import { extractAuditCompanyId, inferAuditOutcome } from '@/lib/shared/audit-outcome'
import { redactErrorForLog } from '@/lib/log-safe'

type DbOrTx = Prisma.TransactionClient | typeof db

export interface LogAuditOptions {
  companyId?: string | null
  outcome?: AuditOutcome | null
}

export async function logAudit(
  client: DbOrTx,
  userId: string,
  action: string,
  entity: string,
  entityId?: string | null,
  meta?: unknown,
  options?: LogAuditOptions
) {
  let metaPayload: Record<string, unknown> = {}

  if (meta != null) {
    if (typeof meta === 'string') {
      try {
        const parsed = JSON.parse(meta)
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          metaPayload = parsed
        } else {
          metaPayload = { data: parsed }
        }
      } catch {
        metaPayload = { message: meta }
      }
    } else if (typeof meta === 'object' && !Array.isArray(meta)) {
      metaPayload = { ...(meta as Record<string, unknown>) }
    } else {
      metaPayload = { data: meta }
    }
  }

  // Preserve actor userId snapshot inside meta so the audit record remains readable even if user is deleted
  if (userId && !metaPayload.actorId) {
    metaPayload.actorId = userId
  }

  let resolvedCompanyId = extractAuditCompanyId(metaPayload, options?.companyId)
  if (
    resolvedCompanyId &&
    typeof client.company?.findUnique === 'function'
  ) {
    const existingCompany = await Promise.resolve(
      client.company.findUnique({ where: { id: resolvedCompanyId }, select: { id: true } })
    ).catch(() => null)
    if (!existingCompany) {
      resolvedCompanyId = null
    }
  }
  const resolvedOutcome = inferAuditOutcome(action, metaPayload, options?.outcome)

  // Redact sensitive values before persistence; read-time salary visibility stays unchanged.
  const sanitizedMeta = redactAuditMetaForWrite(metaPayload, { action, entity })

  let metaStr: string | null = null
  try {
    metaStr = JSON.stringify(sanitizedMeta)
  } catch {
    metaStr = JSON.stringify(
      redactAuditMetaForWrite({ message: String(meta) }, { action, entity })
    )
  }

  return client.auditLog.create({
    data: {
      userId: userId || null,
      companyId: resolvedCompanyId,
      action,
      entity,
      entityId: entityId ?? null,
      outcome: resolvedOutcome,
      meta: metaStr,
    },
  })
}

/**
 * Best-effort audit writer for failure/diagnostic events that must never mask
 * the primary error, leak sensitive info, or corrupt a business transaction.
 */
export async function logAuditSafe(
  client: DbOrTx,
  userId: string,
  action: string,
  entity: string,
  entityId?: string | null,
  meta?: unknown,
  options?: LogAuditOptions
) {
  try {
    return await logAudit(client, userId, action, entity, entityId, meta, options)
  } catch (err) {
    console.warn('[audit] best-effort write failed:', redactErrorForLog(err))
    return null
  }
}

export function redactAuditMeta(meta: unknown): unknown {
  return redactSalaryAuditMeta(meta)
}

/**
 * Read-time audit redaction. HR may see FEE_* amounts for FeePayment rows only.
 * Salary visibility rules stay in salary-visibility.ts and are not weakened.
 */
export function redactAuditMetaForReader(
  meta: unknown,
  options: { action: string; entity: string | null; canSeeSalary: boolean }
): unknown {
  if (options.canSeeSalary) return meta
  if (options.action.startsWith('FEE_') && options.entity === 'FeePayment') return meta
  return redactSalaryAuditMeta(meta)
}
