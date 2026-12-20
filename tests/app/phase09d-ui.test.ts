import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')
}

describe('Phase 09D UI and accessibility regressions', () => {
  it('removes the user zoom cap from root layout viewport without changing branding', () => {
    const layout = readRepoFile('src/app/layout.tsx')
    expect(layout).not.toMatch(/maximumScale\s*:/)
    expect(layout).toContain('initialScale: 1')
    expect(layout).toContain('title: "LEAN CUBE"')
  })

  it('restricts fee UI controls to ADMIN_ROLES, removes refund entry paths, and shows full aggregates and export range', () => {
    const feesPage = readRepoFile('src/app/(app)/institute/fees/page.tsx')
    const feesActions = readRepoFile('src/app/(app)/institute/fees/actions.tsx')

    expect(feesPage).toContain('const canRecord = ADMIN_ROLES.includes(role)')
    expect(feesPage).not.toContain('RefundButton')
    expect(feesPage).toContain('db.feePayment.count(')
    expect(feesPage).toContain('db.feePayment.groupBy(')
    expect(feesPage).toContain('Export range:')
    expect(feesPage).toContain('formatShownOfTotal(')
    expect(feesPage).toContain('role="region"')
    expect(feesPage).toContain('tabIndex={0}')

    expect(feesActions).not.toContain('RefundButton')
    expect(feesActions).not.toContain('/api/fees/refund')
  })

  it('uses scoped DB aggregates and truthful labels on placements and assessments pages', () => {
    const placements = readRepoFile('src/app/(app)/institute/placements/page.tsx')
    expect(placements).toContain('db.placement.count(')
    expect(placements).toContain('db.placement.aggregate(')
    expect(placements).toContain('formatShownOfTotal(')

    const assessments = readRepoFile('src/app/(app)/institute/assessments/page.tsx')
    expect(assessments).toContain('db.assessment.count(')
    expect(assessments).toContain('formatShownOfTotal(')
  })

  it('implements keyboard tabs, focus, selection state, and 320px wrap safety in salary structures', () => {
    const client = readRepoFile(
      'src/app/(app)/settings/payroll/salary-structures/salary-directory-client.tsx'
    )
    expect(client).toContain("e.key === 'ArrowRight'")
    expect(client).toContain("e.key === 'ArrowLeft'")
    expect(client).toContain("e.key === 'Home'")
    expect(client).toContain("e.key === 'End'")
    expect(client).toContain('tabIndex={isActive ? 0 : -1}')
    expect(client).toContain('aria-controls="saldir-panel"')
    expect(client).toContain('role="tabpanel"')
    expect(client).toContain('saldir-tab-')
    expect(client).toContain('w-full min-w-0 max-w-full')
  })
})
