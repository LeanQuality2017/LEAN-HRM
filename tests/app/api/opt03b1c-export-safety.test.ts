import { beforeEach, describe, expect, it, vi } from 'vitest'
import { inflateRawSync } from 'node:zlib'
import { Prisma } from '@prisma/client'
import type { AuthContext } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { formatCsvCell } from '@/lib/validation'
import { neutralizeXlsxText } from '@/lib/shared/xlsx'
import { generateEmployeesXlsx } from '@/lib/employees/directory-export'
import { generateFeesXlsx } from '@/lib/institute/fee-export-xlsx'
import { generateStudentsCsv, generateStudentsXlsx } from '@/lib/institute/student-export'

const {
  mockDb,
  mockLogAudit,
  getApiAuth,
  setApiAuth,
  getAdminScopes,
  setAdminScopes,
  getInstituteScopes,
  setInstituteScopes,
  getScopedIds,
  setScopedIds,
} = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  let adminScopes: string[] | null = ['comp_a']
  let instScopes: string[] | null = ['comp_inst']
  let scopedIds: string[] | null = ['comp_a', 'comp_inst']

  const db = {
    employee: {
      findMany: vi.fn(),
    },
    feePayment: {
      findMany: vi.fn(),
    },
    studentEnrollment: {
      findMany: vi.fn(),
    },
    placementReferral: {
      findMany: vi.fn(),
    },
    student: {
      findMany: vi.fn(),
    },
    document: {
      findMany: vi.fn(),
    },
    studentDocument: {
      findMany: vi.fn(),
    },
    attendance: {
      findMany: vi.fn(),
    },
    payrollLine: {
      findMany: vi.fn(),
    },
    payroll: {
      findMany: vi.fn(),
    },
  }

  return {
    mockDb: db,
    mockLogAudit: vi.fn(async () => undefined),
    getApiAuth: () => currentAuth,
    setApiAuth: (ctx: Partial<AuthContext> | null) => {
      currentAuth = ctx
        ? ({
            userId: ctx.userId ?? 'u_test',
            role: ctx.role ?? ROLES.SUPER_ADMIN,
            employeeId: ctx.employeeId !== undefined ? ctx.employeeId : null,
            name: ctx.name ?? 'Test Actor',
          } as AuthContext)
        : null
    },
    getAdminScopes: () => adminScopes,
    setAdminScopes: (scopes: string[] | null) => {
      adminScopes = scopes
    },
    getInstituteScopes: () => instScopes,
    setInstituteScopes: (scopes: string[] | null) => {
      instScopes = scopes
    },
    getScopedIds: () => scopedIds,
    setScopedIds: (scopes: string[] | null) => {
      scopedIds = scopes
    },
  }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))
vi.mock('@/lib/audit', () => ({ logAudit: mockLogAudit }))

vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async (allowedRoles?: readonly string[]) => {
      const auth = getApiAuth()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient role permissions')
      }
      return auth
    }),
    getAdministeredCompanyIds: vi.fn(async (auth: AuthContext) => {
      if (auth.role === ROLES.SUPER_ADMIN) return null
      return getAdminScopes()
    }),
    getScopedCompanyIds: vi.fn(async (auth: AuthContext) => {
      if (auth.role === ROLES.SUPER_ADMIN) return null
      return getScopedIds()
    }),
  }
})

vi.mock('@/lib/institute/scope', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/institute/scope')>()
  return {
    ...actual,
    getInstituteScope: vi.fn(async (auth: AuthContext) => {
      if (auth.role === ROLES.SUPER_ADMIN) return null
      const scopes = getInstituteScopes() ?? []
      if (scopes.length === 0) {
        const { ApiError } = await import('@/lib/api-auth')
        throw new ApiError(403, 'Forbidden: no administered institute scope')
      }
      return scopes
    }),
    getOptionalInstituteScope: vi.fn(async (auth: AuthContext) => {
      if (auth.role === ROLES.SUPER_ADMIN) return null
      return getInstituteScopes() ?? []
    }),
  }
})

import { GET as employeesExportGET } from '@/app/api/employees/export/route'
import { GET as feesXlsxExportGET } from '@/app/api/fees/export/xlsx/route'
import { GET as placementsExportGET } from '@/app/api/placements/export/route'
import { GET as studentsExportGET } from '@/app/api/students/export/route'
import { GET as domainCsvExportGET } from '@/app/api/export/[type]/route'

function parseZipEntries(buf: Buffer): Map<string, string> {
  expect(buf[0]).toBe(0x50)
  expect(buf[1]).toBe(0x4b)
  expect(buf[2]).toBe(0x03)
  expect(buf[3]).toBe(0x04)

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

const FORMULA_PAYLOADS = [
  '=CMD()',
  '+SUM(A1:A2)',
  '-1+1',
  '@SUM(1,2)',
  '\t=1+1',
  '\r=1+1',
  ' =1+1',
  "'=1+1",
  ' "=1+1',
  '\n=1+1',
] as const

describe('OPT-03B.1C (OPT03-F04): CSV & Excel Export Safety Verification', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('ENABLE_INSTITUTE', 'true')
    vi.stubEnv('ENABLE_DEMO_MODULES', 'true')
    setApiAuth({ userId: 'u_sa', role: ROLES.SUPER_ADMIN })
    setAdminScopes(['comp_a'])
    setInstituteScopes(['comp_inst'])
    setScopedIds(['comp_a', 'comp_inst'])
    mockDb.studentEnrollment.findMany.mockResolvedValue([])
    mockDb.document.findMany.mockResolvedValue([])
    mockDb.studentDocument.findMany.mockResolvedValue([])
    mockDb.payroll.findMany.mockResolvedValue([])
  })

  describe('Shared CSV & XLSX formula-injection neutralizers', () => {
    it('neutralizes all leading/whitespace/quoted spreadsheet triggers while preserving numbers, leading zeros, phone numbers, and Unicode', () => {
      for (const payload of FORMULA_PAYLOADS) {
        const csvOut = formatCsvCell(payload)
        const unquotedCsv = csvOut.startsWith('"') && csvOut.endsWith('"')
          ? csvOut.slice(1, -1).replace(/""/g, '"')
          : csvOut
        expect(unquotedCsv.startsWith("'")).toBe(true)

        const xlsxOut = neutralizeXlsxText(payload)
        expect(xlsxOut.startsWith("'")).toBe(true)
      }

      // Pure numbers & fixed-2 negative/positive money preserved in CSV
      expect(formatCsvCell(0)).toBe('0')
      expect(formatCsvCell(-42.5)).toBe('-42.5')
      expect(formatCsvCell('-42.50')).toBe('-42.50')
      expect(formatCsvCell('9999999999.99')).toBe('9999999999.99')
      expect(formatCsvCell('00042')).toBe('00042')
      expect(formatCsvCell('+91 9876543210')).toBe("'+91 9876543210")
      expect(formatCsvCell('தமிழ் பெயர், "Unit"')).toBe('"தமிழ் பெயர், ""Unit"""')

      // XLSX text neutralizer preserves international mobile prefix and Unicode
      expect(neutralizeXlsxText('+91 9876543210')).toBe('+91 9876543210')
      expect(neutralizeXlsxText('00042')).toBe('00042')
      expect(neutralizeXlsxText('தமிழ் பெயர் / José García')).toBe('தமிழ் பெயர் / José García')
    })
  })

  describe('Employees XLSX Export (/api/employees/export)', () => {
    it('neutralizes formula cells, preserves leading-zero IDs, mobile & Unicode, excludes salary/PII, and enforces RBAC + scope', async () => {
      setApiAuth({ userId: 'u_hr', role: ROLES.HR })
      expect((await employeesExportGET(new Request('http://localhost/api/employees/export'))).status).toBe(403)

      setApiAuth({ userId: 'u_emp', role: ROLES.EMPLOYEE })
      expect((await employeesExportGET(new Request('http://localhost/api/employees/export'))).status).toBe(403)

      setApiAuth({ userId: 'u_ca', role: ROLES.COMPANY_ADMIN })
      setAdminScopes(['comp_a'])
      expect(
        (await employeesExportGET(new Request('http://localhost/api/employees/export?companyId=comp_b'))).status
      ).toBe(403)

      mockDb.employee.findMany.mockResolvedValue([
        {
          id: 'emp_1',
          employeeCode: '00042',
          designation: '+SUM(1,2)',
          joinedAt: new Date('2026-01-15T00:00:00.000Z'),
          status: 'ACTIVE',
          managerId: null,
          probationStatus: 'CONFIRMED',
          photoFileKey: null,
          firstName: 'First',
          lastName: 'Last',
          dateOfBirth: new Date('1995-04-12T00:00:00.000Z'),
          gender: 'OTHER',
          permanentAddress: { line1: 'SECRET-ADDR-999' },
          currentAddress: null,
          sameAsPermanent: true,
          emergencyContacts: [{ name: 'SECRET-EC-999' }],
          baseSalary: new Prisma.Decimal('98765.43'),
          user: {
            name: '=CMD() தமிழ்',
            email: 'emp42@unihr.test',
            phone: '+91 9876543210',
            role: 'EMPLOYEE',
            isActive: true,
            passwordHash: 'scrypt$secret',
          },
          assignments: [
            {
              id: 'asgn_1',
              companyId: 'comp_a',
              isPrimary: true,
              designation: '+SUM(1,2)',
              employmentType: 'PERMANENT',
              workMode: 'HYBRID',
              joinedAt: new Date('2026-01-15T00:00:00.000Z'),
              managerId: null,
              company: { id: 'comp_a', code: 'LQS', name: 'LQS Co' },
              department: { id: 'dept_1', name: '-1+1' },
              designationMaster: { id: 'des_1', name: '+SUM(1,2)' },
              location: { id: 'loc_1', name: 'HQ', city: 'Chennai' },
              manager: null,
            },
          ],
          manager: null,
        },
      ])

      const res = await employeesExportGET(new Request('http://localhost/api/employees/export'))
      expect(res.status).toBe(200)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
      expect(res.headers.get('Content-Disposition')).toMatch(/^attachment; filename="employees-directory-\d{4}-\d{2}-\d{2}\.xlsx"$/)

      const buf = Buffer.from(await res.arrayBuffer())
      const entries = parseZipEntries(buf)
      const sheetXml = entries.get('xl/worksheets/sheet1.xml') ?? ''

      expect(sheetXml).not.toMatch(/<f[\s>]/)
      expect(sheetXml).toContain('t="inlineStr"')
      expect(sheetXml).toContain('00042')
      expect(sheetXml).toContain('+91 9876543210')
      expect(sheetXml).toContain('&apos;=CMD() தமிழ்')
      expect(sheetXml).toContain('&apos;+SUM(1,2)')
      expect(sheetXml).toContain('&apos;-1+1')

      // Sensitive salary and personal PII must never appear in exported workbook
      expect(sheetXml).not.toContain('98765.43')
      expect(sheetXml).not.toContain('SECRET-ADDR-999')
      expect(sheetXml).not.toContain('SECRET-EC-999')
      expect(sheetXml).not.toContain('1995-04-12')
      expect(sheetXml).not.toContain('scrypt$secret')

      expect(mockLogAudit).toHaveBeenCalledWith(
        mockDb,
        'u_ca',
        AUDIT_ACTIONS.EXPORT,
        'Employee',
        undefined,
        expect.objectContaining({ format: 'xlsx', recordCount: 1 })
      )

      // Direct helper check for all triggers
      const directBuf = generateEmployeesXlsx([
        {
          employeeCode: '00999',
          name: '@malicious',
          email: 'm@unihr.test',
          phone: '+91 9876543210',
          companyCodes: ['LQS'],
          departmentName: ' =1+1',
          designation: '\t=2+2',
          managerName: ' "=3+3',
          employmentType: null,
          locationName: null,
          workMode: null,
          joinedAtIso: '2026-01-01',
          probationStatus: 'CONFIRMED',
          status: 'ACTIVE',
          loginLabel: 'Enabled',
          profileCompletionPct: 90,
        },
      ])
      const directSheet = parseZipEntries(directBuf).get('xl/worksheets/sheet1.xml') ?? ''
      expect(directSheet).toContain('&apos;@malicious')
      expect(directSheet).toContain('&apos; =1+1')
      expect(directSheet).toContain('&apos;\t=2+2')
      expect(directSheet).toContain('&apos; &quot;=3+3')
    })
  })

  describe('Fees XLSX Export (/api/fees/export/xlsx)', () => {
    it('blocks HR/EMPLOYEE, preserves Decimal money & leading-zero IDs, neutralizes formula payloads, and audits', async () => {
      setApiAuth({ userId: 'u_hr', role: ROLES.HR })
      expect((await feesXlsxExportGET(new Request('http://localhost/api/fees/export/xlsx'))).status).toBe(403)

      setApiAuth({ userId: 'u_emp', role: ROLES.EMPLOYEE })
      expect((await feesXlsxExportGET(new Request('http://localhost/api/fees/export/xlsx'))).status).toBe(403)

      setApiAuth({ userId: 'u_ca', role: ROLES.COMPANY_ADMIN })
      mockDb.feePayment.findMany.mockResolvedValue([
        {
          invoiceNo: 'RCPT-0001',
          paidAt: new Date('2026-05-12T10:00:00.000Z'),
          category: 'COURSE',
          kind: 'PAYMENT',
          status: 'CONFIRMED',
          method: 'UPI',
          amount: new Prisma.Decimal('9999999999.99'),
          chequeNo: null,
          referenceDisplay: '+1+1',
          note: '=HYPERLINK("http://evil","Click")',
          student: { code: '00123', name: '@EvilStudent தமிழ்' },
          course: { code: 'CRS-01', name: ' -1+1' },
          receivedBy: { name: ' =Admin' },
        },
      ])

      const res = await feesXlsxExportGET(new Request('http://localhost/api/fees/export/xlsx'))
      expect(res.status).toBe(200)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
      expect(res.headers.get('Content-Disposition')).toMatch(/^attachment; filename="lean-cube-fees-\d{4}-\d{2}-\d{2}\.xlsx"$/)

      const buf = Buffer.from(await res.arrayBuffer())
      const sheetXml = parseZipEntries(buf).get('xl/worksheets/sheet1.xml') ?? ''
      expect(sheetXml).not.toMatch(/<f[\s>]/)
      expect(sheetXml).toContain('00123')
      expect(sheetXml).toContain('9999999999.99')
      expect(sheetXml).toContain('&apos;@EvilStudent தமிழ்')
      expect(sheetXml).toContain('&apos;+1+1')
      expect(sheetXml).toContain('&apos;=HYPERLINK(&quot;http://evil&quot;,&quot;Click&quot;)')
      expect(sheetXml).toContain('&apos; -1+1')
      expect(sheetXml).toContain('&apos; =Admin')

      expect(mockLogAudit).toHaveBeenCalledWith(
        mockDb,
        'u_ca',
        AUDIT_ACTIONS.EXPORT,
        'FeeExport',
        null,
        expect.objectContaining({ format: 'xlsx', rowCount: 1 })
      )

      // Direct helper check for fractional amount formatting
      const directFeeSheet =
        parseZipEntries(
          generateFeesXlsx([
            {
              invoiceNo: 'R-2',
              paidAt: '2026-05-12',
              studentCode: '00007',
              studentName: 'Student Seven',
              courseCode: 'C1',
              courseName: 'QA',
              category: 'COURSE',
              kind: 'PAYMENT',
              status: 'CONFIRMED',
              method: 'CASH',
              amount: '12500.50',
              reference: '',
              receivedBy: 'Admin',
              note: '\r=CMD()',
            },
          ])
        ).get('xl/worksheets/sheet1.xml') ?? ''
      expect(directFeeSheet).toContain('00007')
      expect(directFeeSheet).toContain('12500.50')
      expect(directFeeSheet).toContain('&apos;\r=CMD()')
    })
  })

  describe('Placements XLSX Export (/api/placements/export)', () => {
    it('blocks HR/EMPLOYEE/cross-institute, preserves Decimal CTC & leading-zero IDs, neutralizes formula payloads, and audits', async () => {
      setApiAuth({ userId: 'u_hr', role: ROLES.HR })
      expect((await placementsExportGET(new Request('http://localhost/api/placements/export'))).status).toBe(403)

      setApiAuth({ userId: 'u_emp', role: ROLES.EMPLOYEE })
      expect((await placementsExportGET(new Request('http://localhost/api/placements/export'))).status).toBe(403)

      setApiAuth({ userId: 'u_ca', role: ROLES.COMPANY_ADMIN })
      setInstituteScopes(['comp_inst'])
      expect(
        (await placementsExportGET(new Request('http://localhost/api/placements/export?companyId=other_inst'))).status
      ).toBe(403)

      mockDb.placementReferral.findMany.mockResolvedValue([
        {
          role: '=CMD()',
          companyName: 'Fallback Co',
          status: 'JOINED',
          actualJoiningDate: new Date('2026-03-01T00:00:00.000Z'),
          student: { code: '00789', name: 'José García' },
          externalCandidate: null,
          hiringCompany: { name: '+SUM(1,2)' },
          offers: [{ status: 'OFFER_ACCEPTED', annualCtcInr: new Prisma.Decimal('1250000.50') }],
        },
      ])

      const res = await placementsExportGET(new Request('http://localhost/api/placements/export'))
      expect(res.status).toBe(200)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
      expect(res.headers.get('Content-Disposition')).toMatch(/^attachment; filename="unihr-placements-\d{4}-\d{2}-\d{2}\.xlsx"$/)

      const buf = Buffer.from(await res.arrayBuffer())
      const sheetXml = parseZipEntries(buf).get('xl/worksheets/sheet1.xml') ?? ''
      expect(sheetXml).not.toMatch(/<f[\s>]/)
      expect(sheetXml).toContain('00789')
      expect(sheetXml).toContain('José García')
      expect(sheetXml).toContain('1250000.50')
      expect(sheetXml).toContain('&apos;=CMD()')
      expect(sheetXml).toContain('&apos;+SUM(1,2)')

      expect(mockLogAudit).toHaveBeenCalledWith(
        mockDb,
        'u_ca',
        AUDIT_ACTIONS.PLACEMENT_EXPORT,
        'PlacementExport',
        null,
        expect.objectContaining({ format: 'xlsx', rowCount: 1, includesSalary: true })
      )
    })
  })

  describe('Students CSV & XLSX Export (/api/students/export)', () => {
    it('enforces institute HR scope, neutralizes formula triggers in CSV and XLSX, and preserves leading zeros, phones, and Unicode', async () => {
      // Normal-company HR (no institute scope) is rejected with 403
      setApiAuth({ userId: 'u_hr_normal', role: ROLES.HR })
      setInstituteScopes([])
      expect((await studentsExportGET(new Request('http://localhost/api/students/export?format=xlsx'))).status).toBe(403)

      setApiAuth({ userId: 'u_hr_inst', role: ROLES.HR })
      setInstituteScopes(['comp_inst'])

      mockDb.student.findMany.mockResolvedValue([
        {
          id: 'stu_1',
          companyId: 'comp_inst',
          code: '00321',
          name: '=EVIL(1) தமிழ்',
          phone: '+91 9876543210',
          email: 'stu321@unihr.test',
          registrationDate: new Date('2026-04-01T00:00:00.000Z'),
          registrationSource: 'WALK_IN',
          qualification: ' =B.Tech',
          experienceType: 'FRESHER',
          preferredLocations: ['Chennai'],
          archivedAt: null,
          status: 'ACTIVE',
          trainingStatus: 'IN_PROGRESS',
          updatedAt: new Date('2026-05-01T00:00:00.000Z'),
          dateOfBirth: null,
          gender: null,
          addressLine1: null,
          city: null,
          state: null,
          pincode: null,
          intendedCourseId: null,
          intendedCourse: { name: '+Course' },
          careerPreference: null,
          skills: [],
          enrollments: [
            {
              id: 'enr_1',
              status: 'ACTIVE',
              enrolledAt: new Date('2026-04-02T00:00:00.000Z'),
              batch: { id: 'b_1', name: '@Batch', course: { id: 'c_1', name: '+Course' } },
            },
          ],
          placementReferrals: [],
          placements: [],
          educations: [],
        },
      ])

      const xlsxRes = await studentsExportGET(new Request('http://localhost/api/students/export?format=xlsx'))
      expect(xlsxRes.status).toBe(200)
      expect(xlsxRes.headers.get('Cache-Control')).toBe('private, no-store')
      const xlsxSheet = parseZipEntries(Buffer.from(await xlsxRes.arrayBuffer())).get('xl/worksheets/sheet1.xml') ?? ''
      expect(xlsxSheet).not.toMatch(/<f[\s>]/)
      expect(xlsxSheet).toContain('00321')
      expect(xlsxSheet).toContain('+91 9876543210')
      expect(xlsxSheet).toContain('&apos;=EVIL(1) தமிழ்')
      expect(xlsxSheet).toContain('&apos;+Course')

      const csvRes = await studentsExportGET(new Request('http://localhost/api/students/export?format=csv'))
      expect(csvRes.status).toBe(200)
      const csvBuf = Buffer.from(await csvRes.arrayBuffer())
      expect(csvBuf[0]).toBe(0xef)
      expect(csvBuf[1]).toBe(0xbb)
      expect(csvBuf[2]).toBe(0xbf)
      const csvText = csvBuf.subarray(3).toString('utf8')
      expect(csvText).toContain('00321')
      expect(csvText).toContain("'+91 9876543210")
      expect(csvText).toContain("'=EVIL(1) தமிழ்")
      expect(csvText).toContain("'+Course")

      // Direct CSV/XLSX helper check for formula headers & rows
      const cols = [
        { key: 'id', header: '=Header', type: 'text' as const, getValue: (r: { id: string; note: string }) => r.id },
        { key: 'note', header: 'Note', type: 'text' as const, getValue: (r: { id: string; note: string }) => r.note },
      ]
      const directCsv = generateStudentsCsv([{ id: '00001', note: '@SUM(A1)' }], cols).toString('utf8')
      expect(directCsv).toContain("'=Header,Note")
      expect(directCsv).toContain("00001,'@SUM(A1)")
      const directXlsx = parseZipEntries(
        generateStudentsXlsx([{ id: '00001', note: '@SUM(A1)' }], cols)
      ).get('xl/worksheets/sheet1.xml') ?? ''
      expect(directXlsx).toContain('&apos;=Header')
      expect(directXlsx).toContain('&apos;@SUM(A1)')
    })
  })

  describe('Domain CSV Exports (/api/export/[type]) formula & money safety', () => {
    it('neutralizes user-provided formula payloads in payroll and fees CSV exports while preserving Decimal formatting', async () => {
      setApiAuth({ userId: 'u_sa', role: ROLES.SUPER_ADMIN })

      mockDb.payrollLine.findMany.mockResolvedValue([
        {
          employeeId: 'emp_1',
          gross: new Prisma.Decimal('45678.90'),
          deductions: new Prisma.Decimal('1234.50'),
          statutory: new Prisma.Decimal('500.00'),
          tds: new Prisma.Decimal('0.00'),
          net: new Prisma.Decimal('43944.40'),
          lopDays: new Prisma.Decimal('1.50'),
          componentBreakdown: JSON.stringify({
            earnings: [
              { name: 'BASIC', amount: '30000.00' },
              { name: 'HRA', amount: '15678.90' },
            ],
            adjustments: [{ type: 'DEDUCTION', amount: '100.00' }],
          }),
          run: {
            id: 'run_1',
            companyId: 'comp_a',
            month: 5,
            year: 2026,
            status: 'PAID',
            paidAt: new Date('2026-06-01T00:00:00.000Z'),
            paymentMode: 'BANK_TRANSFER',
            paymentReference: '=CMD()',
            company: { code: 'LQS' },
            paidBy: { name: '+Admin தமிழ்' },
          },
          employee: {
            id: 'emp_1',
            employeeCode: '00042',
            user: { name: '@EvilEmp, "Sr"' },
          },
        },
      ])

      const payrollRes = await domainCsvExportGET(
        new Request('http://localhost/api/export/payroll'),
        { params: Promise.resolve({ type: 'payroll' }) }
      )
      expect(payrollRes.status).toBe(200)
      const payrollText = await payrollRes.text()
      expect(payrollText).toContain('00042')
      expect(payrollText).toContain('"\'@EvilEmp, ""Sr"""')
      expect(payrollText).toContain('30000.00,15678.90,45678.90,1.50,,,-100.00,1234.50,500.00,0.00,43944.40')
      expect(payrollText).toContain("'=CMD(),'+Admin தமிழ்")

      mockDb.feePayment.findMany.mockResolvedValue([
        {
          invoiceNo: 'INV-009',
          kind: 'PAYMENT',
          status: 'CONFIRMED',
          paidAt: new Date('2026-05-12T00:00:00.000Z'),
          student: { code: '00555', name: ' -1+1' },
          amount: new Prisma.Decimal('12500.50'),
          method: 'UPI',
          referenceDisplay: '+SUM(1)',
          reference: null,
          receivedBy: { name: 'Cashier' },
          note: '\t=CMD()',
        },
      ])

      const feesRes = await domainCsvExportGET(
        new Request('http://localhost/api/export/fees?from=2026-05-01&to=2026-05-31'),
        { params: Promise.resolve({ type: 'fees' }) }
      )
      expect(feesRes.status).toBe(200)
      const feesText = await feesRes.text()
      expect(feesText).toContain('00555')
      expect(feesText).toContain("' -1+1,12500.50,UPI,'+SUM(1),Cashier,'\t=CMD()")

      mockDb.attendance.findMany.mockResolvedValue([
        {
          date: new Date('2026-05-10T00:00:00.000Z'),
          checkIn: new Date('2026-05-10T04:00:00.000Z'),
          checkOut: new Date('2026-05-10T13:00:00.000Z'),
          status: 'PRESENT',
          isLop: false,
          source: 'WEB',
          employee: { employeeCode: '00042', user: { name: '=SUM(1,2) தமிழ்' } },
          company: { name: '@EvilCo' },
        },
      ])
      const attRes = await domainCsvExportGET(
        new Request('http://localhost/api/export/attendance?from=2026-05-01&to=2026-05-31'),
        { params: Promise.resolve({ type: 'attendance' }) }
      )
      expect(attRes.status).toBe(200)
      const attText = await attRes.text()
      expect(attText).toContain('00042')
      expect(attText).toContain("'=SUM(1,2) தமிழ்")
      expect(attText).toContain("'@EvilCo")
    })
  })
})
