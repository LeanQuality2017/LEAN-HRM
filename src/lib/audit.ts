import { db } from '@/lib/db'
import type { Prisma } from '@prisma/client'

type DbOrTx = Prisma.TransactionClient | typeof db

export async function logAudit(
  client: DbOrTx,
  userId: string,
  action: string,
  entity: string,
  entityId?: string | null,
  meta?: unknown
) {
  let metaPayload: Record<string, unknown> = {}

  if (meta != null) {
    if (typeof meta === 'string') {
      try {
        const parsed = JSON.parse(meta)
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          metaPayload = parsed
        } else {
          metaPayload = { data: meta }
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

  let metaStr: string | null = null
  try {
    metaStr = JSON.stringify(metaPayload)
  } catch {
    metaStr = String(meta)
  }

  return client.auditLog.create({
    data: {
      userId: userId || null,
      action,
      entity,
      entityId: entityId ?? null,
      meta: metaStr,
    },
  })
}

export function redactAuditMeta(meta: unknown): unknown {
  if (!meta) return meta
  if (typeof meta === 'string') {
    try {
      const parsed = JSON.parse(meta)
      return JSON.stringify(redactAuditMeta(parsed))
    } catch {
      return meta
    }
  }
  if (Array.isArray(meta)) {
    return meta.map(redactAuditMeta)
  }
  if (typeof meta === 'object') {
    const sanitized: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(meta as Record<string, unknown>)) {
      const lower = key.toLowerCase()
      if (
        lower.includes('salary') ||
        lower.includes('amount') ||
        lower.includes('basic') ||
        lower.includes('allowance') ||
        lower.includes('deduction') ||
        lower.includes('netpay') ||
        lower.includes('totalnet') ||
        lower.includes('totalgross')
      ) {
        sanitized[key] = '[REDACTED]'
      } else if (typeof val === 'object' && val !== null) {
        sanitized[key] = redactAuditMeta(val)
      } else {
        sanitized[key] = val
      }
    }
    return sanitized
  }
  return meta
}

