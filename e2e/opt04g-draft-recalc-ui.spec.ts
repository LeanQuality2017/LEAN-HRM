import { PrismaClient, Prisma } from '@prisma/client'
import { test, expect } from './fixtures'
import { createFreshRoleSession, deleteOwnedTestSessions } from './role-auth'
import { resolveAndEnforceTestDbEnv } from './test-env'

const testDb = resolveAndEnforceTestDbEnv()

function isIgnoredConsoleError(text: string): boolean {
  return text.includes('favicon') || text.includes('Failed to load resource: the server responded with a status of 404')
}

async function dismissOnboardingIfPresent(page: import('@playwright/test').Page) {
  const skip = page.getByRole('button', { name: /Skip|Close|Got it/i }).first()
  if (await skip.isVisible({ timeout: 1000 }).catch(() => false)) {
    await skip.click().catch(() => {})
  }
}

async function assertNoHorizontalOverflow(page: import('@playwright/test').Page, label: string) {
  const metrics = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollWidth,
    bodyScroll: document.body.scrollWidth,
    inner: window.innerWidth,
  }))
  expect(metrics.docScroll, `${label} document scrollWidth`).toBeLessThanOrEqual(metrics.inner)
  expect(metrics.bodyScroll, `${label} body scrollWidth`).toBeLessThanOrEqual(metrics.inner)
}

test.describe('OPT-04G: DRAFT Payroll Recalculate UI (1440px & 390px)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: testDb.url } } })
  const ownedSessionIds: string[] = []
  const suffix = `${Date.now().toString().slice(-6)}ui`
  const compId = `opt04g_co_${suffix}`
  const empUserId = `opt04g_eu_${suffix}`
  const empId = `opt04g_em_${suffix}`
  let draftRunId = ''
  let adjId = ''

  test.beforeAll(async () => {
    const dbInfo = (await prisma.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(dbInfo[0]?.db).toBe('unihr_test')
    expect(dbInfo[0]?.usr).toBe('unihr_tester')

    await prisma.company.create({
      data: {
        id: compId,
        name: `OPT04G Recalc Co ${suffix}`,
        code: `O4G${suffix.slice(-5).toUpperCase()}`,
        timezone: 'Asia/Kolkata',
        weeklyOffDays: [0],
      },
    })
    await prisma.companyPayRule.create({
      data: {
        companyId: compId,
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'BASIC',
        otMultiplier: new Prisma.Decimal('0.00'),
        timezone: 'Asia/Kolkata',
      },
    })
    await prisma.user.create({
      data: {
        id: empUserId,
        email: `opt04g_ui_${suffix}@unihr.test`,
        passwordHash: 'dummy',
        name: `OPT04G UI Emp ${suffix}`,
        role: 'EMPLOYEE',
        isActive: true,
      },
    })
    await prisma.employee.create({
      data: {
        id: empId,
        userId: empUserId,
        employeeCode: `O4GE_${suffix}`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: { create: { companyId: compId, isPrimary: true } },
        statutoryProfile: {
          create: { tdsRegime: 'NEW', pfApplicable: false, esiApplicable: false, ptState: '' },
        },
        salaryStructures: {
          create: {
            companyId: compId,
            effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
            components: {
              create: [
                { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('18000.00'), isTaxable: true, isStatutory: true },
                { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('7200.00'), isTaxable: true, isStatutory: false },
                { name: 'SPECIAL_ALLOWANCE', type: 'EARNING', amount: new Prisma.Decimal('4800.00'), isTaxable: true, isStatutory: false },
              ],
            },
          },
        },
      },
    })

    // Seed clean Nov 2026 attendance
    const attRows: Prisma.AttendanceCreateManyInput[] = []
    for (let d = 1; d <= 30; d++) {
      const dt = new Date(Date.UTC(2026, 10, d, 0, 0, 0, 0))
      attRows.push({
        employeeId: empId,
        companyId: compId,
        date: dt,
        status: dt.getUTCDay() === 0 ? 'WEEKOFF' : 'PRESENT',
        isLop: false,
        source: 'MANUAL',
      })
    }
    await prisma.attendance.createMany({ data: attRows })

    const saUser = await prisma.user.findUniqueOrThrow({ where: { email: 'superadmin@unihr.test' }, select: { id: true } })
    const run = await prisma.payrollRun.create({
      data: {
        companyId: compId,
        month: 11,
        year: 2026,
        status: 'DRAFT',
        runById: saUser.id,
        preparedById: saUser.id,
        totalGross: new Prisma.Decimal('30000.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('30000.00'),
      },
    })
    draftRunId = run.id
    await prisma.payrollLine.create({
      data: {
        runId: run.id,
        employeeId: empId,
        gross: new Prisma.Decimal('30000.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        tds: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('30000.00'),
        daysPaid: new Prisma.Decimal('30.00'),
        lopDays: new Prisma.Decimal('0.00'),
      },
    })

    // Pending adjustment of +2500.50 -> recalculating draft should refresh Net to ₹32,500.50
    const adj = await prisma.payrollAdjustment.create({
      data: {
        companyId: compId,
        employeeId: empId,
        type: 'ADDITION',
        amount: new Prisma.Decimal('2500.50'),
        reason: 'UI recalc verification bonus',
        status: 'PENDING',
        targetMonth: 11,
        targetYear: 2026,
      },
    })
    adjId = adj.id
  })

  test.afterAll(async () => {
    await deleteOwnedTestSessions(ownedSessionIds)
    await prisma.auditLog.deleteMany({ where: { entityId: draftRunId } })
    await prisma.payrollAdjustment.deleteMany({ where: { companyId: compId } })
    await prisma.attendanceSummary.deleteMany({ where: { companyId: compId } })
    await prisma.attendance.deleteMany({ where: { companyId: compId } })
    await prisma.payrollLine.deleteMany({ where: { run: { companyId: compId } } })
    await prisma.payroll.deleteMany({ where: { employeeId: empId } })
    await prisma.payrollRun.deleteMany({ where: { companyId: compId } })
    await prisma.salaryComponent.deleteMany({ where: { structure: { employeeId: empId } } })
    await prisma.salaryStructure.deleteMany({ where: { employeeId: empId } })
    await prisma.statutoryProfile.deleteMany({ where: { employeeId: empId } })
    await prisma.employeeCompanyAssignment.deleteMany({ where: { companyId: compId } })
    await prisma.employee.deleteMany({ where: { id: empId } })
    await prisma.user.deleteMany({ where: { id: empUserId } })
    await prisma.companyPayRule.deleteMany({ where: { companyId: compId } })
    await prisma.company.deleteMany({ where: { id: compId } })
    await prisma.$disconnect()
  })

  test('SUPER_ADMIN sees Recalculate on DRAFT only, confirms recalculation, refreshes totals cleanly at 1440px and 390px', async ({
    browser,
    baseURL,
  }) => {
    const resolvedBase = baseURL || 'http://localhost:3001'
    const session = await createFreshRoleSession(resolvedBase, 'superadmin')
    if (session.sessionId) ownedSessionIds.push(session.sessionId)
    const context = await browser.newContext({
      storageState: session.storageState,
      viewport: { width: 1440, height: 900 },
    })
    const page = await context.newPage()
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !isIgnoredConsoleError(msg.text())) {
        consoleErrors.push(msg.text())
      }
    })

    try {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/payroll', { waitUntil: 'networkidle' })
      await dismissOnboardingIfPresent(page)
      await assertNoHorizontalOverflow(page, 'payroll-1440-before')

      const runCard = page.locator('[class*="rounded"]', { hasText: `OPT04G Recalc Co ${suffix}` }).first()
      await expect(runCard).toBeVisible()
      await expect(runCard.getByRole('button', { name: 'Recalculate' })).toBeVisible()

      // Click Recalculate -> confirmation dialog -> Confirm Recalculate
      await runCard.getByRole('button', { name: 'Recalculate' }).click()
      const dialog = page.getByRole('dialog', { name: 'Recalculate Draft Payroll' })
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: 'Confirm Recalculate' }).click()

      await expect(page.getByText('Draft payroll recalculated').first()).toBeVisible({ timeout: 15_000 })
      await expect(runCard).toContainText('32,500.50', { timeout: 15_000 })

      // Verify DB state updated and adjustment claimed exactly once
      const updatedAdj = await prisma.payrollAdjustment.findUniqueOrThrow({ where: { id: adjId } })
      expect(updatedAdj.status).toBe('APPLIED')
      expect(updatedAdj.appliedRunId).toBe(draftRunId)

      // 390px mobile viewport check — no horizontal overflow
      await page.setViewportSize({ width: 390, height: 844 })
      await page.reload({ waitUntil: 'networkidle' })
      await dismissOnboardingIfPresent(page)
      await assertNoHorizontalOverflow(page, 'payroll-390-after')

      // Transition run to LOCKED in DB -> verify Recalculate button disappears
      await prisma.payrollRun.update({ where: { id: draftRunId }, data: { status: 'LOCKED', lockedAt: new Date() } })
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.reload({ waitUntil: 'networkidle' })
      await dismissOnboardingIfPresent(page)
      const lockedCard = page.locator('[class*="rounded"]', { hasText: `OPT04G Recalc Co ${suffix}` }).first()
      await expect(lockedCard).toBeVisible()
      await expect(lockedCard.getByRole('button', { name: 'Recalculate' })).toHaveCount(0)

      expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join(' | ')}`).toHaveLength(0)
    } finally {
      await context.close()
    }
  })
})
