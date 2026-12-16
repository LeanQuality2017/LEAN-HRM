import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')
}

describe('Modular Monolith Architecture Boundaries (Phase 2)', () => {
  it('keeps shared primitives free of DB and domain-module imports', () => {
    const tzSource = readRepoFile('src/lib/shared/timezone.ts')
    expect(tzSource).toMatch(/export function toZonedParts\b/)
    expect(tzSource).toMatch(/export function zonedDateKey\b/)
    expect(tzSource).toMatch(/export function startOfZonedDay\b/)
    expect(tzSource).toMatch(/export function localToUtc\b/)
    expect(tzSource).toMatch(/export function normalizeDateKey\b/)
    expect(tzSource).toMatch(/export function dateKeyToUtcDate\b/)
    expect(tzSource).not.toMatch(/@\/lib\/db/)
    expect(tzSource).not.toMatch(/@prisma\/client/)
    expect(tzSource).not.toMatch(
      /@\/lib\/(?:attendance|calendar|payroll|settlement|institute|leave|training)/
    )

    for (const relPath of ['src/lib/shared/money.ts', 'src/lib/shared/salary-visibility.ts']) {
      const source = readRepoFile(relPath)
      expect(source).not.toMatch(/@\/lib\/db/)
      expect(source).not.toMatch(
        /@\/lib\/(?:attendance|calendar|payroll|settlement|institute|leave|training)/
      )
    }
  })

  it('breaks the attendance <-> calendar cycle while preserving calendar DB access', () => {
    const lockSource = readRepoFile('src/lib/attendance/lock.ts')
    expect(lockSource).not.toMatch(/from\s+['"]@\/lib\/calendar/)
    expect(lockSource).toMatch(/from\s+['"]@\/lib\/shared\/timezone['"]/)

    const resolverSource = readRepoFile('src/lib/calendar/resolver.ts')
    expect(resolverSource).not.toMatch(/from\s+['"]@\/lib\/attendance/)
    expect(resolverSource).toMatch(/from\s+['"]@\/lib\/shared\/timezone['"]/)
  })

  it('keeps shared infrastructure (constants.ts, audit.ts) free of domain imports', () => {
    const constantsSource = readRepoFile('src/lib/constants.ts')
    expect(constantsSource).not.toMatch(
      /from\s+['"]@\/lib\/(?:attendance|calendar|payroll|settlement|institute|leave|training)/
    )

    const auditSource = readRepoFile('src/lib/audit.ts')
    expect(auditSource).not.toMatch(
      /from\s+['"]@\/lib\/(?:attendance|calendar|payroll|settlement|institute|leave|training)/
    )
    expect(auditSource).toMatch(/from\s+['"]@\/lib\/shared\/salary-visibility['"]/)
  })

  it('keeps cross-domain Audit and Employee callers on shared salary-visibility', () => {
    const callers = [
      'src/app/api/audit/route.ts',
      'src/app/(app)/audit/page.tsx',
      'src/app/api/employees/route.ts',
      'src/app/(app)/employees/page.tsx',
    ]
    for (const relPath of callers) {
      const source = readRepoFile(relPath)
      expect(source).not.toMatch(/from\s+['"]@\/lib\/payroll\/salary-visibility['"]/)
      expect(source).toMatch(/from\s+['"]@\/lib\/shared\/salary-visibility['"]/)
    }
  })

  it('keeps Assets domain module isolated and Assets routes/page thin', () => {
    for (const relPath of ['src/lib/assets/status.ts', 'src/lib/assets/validation.ts']) {
      const source = readRepoFile(relPath)
      expect(source).not.toMatch(/@\/lib\/db/)
      expect(source).not.toMatch(/@prisma\/client/)
      expect(source).not.toMatch(/@\/lib\/api-auth/)
      expect(source).not.toMatch(
        /@\/lib\/(?:attendance|calendar|payroll|settlement|institute|leave|training)/
      )
    }

    for (const relPath of ['src/lib/assets/queries.ts', 'src/lib/assets/service.ts']) {
      const source = readRepoFile(relPath)
      expect(source).not.toMatch(
        /@\/lib\/(?:attendance|calendar|payroll|settlement|institute|leave|training)/
      )
    }

    const adapters = [
      'src/app/api/assets/route.ts',
      'src/app/api/assets/[id]/route.ts',
      'src/app/api/assets/[id]/issue/route.ts',
      'src/app/api/assets/[id]/return/route.ts',
      'src/app/(app)/assets/page.tsx',
    ]
    for (const relPath of adapters) {
      const source = readRepoFile(relPath)
      expect(source).not.toMatch(/from\s+['"]@\/lib\/db['"]/)
      expect(source).toMatch(/from\s+['"]@\/lib\/assets['"]/)
    }
  })

  it('keeps Announcements domain module isolated and Announcements routes/page thin', () => {
    const validationSource = readRepoFile('src/lib/announcements/validation.ts')
    expect(validationSource).not.toMatch(/@\/lib\/db/)
    expect(validationSource).not.toMatch(/@prisma\/client/)
    expect(validationSource).not.toMatch(/@\/lib\/api-auth/)
    expect(validationSource).not.toMatch(/from\s+['"]@\/lib\/validation['"]/)
    expect(validationSource).not.toMatch(
      /@\/lib\/(?:attendance|calendar|payroll|settlement|institute|leave|training|assets)/
    )

    for (const relPath of [
      'src/lib/announcements/queries.ts',
      'src/lib/announcements/service.ts',
    ]) {
      const source = readRepoFile(relPath)
      expect(source).not.toMatch(
        /@\/lib\/(?:attendance|calendar|payroll|settlement|institute|leave|training|assets)/
      )
    }

    const adapters = [
      'src/app/api/announcements/route.ts',
      'src/app/api/announcements/[id]/route.ts',
      'src/app/api/announcements/[id]/archive/route.ts',
      'src/app/(app)/announcements/page.tsx',
    ]
    for (const relPath of adapters) {
      const source = readRepoFile(relPath)
      expect(source).not.toMatch(/from\s+['"]@\/lib\/db['"]/)
      expect(source).toMatch(/from\s+['"]@\/lib\/announcements['"]/)
    }

    const dashboardSource = readRepoFile('src/app/(app)/dashboard/page.tsx')
    expect(dashboardSource).toMatch(/from\s+['"]@\/lib\/announcements['"]/)
    expect(dashboardSource).not.toMatch(/\bdb\.announcement\b/)
  })
})
