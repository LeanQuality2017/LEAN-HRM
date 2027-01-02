import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { inflateRawSync } from 'node:zlib'
import { PrismaClient, Prisma } from '@prisma/client'
import { NextRequest } from 'next/server'

const TEST_DB_URL = process.env.TEST_DATABASE_URL

const mockAuthState = {
  userId: '',
  role: 'SUPER_ADMIN',
  employeeId: null as string | null,
  administeredCompanyIds: null as string[] | null,
}

vi.mock('@/lib/db', async () => {
  const { PrismaClient: PC } = await import('@prisma/client')
  const client = new PC({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } })
  return { db: client }
})

vi.mock('@/lib/api-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-auth')>('@/lib/api-auth')
  return {
    ...actual,
    requireAuth: async (allowedRoles?: readonly string[]) => {
      if (allowedRoles && !allowedRoles.includes(mockAuthState.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient role')
      }
      return {
        userId: mockAuthState.userId,
        email: 'synthetic@example.invalid',
        name: 'Synthetic Actor',
        role: mockAuthState.role,
        employeeId: mockAuthState.employeeId,
        companyIds: mockAuthState.administeredCompanyIds,
      }
    },
    getAdministeredCompanyIds: async () => mockAuthState.administeredCompanyIds,
  }
})

import { POST as exportRoute } from '@/app/api/salary-structures/export/route'
import {
  GET as listTemplatesRoute,
  POST as createTemplateRoute,
} from '@/app/api/salary-structures/templates/route'
import {
  PATCH as patchTemplateRoute,
} from '@/app/api/salary-structures/templates/[id]/route'
import { POST as archiveTemplateRoute } from '@/app/api/salary-structures/templates/[id]/archive/route'
import { POST as restoreTemplateRoute } from '@/app/api/salary-structures/templates/[id]/restore/route'
import {
  GET as listCopySourcesRoute,
  POST as copyStructureRoute,
} from '@/app/api/salary-structures/copy-structure/route'
import { loadSalaryTemplatesForCompanies } from '@/lib/payroll/salary-directory'

function makeReq(url: string, method: string, body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
}

/** Minimal ZIP reader to parse and verify genuine XLSX OOXML worksheet contents & cell types. */
function parseZipEntries(buf: Buffer): Map<string, string> {
  const entries = new Map<string, string>()
  let offset = 0
  while (offset + 30 <= buf.length) {
    const sig = buf.readUInt32LE(offset)
    if (sig !== 0x04034b50) break
    const method = buf.readUInt16LE(offset + 8)
    const compSize = buf.readUInt32LE(offset + 18)
    const nameLen = buf.readUInt16LE(offset + 26)
    const extraLen = buf.readUInt16LE(offset + 28)
    const nameStart = offset + 30
    const name = buf.subarray(nameStart, nameStart + nameLen).toString('utf8')
    const dataStart = nameStart + nameLen + extraLen
    const compData = buf.subarray(dataStart, dataStart + compSize)
    const raw = method === 8 ? inflateRawSync(compData) : compData
    entries.set(name, raw.toString('utf8'))
    offset = dataStart + compSize
  }
  return entries
}

describe.skipIf(!TEST_DB_URL)(
  'Phase 08B.4D.4B salary export, template archival & active-only structure copy (unihr_test)',
  () => {
    const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } })
    const suffix = `p4d4b_${Date.now()}`

    let compAId = ''
    let compBId = ''
    let compCLimitId = ''
    let compCLimitEmpId = ''
    let compACode = ''
    let saUserId = ''
    let caAUserId = ''
    let hrUserId = ''
    let empUserId = ''
    let empActiveAndFutureId = ''
    let empUnicodeFormulaId = ''
    let empFutureOnlyId = ''
    let empCompanyBId = ''
    let activeStructId = ''
    let futureStructId = ''
    let draftProposalId = ''
    let rejectedProposalId = ''
    let templateId = ''

    const pastStart = new Date('2025-01-01T00:00:00.000Z')
    const pastEnd = new Date('2025-12-31T00:00:00.000Z')
    const activeStart = new Date('2026-01-01T00:00:00.000Z')
    // Keep the scheduled version safely in the future across timezone and year boundaries.
    const now = new Date()
    const futureStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 12, 1))
    const activeEndBeforeFuture = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 12, 0))

    beforeAll(async () => {
      compACode = `EA_${suffix}`.slice(0, 16)
      const [cA, cB] = await Promise.all([
        prisma.company.create({
          data: { code: compACode, name: 'Export Alpha Labs', type: 'NORMAL', timezone: 'Asia/Kolkata' },
        }),
        prisma.company.create({
          data: { code: `EB_${suffix}`.slice(0, 16), name: 'Export Beta Labs', type: 'NORMAL', timezone: 'Asia/Kolkata' },
        }),
      ])
      compAId = cA.id
      compBId = cB.id

      const [sa, caA, hr, eu1, eu2, eu3, euB] = await Promise.all([
        prisma.user.create({ data: { email: `sa_${suffix}@example.invalid`, name: 'SA Helium', passwordHash: 'x', role: 'SUPER_ADMIN' } }),
        prisma.user.create({ data: { email: `ca_${suffix}@example.invalid`, name: 'CA Neon', passwordHash: 'x', role: 'COMPANY_ADMIN' } }),
        prisma.user.create({ data: { email: `hr_${suffix}@example.invalid`, name: 'HR Argon', passwordHash: 'x', role: 'HR' } }),
        prisma.user.create({ data: { email: `e1_${suffix}@example.invalid`, name: 'Element Krypton', passwordHash: 'x', role: 'EMPLOYEE' } }),
        prisma.user.create({ data: { email: `e2_${suffix}@example.invalid`, name: 'கார்பன் தமிழ்', passwordHash: 'x', role: 'EMPLOYEE' } }),
        prisma.user.create({ data: { email: `e3_${suffix}@example.invalid`, name: 'Element Xenon', passwordHash: 'x', role: 'EMPLOYEE' } }),
        prisma.user.create({ data: { email: `eb_${suffix}@example.invalid`, name: 'Element Radon', passwordHash: 'x', role: 'EMPLOYEE' } }),
      ])
      saUserId = sa.id
      caAUserId = caA.id
      hrUserId = hr.id
      empUserId = eu1.id

      await prisma.userCompanyScope.create({ data: { userId: caAUserId, companyId: compAId } })

      const [e1, e2, e3, eB] = await Promise.all([
        prisma.employee.create({
          data: {
            userId: eu1.id,
            employeeCode: `00${String(Date.now()).slice(-4)}1`,
            designation: 'Chemist I',
            status: 'ACTIVE',
          },
        }),
        prisma.employee.create({
          data: {
            userId: eu2.id,
            employeeCode: `00${String(Date.now()).slice(-4)}2`,
            designation: '=SUM(1,2) Analyst',
            status: 'ACTIVE',
          },
        }),
        prisma.employee.create({
          data: {
            userId: eu3.id,
            employeeCode: `00${String(Date.now()).slice(-4)}3`,
            designation: 'Future Hire',
            status: 'ACTIVE',
          },
        }),
        prisma.employee.create({
          data: {
            userId: euB.id,
            employeeCode: `00${String(Date.now()).slice(-4)}9`,
            designation: 'Beta Chemist',
            status: 'ACTIVE',
          },
        }),
      ])
      empActiveAndFutureId = e1.id
      empUnicodeFormulaId = e2.id
      empFutureOnlyId = e3.id
      empCompanyBId = eB.id

      await prisma.employeeCompanyAssignment.createMany({
        data: [
          { employeeId: e1.id, companyId: compAId, isPrimary: true },
          { employeeId: e2.id, companyId: compAId, isPrimary: true },
          { employeeId: e3.id, companyId: compAId, isPrimary: true },
          { employeeId: eB.id, companyId: compBId, isPrimary: true },
        ],
      })

      // Historical superseded structure for e1 (24,000)
      await prisma.salaryStructure.create({
        data: {
          companyId: compAId,
          employeeId: e1.id,
          effectiveFrom: pastStart,
          effectiveTo: pastEnd,
          versionNumber: 1,
          approvedById: saUserId,
          approvedAt: pastStart,
          components: {
            create: [
              { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('16000.00') },
              { name: 'OLD_ALLOWANCE', code: 'OLD_ALLOWANCE', displayName: 'Legacy Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('8000.00') },
            ],
          },
        },
      })

      // Current ACTIVE approved structure for e1 (30,000)
      const activeStruct = await prisma.salaryStructure.create({
        data: {
          companyId: compAId,
          employeeId: e1.id,
          effectiveFrom: activeStart,
          effectiveTo: activeEndBeforeFuture,
          versionNumber: 2,
          approvedById: saUserId,
          approvedAt: activeStart,
          components: {
            create: [
              { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('20000.00') },
              { name: 'ACTIVE_ALLOWANCE', code: 'ACTIVE_ALLOWANCE', displayName: 'Active Lab Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('10000.00') },
              { name: 'CANTEEN', code: 'CANTEEN', displayName: 'Canteen Deduction', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('500.00') },
            ],
          },
        },
      })
      activeStructId = activeStruct.id

      // Future SCHEDULED approved structure for e1 (35,000) — MUST NOT be copied by copy-structure!
      const futureStruct = await prisma.salaryStructure.create({
        data: {
          companyId: compAId,
          employeeId: e1.id,
          effectiveFrom: futureStart,
          effectiveTo: null,
          versionNumber: 3,
          approvedById: saUserId,
          approvedAt: new Date(),
          components: {
            create: [
              { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('25000.00') },
              { name: 'FUTURE_ONLY_BONUS', code: 'FUTURE_ONLY_BONUS', displayName: 'Future Only Bonus', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('10000.00') },
            ],
          },
        },
      })
      futureStructId = futureStruct.id

      // Active structure for Tamil / formula-injection test employee e2 (40,000.50)
      await prisma.salaryStructure.create({
        data: {
          companyId: compAId,
          employeeId: e2.id,
          effectiveFrom: activeStart,
          effectiveTo: null,
          versionNumber: 1,
          approvedById: saUserId,
          approvedAt: activeStart,
          components: {
            create: [
              { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('25000.50') },
              { name: 'HRA', code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('60.0000'), percentageBasis: 'BASIC', amount: new Prisma.Decimal('15000.00') },
            ],
          },
        },
      })

      // Future-only employee e3 (must NOT be eligible as copy source)
      await prisma.salaryStructure.create({
        data: {
          companyId: compAId,
          employeeId: e3.id,
          effectiveFrom: futureStart,
          effectiveTo: null,
          versionNumber: 1,
          approvedById: saUserId,
          approvedAt: new Date(),
          components: {
            create: [
              { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('18000.00') },
            ],
          },
        },
      })

      // Draft and Rejected proposals (MUST NEVER appear in any export)
      const draftProp = await prisma.salaryStructureProposal.create({
        data: {
          companyId: compAId,
          employeeId: e1.id,
          status: 'DRAFT',
          isDraftComplete: true,
          effectiveFrom: futureStart,
          monthlyBasic: new Prisma.Decimal('99999.00'),
          monthlyGross: new Prisma.Decimal('99999.00'),
        },
      })
      draftProposalId = draftProp.id

      const rejProp = await prisma.salaryStructureProposal.create({
        data: {
          companyId: compAId,
          employeeId: e2.id,
          status: 'REJECTED',
          isDraftComplete: true,
          effectiveFrom: futureStart,
          monthlyBasic: new Prisma.Decimal('88888.00'),
          monthlyGross: new Prisma.Decimal('88888.00'),
        },
      })
      rejectedProposalId = rejProp.id
    })

    afterAll(async () => {
      const companyIds = [compAId, compBId, ...(compCLimitId ? [compCLimitId] : [])]
      await prisma.auditLog.deleteMany({ where: { userId: { in: [saUserId, caAUserId, hrUserId, empUserId] } } })
      await prisma.salaryTemplate.deleteMany({ where: { companyId: { in: companyIds } } })
      await prisma.salaryStructureProposal.deleteMany({ where: { companyId: { in: companyIds } } })
      await prisma.salaryStructure.deleteMany({ where: { companyId: { in: companyIds } } })
      await prisma.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: companyIds } } })
      const empIds = [
        empActiveAndFutureId,
        empUnicodeFormulaId,
        empFutureOnlyId,
        empCompanyBId,
        ...(compCLimitEmpId ? [compCLimitEmpId] : []),
      ].filter(Boolean)
      await prisma.employee.deleteMany({ where: { id: { in: empIds } } })
      await prisma.userCompanyScope.deleteMany({ where: { userId: caAUserId } })
      await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
      await prisma.company.deleteMany({ where: { id: { in: companyIds } } })
      await prisma.$disconnect()
    })

    it('archives and restores templates non-destructively, excluding archived from selectors and blocking edits', async () => {
      mockAuthState.userId = caAUserId
      mockAuthState.role = 'COMPANY_ADMIN'
      mockAuthState.administeredCompanyIds = [compAId]

      // Create template
      const createRes = await createTemplateRoute(
        makeReq('http://localhost/api/salary-structures/templates', 'POST', {
          companyId: compAId,
          name: 'Archive Lab Template',
          components: [
            { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT' },
            { code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE' },
          ],
        })
      )
      expect(createRes.status).toBe(201)
      templateId = (await createRes.json()).data.id

      // Archive template
      const archRes = await archiveTemplateRoute(
        makeReq(`http://localhost/api/salary-structures/templates/${templateId}/archive`, 'POST'),
        { params: Promise.resolve({ id: templateId }) }
      )
      expect(archRes.status).toBe(200)

      // Excluded from default active list and normal selector helper
      const activeList = await (await listTemplatesRoute(makeReq(`http://localhost/api/salary-structures/templates?companyId=${compAId}`, 'GET'))).json()
      expect(activeList.data.some((t: { id: string }) => t.id === templateId)).toBe(false)
      const selectorOpts = await loadSalaryTemplatesForCompanies([compAId])
      expect(selectorOpts.some((t) => t.id === templateId)).toBe(false)

      // Visible in archived list
      const archivedList = await (await listTemplatesRoute(makeReq(`http://localhost/api/salary-structures/templates?companyId=${compAId}&status=archived`, 'GET'))).json()
      expect(archivedList.data.some((t: { id: string }) => t.id === templateId)).toBe(true)

      // Editing archived template rejected (409)
      const editArchived = await patchTemplateRoute(
        makeReq(`http://localhost/api/salary-structures/templates/${templateId}`, 'PATCH', {
          name: 'Cannot Edit Archived',
          components: [{ code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT' }],
        }),
        { params: Promise.resolve({ id: templateId }) }
      )
      expect(editArchived.status).toBe(409)

      // Existing salary structures preserved
      expect(await prisma.salaryStructure.count({ where: { id: { in: [activeStructId, futureStructId] } } })).toBe(2)

      // Create another active template to test duplicate name conflict on restore
      const altCreate = await createTemplateRoute(
        makeReq('http://localhost/api/salary-structures/templates', 'POST', {
          companyId: compAId,
          name: 'Renamed Restore Target',
          components: [{ code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT' }],
        })
      )
      expect(altCreate.status).toBe(201)

      const conflictRestore = await restoreTemplateRoute(
        makeReq(`http://localhost/api/salary-structures/templates/${templateId}/restore`, 'POST', {
          name: 'Renamed Restore Target',
        }),
        { params: Promise.resolve({ id: templateId }) }
      )
      expect(conflictRestore.status).toBe(409)

      // Restore cleanly
      const restoreRes = await restoreTemplateRoute(
        makeReq(`http://localhost/api/salary-structures/templates/${templateId}/restore`, 'POST', {}),
        { params: Promise.resolve({ id: templateId }) }
      )
      expect(restoreRes.status).toBe(200)

      // Verify archive & restore audit logs recorded
      const audits = await prisma.auditLog.findMany({
        where: { entityId: templateId, action: { in: ['SALARY_TEMPLATE_ARCHIVE', 'SALARY_TEMPLATE_RESTORE'] } },
      })
      expect(audits.map((a) => a.action).sort()).toEqual(['SALARY_TEMPLATE_ARCHIVE', 'SALARY_TEMPLATE_RESTORE'])

      // Cross-company isolation on archive
      mockAuthState.administeredCompanyIds = [compBId]
      const crossArchive = await archiveTemplateRoute(
        makeReq(`http://localhost/api/salary-structures/templates/${templateId}/archive`, 'POST'),
        { params: Promise.resolve({ id: templateId }) }
      )
      expect(crossArchive.status).toBe(403)
    })

    it('copies component metadata ONLY from currently active structure (30,000), never future scheduled (35,000)', async () => {
      mockAuthState.userId = caAUserId
      mockAuthState.role = 'COMPANY_ADMIN'
      mockAuthState.administeredCompanyIds = [compAId]

      // Listing excludes future-only employee e3
      const listRes = await listCopySourcesRoute(
        makeReq(`http://localhost/api/salary-structures/copy-structure?companyId=${compAId}`, 'GET')
      )
      expect(listRes.status).toBe(200)
      const sources = (await listRes.json()).data as Array<{ employeeId: string }>
      expect(sources.some((s) => s.employeeId === empActiveAndFutureId)).toBe(true)
      expect(sources.some((s) => s.employeeId === empFutureOnlyId)).toBe(false)

      // Copying e1 returns ACTIVE_ALLOWANCE (from 30,000 active) and NEVER FUTURE_ONLY_BONUS (from 35,000 future)
      const copyRes = await copyStructureRoute(
        makeReq('http://localhost/api/salary-structures/copy-structure', 'POST', {
          companyId: compAId,
          sourceEmployeeId: empActiveAndFutureId,
        })
      )
      expect(copyRes.status).toBe(200)
      const copyJson = await copyRes.json()
      const copiedData = copyJson.data as {
        components: Array<Record<string, unknown>>
        [key: string]: unknown
      }
      const codes = copiedData.components.map((c) => c.code)
      expect(codes).toContain('ACTIVE_ALLOWANCE')
      expect(codes).not.toContain('FUTURE_ONLY_BONUS')
      for (const forbiddenTopLevel of ['monthlyGross', 'annualCtc', 'netPay', 'basic', 'salary']) {
        expect(copiedData).not.toHaveProperty(forbiddenTopLevel)
      }
      for (const comp of copiedData.components) {
        for (const forbiddenKey of ['amount', 'fixedAmount', 'percentageValue', 'percentageBasis', 'monthlyAmount', 'annualAmount']) {
          expect(comp).not.toHaveProperty(forbiddenKey)
          expect(comp[forbiddenKey]).toBeUndefined()
        }
      }

      // Copying future-only employee e3 returns clear 404
      const copyFutureOnly = await copyStructureRoute(
        makeReq('http://localhost/api/salary-structures/copy-structure', 'POST', {
          companyId: compAId,
          sourceEmployeeId: empFutureOnlyId,
        })
      )
      expect(copyFutureOnly.status).toBe(404)
    })

    it('enforces export permission matrix (HR/EMPLOYEE denied, COMPANY_ADMIN isolated & no historical)', async () => {
      // HR & EMPLOYEE denied
      for (const role of ['HR', 'EMPLOYEE']) {
        mockAuthState.userId = role === 'HR' ? hrUserId : empUserId
        mockAuthState.role = role
        const res = await exportRoute(
          makeReq('http://localhost/api/salary-structures/export', 'POST', {
            companyId: compAId,
            format: 'xlsx',
            scope: 'filtered',
            version: 'ACTIVE',
          })
        )
        expect(res.status).toBe(403)
      }

      // COMPANY_ADMIN denied for Company B
      mockAuthState.userId = caAUserId
      mockAuthState.role = 'COMPANY_ADMIN'
      mockAuthState.administeredCompanyIds = [compAId]
      const crossComp = await exportRoute(
        makeReq('http://localhost/api/salary-structures/export', 'POST', {
          companyId: compBId,
          format: 'xlsx',
          scope: 'filtered',
          version: 'ACTIVE',
        })
      )
      expect(crossComp.status).toBe(403)

      // COMPANY_ADMIN denied for cross-company selectedEmployeeId
      const crossEmp = await exportRoute(
        makeReq('http://localhost/api/salary-structures/export', 'POST', {
          companyId: compAId,
          format: 'xlsx',
          scope: 'selected',
          selectedEmployeeIds: [empCompanyBId],
          version: 'ACTIVE',
        })
      )
      expect(crossEmp.status).toBe(403)

      // COMPANY_ADMIN denied for HISTORICAL export
      const caHist = await exportRoute(
        makeReq('http://localhost/api/salary-structures/export', 'POST', {
          companyId: compAId,
          format: 'xlsx',
          scope: 'filtered',
          version: 'HISTORICAL',
        })
      )
      expect(caHist.status).toBe(403)
    })

    it('generates genuine multi-worksheet XLSX with exact numeric cells, leading-zero IDs, Tamil text, and respects column selection', async () => {
      mockAuthState.userId = saUserId
      mockAuthState.role = 'SUPER_ADMIN'
      mockAuthState.administeredCompanyIds = null

      // Review step returns metadata only (ZERO salary amounts!)
      const reviewRes = await exportRoute(
        makeReq('http://localhost/api/salary-structures/export', 'POST', {
          mode: 'review',
          companyId: compAId,
          format: 'xlsx',
          scope: 'filtered',
          version: 'ACTIVE',
          reason: 'Synthetic verification export',
        })
      )
      expect(reviewRes.status).toBe(200)
      const reviewJson = await reviewRes.json()
      expect(reviewJson.data.employeeCount).toBe(2)
      expect(reviewJson.data.recordCount).toBe(2)
      expect(Object.keys(reviewJson.data).sort()).toEqual([
        'appliedFilters',
        'businessDateKey',
        'company',
        'employeeCount',
        'format',
        'reason',
        'recordCount',
        'selectedColumns',
        'snapshotHash',
        'version',
      ])
      expect(Object.keys(reviewJson.data.company).sort()).toEqual(['code', 'id', 'name', 'timezone'])
      expect(Object.keys(reviewJson.data.appliedFilters).sort()).toEqual([
        'dateFrom',
        'dateTo',
        'scope',
        'search',
        'selectedCount',
        'statusFilter',
        'version',
      ])
      expect(reviewJson.data).not.toHaveProperty('records')

      // Full XLSX download with default columns (includes Summary, Salary Structures, Earnings, Deductions)
      const dlRes = await exportRoute(
        makeReq('http://localhost/api/salary-structures/export', 'POST', {
          mode: 'download',
          companyId: compAId,
          format: 'xlsx',
          scope: 'filtered',
          version: 'ACTIVE',
          expectedSnapshotHash: reviewJson.data.snapshotHash,
          reason: 'Synthetic verification export',
        })
      )
      expect(dlRes.status).toBe(200)
      expect(dlRes.headers.get('Content-Type')).toContain('spreadsheetml.sheet')
      expect(dlRes.headers.get('Cache-Control')).toBe('private, no-store')
      expect(dlRes.headers.get('Content-Disposition')).toContain(`LEAN-CUBE_Salary_${compACode}_Active_`)

      const buf = Buffer.from(await dlRes.arrayBuffer())
      expect(buf.subarray(0, 2).toString('ascii')).toBe('PK') // genuine ZIP/XLSX

      const entries = parseZipEntries(buf)
      expect(entries.has('xl/workbook.xml')).toBe(true)
      const wb = entries.get('xl/workbook.xml')!
      expect(wb).toContain('name="Summary"')
      expect(wb).toContain('name="Salary Structures"')
      expect(wb).toContain('name="Earnings"')
      expect(wb).toContain('name="Deductions"')

      const summaryXml = entries.get('xl/worksheets/sheet1.xml')!
      expect(summaryXml).toContain('LEAN CUBE')
      expect(summaryXml).toContain('Export Alpha Labs')
      expect(summaryXml).toContain('<v>70000.50</v>') // 30000 + 40000.50 exact Decimal sum

      const structXml = entries.get('xl/worksheets/sheet2.xml')!
      expect(structXml).toContain('t="inlineStr"') // leading-zero IDs preserved as text
      expect(structXml).toContain('கார்பன் தமிழ்') // Tamil Unicode preserved
      expect(structXml).toContain('<v>30000.00</v>') // real numeric cell
      expect(structXml).toContain('<v>40000.50</v>') // exact Decimal money
      expect(structXml).not.toContain('99999') // draft excluded
      expect(structXml).not.toContain('88888') // rejected excluded
      expect(structXml).not.toContain('35000') // future excluded from ACTIVE

      // Column customization: omit earnings/deductions/monetary columns -> sheets & totals omitted
      const customRes = await exportRoute(
        makeReq('http://localhost/api/salary-structures/export', 'POST', {
          mode: 'download',
          companyId: compAId,
          format: 'xlsx',
          scope: 'selected',
          selectedEmployeeIds: [empActiveAndFutureId],
          version: 'ACTIVE',
          columns: ['employeeCode', 'employeeName'],
        })
      )
      expect(customRes.status).toBe(200)
      const customEntries = parseZipEntries(Buffer.from(await customRes.arrayBuffer()))
      const customWb = customEntries.get('xl/workbook.xml')!
      expect(customWb).not.toContain('name="Earnings"')
      expect(customWb).not.toContain('name="Deductions"')
      expect(customEntries.get('xl/worksheets/sheet1.xml')!).not.toContain('30000')
      expect(customEntries.get('xl/worksheets/sheet2.xml')!).not.toContain('30000')

      // Audit log recorded WITHOUT raw salary values
      const audits = await prisma.auditLog.findMany({
        where: { userId: saUserId, action: 'SALARY_STRUCTURE_EXPORT' },
        orderBy: { createdAt: 'desc' },
      })
      const parsedMetas = audits.map((a) => JSON.parse(a.meta ?? '{}') as Record<string, unknown>)
      const fullExportMeta = parsedMetas.find((m) => m.recordCount === 2)
      expect(fullExportMeta).toBeTruthy()
      expect(fullExportMeta!.result).toBe('GENERATED')
      expect(Object.keys(fullExportMeta!).sort()).toEqual([
        'actorId',
        'companyId',
        'employeeCount',
        'format',
        'reason',
        'recordCount',
        'result',
        'scope',
        'selectedColumns',
        'version',
      ])
      expect(fullExportMeta!).not.toHaveProperty('records')
    })

    it('generates UTF-8 BOM CSV with formula-injection protection and supports SCHEDULED & HISTORICAL (SUPER_ADMIN)', async () => {
      mockAuthState.userId = saUserId
      mockAuthState.role = 'SUPER_ADMIN'
      mockAuthState.administeredCompanyIds = null

      const csvRes = await exportRoute(
        makeReq('http://localhost/api/salary-structures/export', 'POST', {
          mode: 'download',
          companyId: compAId,
          format: 'csv',
          scope: 'filtered',
          version: 'ACTIVE',
        })
      )
      expect(csvRes.status).toBe(200)
      expect(csvRes.headers.get('Content-Type')).toContain('text/csv')
      const csvBuf = Buffer.from(await csvRes.arrayBuffer())
      expect(csvBuf[0]).toBe(0xef)
      expect(csvBuf[1]).toBe(0xbb)
      expect(csvBuf[2]).toBe(0xbf)
      const csvText = csvBuf.toString('utf8')
      expect(csvText).toContain('கார்பன் தமிழ்')
      expect(csvText).toContain("'=SUM(1,2) Analyst") // formula injection neutralized
      expect(csvText).not.toContain('99999')
      expect(csvText).not.toContain('88888')

      // SCHEDULED export returns approved future versions only
      const schedRes = await exportRoute(
        makeReq('http://localhost/api/salary-structures/export', 'POST', {
          mode: 'download',
          companyId: compAId,
          format: 'csv',
          scope: 'filtered',
          version: 'SCHEDULED',
        })
      )
      expect(schedRes.status).toBe(200)
      const schedText = await schedRes.text()
      expect(schedText).toContain('35000.00')
      expect(schedText).toContain('18000.00')
      expect(schedText).not.toContain('30000.00')

      // HISTORICAL export allowed for SUPER_ADMIN and omits aggregate monthly totals in Summary
      const histRes = await exportRoute(
        makeReq('http://localhost/api/salary-structures/export', 'POST', {
          mode: 'download',
          companyId: compAId,
          format: 'xlsx',
          scope: 'filtered',
          version: 'HISTORICAL',
          dateFrom: '2025-01-01',
          dateTo: '2025-12-31',
        })
      )
      expect(histRes.status).toBe(200)
      const histEntries = parseZipEntries(Buffer.from(await histRes.arrayBuffer()))
      expect(histEntries.get('xl/worksheets/sheet1.xml')!).toContain('Historical Totals Notice')
      expect(histEntries.get('xl/worksheets/sheet2.xml')!).toContain('<v>24000.00</v>')

      // Reject disallowed column
      const badCol = await exportRoute(
        makeReq('http://localhost/api/salary-structures/export', 'POST', {
          companyId: compAId,
          columns: ['panNumber'],
        })
      )
      expect(badCol.status).toBe(400)

      // Ensure draft & rejected proposals never changed
      expect(await prisma.salaryStructureProposal.count({ where: { id: { in: [draftProposalId, rejectedProposalId] } } })).toBe(2)
    })

    it('rejects exports above 5,000 records with a clear error instead of silently truncating', async () => {
      mockAuthState.userId = saUserId
      mockAuthState.role = 'SUPER_ADMIN'
      mockAuthState.administeredCompanyIds = null

      const compC = await prisma.company.create({
        data: { code: `EL_${suffix}`.slice(0, 16), name: 'Export Limit Labs', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      })
      compCLimitId = compC.id
      const limitUser = await prisma.user.create({
        data: { email: `el_${suffix}@example.invalid`, name: 'Element Livermorium', passwordHash: 'x', role: 'EMPLOYEE' },
      })
      const limitEmp = await prisma.employee.create({
        data: { userId: limitUser.id, employeeCode: `00${String(Date.now()).slice(-4)}7`, designation: 'Limit Chemist', status: 'ACTIVE' },
      })
      compCLimitEmpId = limitEmp.id
      await prisma.employeeCompanyAssignment.create({
        data: { employeeId: limitEmp.id, companyId: compC.id, isPrimary: true },
      })
      await prisma.salaryStructure.createMany({
        data: Array.from({ length: 5001 }, (_, i) => ({
          companyId: compC.id,
          employeeId: limitEmp.id,
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          effectiveTo: null,
          versionNumber: i + 1,
          approvedById: saUserId,
          approvedAt: new Date('2026-01-01T00:00:00.000Z'),
        })),
      })

      const res = await exportRoute(
        makeReq('http://localhost/api/salary-structures/export', 'POST', {
          mode: 'review',
          companyId: compC.id,
          format: 'xlsx',
          scope: 'filtered',
          version: 'ACTIVE',
        })
      )
      expect(res.status).toBe(400)
      const json = await res.json()
      expect(json.error).toContain('maximum limit of 5,000 salary records')
      expect(json.data).toBeUndefined()
    }, 60000)
  }
)
