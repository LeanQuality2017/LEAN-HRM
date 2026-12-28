import { describe, expect, it } from 'vitest'
import { inflateRawSync } from 'node:zlib'
import {
  buildEmployeeDirectorySearchParams,
  countActiveDirectoryFilters,
  DEFAULT_EMPLOYEE_DIRECTORY_QUERY,
  employeeDirectoryQuerySchema,
  getEmployeeDirectoryQueryKey,
  parseEmployeeDirectorySearchParams,
  sanitizeEmployeeReturnTo,
  shouldApplyEmployeeDirectoryRefresh,
} from '@/lib/employees/directory-policy'
import { generateEmployeesXlsx } from '@/lib/employees/directory-export'
import { neutralizeXlsxText } from '@/lib/shared/xlsx'

function extractFirstZipXml(buf: Buffer, targetSuffix: string): string {
  // Scan local file headers in ZIP buffer for unit test verification
  let offset = 0
  while (offset + 30 <= buf.length) {
    const sig = buf.readUInt32LE(offset)
    if (sig !== 0x04034b50) break
    const compressedSize = buf.readUInt32LE(offset + 18)
    const nameLen = buf.readUInt16LE(offset + 26)
    const extraLen = buf.readUInt16LE(offset + 28)
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8')
    const dataStart = offset + 30 + nameLen + extraLen
    const compressed = buf.subarray(dataStart, dataStart + compressedSize)
    if (name.endsWith(targetSuffix)) {
      return inflateRawSync(compressed).toString('utf8')
    }
    offset = dataStart + compressedSize
  }
  throw new Error(`Entry ${targetSuffix} not found in XLSX zip`)
}

describe('E08 Employee Directory pure policy & XLSX export', () => {
  it('enforces default pageSize 25, status ACTIVE, and valid pageSize options', () => {
    const def = employeeDirectoryQuerySchema.parse({})
    expect(def.page).toBe(1)
    expect(def.pageSize).toBe(25)
    expect(def.status).toBe('ACTIVE')
    expect(def.sortBy).toBe('employeeCode')
    expect(def.sortDir).toBe('asc')

    for (const size of [10, 25, 50, 100]) {
      expect(employeeDirectoryQuerySchema.safeParse({ pageSize: size }).success).toBe(true)
    }
    expect(employeeDirectoryQuerySchema.safeParse({ pageSize: 15 }).success).toBe(false)
    expect(employeeDirectoryQuerySchema.safeParse({ page: 0 }).success).toBe(false)
    expect(
      employeeDirectoryQuerySchema.safeParse({
        joinedFrom: '2026-12-10',
        joinedTo: '2026-12-01',
      }).success
    ).toBe(false)
  })

  it('tolerantly normalizes invalid SSR searchParams and round-trips valid params', () => {
    const fallback = parseEmployeeDirectorySearchParams({
      page: 'abc',
      pageSize: '999',
      status: 'BOGUS',
      sortBy: 'unknown',
      sortDir: 'sideways',
      joinedFrom: '2026-12-15',
      joinedTo: '2026-12-01',
    })
    expect(fallback).toEqual(DEFAULT_EMPLOYEE_DIRECTORY_QUERY)

    const valid = parseEmployeeDirectorySearchParams({
      page: '3',
      pageSize: '50',
      status: 'ALL',
      sortBy: 'name',
      sortDir: 'desc',
      search: 'EMP01',
      workMode: 'HYBRID',
    })
    expect(valid.page).toBe(3)
    expect(valid.pageSize).toBe(50)
    expect(valid.status).toBe('ALL')
    expect(valid.sortBy).toBe('name')
    expect(valid.sortDir).toBe('desc')
    expect(valid.search).toBe('EMP01')
    expect(valid.workMode).toBe('HYBRID')

    const qs = buildEmployeeDirectorySearchParams(valid).toString()
    expect(qs).toContain('page=3')
    expect(qs).toContain('pageSize=50')
    expect(qs).toContain('status=ALL')
    expect(countActiveDirectoryFilters(valid)).toBe(2)
  })

  it('prevents open redirects in sanitizeEmployeeReturnTo', () => {
    expect(sanitizeEmployeeReturnTo('/employees?page=2&search=alice')).toBe(
      '/employees?page=2&search=alice'
    )
    expect(sanitizeEmployeeReturnTo('https://evil.example/employees')).toBe('/employees')
    expect(sanitizeEmployeeReturnTo('//evil.example/employees')).toBe('/employees')
    expect(sanitizeEmployeeReturnTo('/dashboard')).toBe('/employees')
    expect(sanitizeEmployeeReturnTo(undefined)).toBe('/employees')
  })

  it('neutralizes spreadsheet formula injection while preserving international phone numbers', () => {
    expect(neutralizeXlsxText('=CMD()')).toBe("'=CMD()")
    expect(neutralizeXlsxText('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)")
    expect(neutralizeXlsxText('@malicious')).toBe("'@malicious")
    expect(neutralizeXlsxText('-1+1')).toBe("'-1+1")
    expect(neutralizeXlsxText('+91 9876543210')).toBe('+91 9876543210')
  })

  it('generates a valid XLSX zip preserving employee IDs and mobiles as inline text', () => {
    const buf = generateEmployeesXlsx([
      {
        employeeCode: '00042',
        name: '=EvilName',
        email: 'emp42@test.local',
        phone: '+91 9876543210',
        companyCodes: ['LQS'],
        departmentName: 'Engineering',
        designation: 'Senior Engineer',
        managerName: 'Lead One',
        employmentType: 'PERMANENT',
        locationName: 'Pune HQ (Pune)',
        workMode: 'HYBRID',
        joinedAtIso: '2026-01-15',
        probationStatus: 'CONFIRMED',
        status: 'ACTIVE',
        loginLabel: 'Enabled',
        profileCompletionPct: 100,
      },
    ])

    // ZIP signature PK\x03\x04
    expect(buf[0]).toBe(0x50)
    expect(buf[1]).toBe(0x4b)
    expect(buf[2]).toBe(0x03)
    expect(buf[3]).toBe(0x04)

    const sheetXml = extractFirstZipXml(buf, 'xl/worksheets/sheet1.xml')
    expect(sheetXml).toContain('00042')
    expect(sheetXml).toContain('+91 9876543210')
    expect(sheetXml).toContain('&apos;=EvilName')
    expect(sheetXml).toContain('t="inlineStr"')
  })

  it('builds canonical query keys and guards server refreshes against stale overwrites', () => {
    const baseKey = getEmployeeDirectoryQueryKey(DEFAULT_EMPLOYEE_DIRECTORY_QUERY)
    const trimmedSearchKey = getEmployeeDirectoryQueryKey({
      ...DEFAULT_EMPLOYEE_DIRECTORY_QUERY,
      search: '  TST-100  ',
    })
    const sameSearchKey = getEmployeeDirectoryQueryKey({
      status: 'ACTIVE',
      sortDir: 'asc',
      sortBy: 'employeeCode',
      pageSize: 25,
      page: 1,
      search: 'TST-100',
    })
    const page2Key = getEmployeeDirectoryQueryKey({
      ...DEFAULT_EMPLOYEE_DIRECTORY_QUERY,
      page: 2,
    })

    expect(baseKey).toBe('')
    expect(trimmedSearchKey).toBe('search=TST-100')
    expect(trimmedSearchKey).toBe(sameSearchKey)
    expect(page2Key).not.toBe(baseKey)

    // Matching query with no in-flight request -> allow legitimate Add/Edit refresh
    expect(
      shouldApplyEmployeeDirectoryRefresh({
        initialQueryKey: sameSearchKey,
        activeQueryKey: trimmedSearchKey,
        hasInFlightRequest: false,
      })
    ).toBe(true)

    // Delayed unfiltered server refresh arriving after user searched -> block overwrite
    expect(
      shouldApplyEmployeeDirectoryRefresh({
        initialQueryKey: baseKey,
        activeQueryKey: trimmedSearchKey,
        hasInFlightRequest: false,
      })
    ).toBe(false)

    // Refresh arriving while a newer client directory fetch is in flight -> block overwrite
    expect(
      shouldApplyEmployeeDirectoryRefresh({
        initialQueryKey: trimmedSearchKey,
        activeQueryKey: trimmedSearchKey,
        hasInFlightRequest: true,
      })
    ).toBe(false)
  })
})
