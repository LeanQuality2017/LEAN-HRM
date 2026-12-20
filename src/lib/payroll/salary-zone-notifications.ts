import { db } from '@/lib/db'
import { DEFAULT_TIMEZONE, startOfZonedDay } from '@/lib/shared/timezone'

export const SALARY_EFFECTIVE_NOTIFICATION_TITLE = 'Salary revision effective'
export const SALARY_EFFECTIVE_NOTIFICATION_MESSAGE =
  'Your revised salary structure is now effective. View the details in SalaryZone.'
export const SALARY_EFFECTIVE_NOTIFICATION_LINK = '/salary-zone'

export function isSalaryRevisionEffectiveForNotification(
  effectiveFrom: Date, timeZone = DEFAULT_TIMEZONE, instant = new Date()
) {
  return effectiveFrom <= startOfZonedDay(instant, timeZone)
}

// One approved structure belongs to exactly one employee. Claim and inbox insert
// share a statement so a failed insert also rolls back its delivery receipt.
export async function deliverSalaryRevisions(activationDay: string, now = new Date(), companyId: string | null = null) {
  const batchSize = 100
  let cursor = ''
  let delivered = 0
  for (let batch = 1; batch <= 10; batch++) {
    const [result] = await db.$queryRaw<{ last: string | null; scanned: number; sent: number }[]>`
      WITH candidates AS MATERIALIZED (
        SELECT s.id, e."userId"
        FROM "SalaryStructure" s
        JOIN "SalaryStructureProposal" p ON p.id = s."sourceProposalId"
          AND p."approvedStructureId" = s.id AND p."companyId" = s."companyId"
          AND p."employeeId" = s."employeeId" AND p."effectiveFrom" = s."effectiveFrom"
        JOIN "Company" c ON c.id = s."companyId" AND c."isActive"
        JOIN "Employee" e ON e.id = s."employeeId" AND e.status = 'ACTIVE'
        JOIN "User" u ON u.id = e."userId" AND u."isActive"
        CROSS JOIN LATERAL (SELECT
          (${now}::timestamptz AT TIME ZONE coalesce(nullif(trim(c.timezone), ''), ${DEFAULT_TIMEZONE}))::date AS today
        ) clock
        WHERE (${companyId}::text IS NULL OR c.id = ${companyId}) AND s.id > ${cursor} AND p.status = 'APPROVED' AND NOT p."isInitialSetup"
          AND p."isDraftComplete" AND s."approvedAt" <= ${now}::timestamp
          AND u.role IN ('EMPLOYEE','HR','COMPANY_ADMIN','SUPER_ADMIN')
          AND e."joinedAt"::date <= clock.today AND (e."exitDate" IS NULL OR e."exitDate"::date >= clock.today)
          AND s."effectiveFrom" BETWEEN ${activationDay}::date AND clock.today
          AND EXISTS (SELECT 1 FROM "EmployeeCompanyAssignment" a
            WHERE a."employeeId" = e.id AND a."companyId" = c.id)
          AND NOT EXISTS (SELECT 1 FROM "SalaryNotificationDelivery" d WHERE d."structureId" = s.id)
          AND s.id = (
            SELECT v.id FROM "SalaryStructure" v WHERE v."employeeId" = e.id
              AND (v."companyId" = c.id OR (v."companyId" IS NULL AND NOT EXISTS (
                SELECT 1 FROM "EmployeeCompanyAssignment" other
                WHERE other."employeeId" = e.id AND other."companyId" <> c.id)))
              AND v."effectiveFrom" <= clock.today
              AND (v."effectiveTo" IS NULL OR v."effectiveTo" >= clock.today)
            ORDER BY v."effectiveFrom" DESC, v."versionNumber" DESC, v.id DESC LIMIT 1
          )
        ORDER BY s.id LIMIT ${batchSize}
      ), claimed AS (
        INSERT INTO "SalaryNotificationDelivery" ("structureId")
        SELECT id FROM candidates ORDER BY id
        ON CONFLICT ("structureId") DO NOTHING RETURNING "structureId"
      ), sent AS (
        INSERT INTO "Notification" (id, "userId", title, message, link)
        SELECT gen_random_uuid()::text, c."userId", ${SALARY_EFFECTIVE_NOTIFICATION_TITLE},
          ${SALARY_EFFECTIVE_NOTIFICATION_MESSAGE}, ${SALARY_EFFECTIVE_NOTIFICATION_LINK}
        FROM candidates c JOIN claimed d ON c.id = d."structureId" RETURNING id
      )
      SELECT max(id) AS last, count(*)::int AS scanned,
        (SELECT count(*)::int FROM sent) AS sent FROM candidates
    `
    delivered += result.sent
    if (!result.last || result.scanned < batchSize) return { delivered, batches: batch, morePossible: false }
    cursor = result.last
  }
  return { delivered, batches: 10, morePossible: true }
}
