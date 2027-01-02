import { expect, test, type Page } from '@playwright/test'
import { createIsolatedRoleContext } from './role-auth'
import { Prisma, PrismaClient } from '@prisma/client'
import { resolveAndEnforceTestDbEnv } from './test-env'

const testDb = resolveAndEnforceTestDbEnv()
const prisma = new PrismaClient({ datasources: { db: { url: testDb.url } } })

async function assertNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement
    return doc.scrollWidth > window.innerWidth + 1
  })
  expect(overflow).toBe(false)
}

for (const viewport of [
  { name: '1440px', width: 1440, height: 900 },
  { name: '390px', width: 390, height: 844 },
]) {
  test.describe(`L02 + L03 + L04 Real Browser Workflows (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test(`executes L02 late marks, L03 approved cancel/reject, L04 carry-forward & encashment at ${viewport.name}`, async ({
      browser,
    }) => {
      test.setTimeout(120_000)

      const empUser = await prisma.user.findUnique({
        where: { email: 'employee@unihr.test' },
        include: { employee: { include: { assignments: { where: { isActive: true } } } } },
      })
      const empId = empUser!.employee!.id
      const compId = empUser!.employee!.assignments[0]!.companyId

      const suffix = `e2e_${viewport.width}_${Date.now().toString().slice(-5)}`
      const createdLeaveIds: string[] = []
      const createdAttendanceIds: string[] = []
      let customLtId = ''

      const empContext = await createIsolatedRoleContext(browser, 'employee', {
        viewport: { width: viewport.width, height: viewport.height },
      })
      const saContext = await createIsolatedRoleContext(browser, 'superadmin', {
        viewport: { width: viewport.width, height: viewport.height },
      })
      const empPage = await empContext.newPage()
      const saPage = await saContext.newPage()

      const consoleErrors: string[] = []
      empPage.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text())
      })
      saPage.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text())
      })

      try {
        // ===== 1. L02: Late-mark summary & authorized attendance correction =====
        const now = new Date()
        const y = now.getUTCFullYear()
        const m = now.getUTCMonth()
        for (const dayNum of [1, 2, 3]) {
          const dt = new Date(Date.UTC(y, m, dayNum, 0, 0, 0, 0))
          const existing = await prisma.attendance.findUnique({
            where: { employeeId_companyId_date: { employeeId: empId, companyId: compId, date: dt } },
          })
          if (!existing) {
            const att = await prisma.attendance.create({
              data: { employeeId: empId, companyId: compId, date: dt, status: 'LATE', lateMinutes: 15 },
            })
            createdAttendanceIds.push(att.id)
          }
        }

        if (createdAttendanceIds.length === 3) {
          await empPage.goto('/attendance', { waitUntil: 'domcontentloaded' })
          const banner = empPage.getByLabel('Monthly late mark summary')
          await expect(banner).toContainText('Late marks: 3')
          await expect(banner).toContainText('Half-day deductions: 1 (0.50 LOP)')
          await assertNoOverflow(empPage)

          // Authorized correction by Super Admin -> reloads employee summary to 2 late marks / 0.00 LOP
          const patchRes = await saPage.request.patch(`/api/attendance?id=${createdAttendanceIds[0]}`, {
            data: { status: 'PRESENT', note: `E2E fix ${suffix}` },
          })
          expect(patchRes.status()).toBe(200)

          const fixedRow = await prisma.attendance.findUnique({ where: { id: createdAttendanceIds[0] } })
          expect(fixedRow?.status).toBe('PRESENT')

          await empPage.reload({ waitUntil: 'domcontentloaded' })
          await expect(empPage.getByLabel('Monthly late mark summary')).toContainText('Late marks: 2')
          await expect(empPage.getByLabel('Monthly late mark summary')).toContainText(
            'Half-day deductions: 0 (0.00 LOP)'
          )
        }

        // ===== 2. L04 setup: Dedicated eligible leave type + balance in 2026 =====
        const customLt = await prisma.leaveType.create({
          data: {
            companyId: compId,
            name: `E2E Earn ${suffix}`,
            daysPerYear: 12,
            isUnpaid: false,
            isActive: true,
            isCarryForwardEligible: true,
            isEncashable: true,
          },
        })
        customLtId = customLt.id

        await prisma.leaveBalance.create({
          data: {
            employeeId: empId,
            leaveTypeId: customLtId,
            year: 2026,
            credited: new Prisma.Decimal('5.00'),
            used: new Prisma.Decimal('2.00'),
            carriedForward: new Prisma.Decimal('0.00'),
            encashed: new Prisma.Decimal('0.00'),
          },
        })

        // ===== 3. L03: Approved leave cancellation request + Approve & Reject =====
        const lApprove = await prisma.leaveRequest.create({
          data: {
            employeeId: empId,
            leaveTypeId: customLtId,
            startDate: new Date('2027-02-09T00:00:00.000Z'),
            endDate: new Date('2027-02-09T00:00:00.000Z'),
            deductibleDays: new Prisma.Decimal('1.00'),
            reason: `E2E AppCancel ${suffix}`,
            status: 'APPROVED',
          },
        })
        const lReject = await prisma.leaveRequest.create({
          data: {
            employeeId: empId,
            leaveTypeId: customLtId,
            startDate: new Date('2027-02-11T00:00:00.000Z'),
            endDate: new Date('2027-02-11T00:00:00.000Z'),
            deductibleDays: new Prisma.Decimal('1.00'),
            reason: `E2E RejCancel ${suffix}`,
            status: 'APPROVED',
          },
        })
        createdLeaveIds.push(lApprove.id, lReject.id)

        await empPage.goto('/leaves', { waitUntil: 'networkidle' })
        await assertNoOverflow(empPage)

        const approveCancelReason = `E2E approved cancel reason ${suffix}`
        const rejectCancelReason = `E2E reject cancel reason ${suffix}`

        // Request cancel on lApprove
        const row1 = empPage.locator('tr', { hasText: `E2E AppCancel ${suffix}` })
        await expect(row1).toBeVisible()
        await row1.getByRole('button', { name: 'Request Cancel' }).click()
        const cancelDialog1 = empPage.getByRole('dialog')
        await expect(cancelDialog1).toBeVisible()
        await cancelDialog1.getByLabel('Cancellation reason').fill(approveCancelReason)
        const [reqCancel1Res] = await Promise.all([
          empPage.waitForResponse(
            (r) =>
              r.url().includes(`/api/leaves/${lApprove.id}/cancel`) &&
              r.request().method() === 'POST'
          ),
          cancelDialog1.getByRole('button', { name: 'Confirm Cancellation' }).click(),
        ])
        expect(reqCancel1Res.status()).toBe(200)
        await expect(cancelDialog1).toBeHidden()
        await expect(empPage.locator('tr', { hasText: `E2E AppCancel ${suffix}` })).toContainText(
          'Cancel Pending'
        )

        // Request cancel on lReject
        const row2 = empPage.locator('tr', { hasText: `E2E RejCancel ${suffix}` })
        await expect(row2).toBeVisible()
        await row2.getByRole('button', { name: 'Request Cancel' }).click()
        const cancelDialog2 = empPage.getByRole('dialog')
        await expect(cancelDialog2).toBeVisible()
        await cancelDialog2.getByLabel('Cancellation reason').fill(rejectCancelReason)
        const [reqCancel2Res] = await Promise.all([
          empPage.waitForResponse(
            (r) =>
              r.url().includes(`/api/leaves/${lReject.id}/cancel`) &&
              r.request().method() === 'POST'
          ),
          cancelDialog2.getByRole('button', { name: 'Confirm Cancellation' }).click(),
        ])
        expect(reqCancel2Res.status()).toBe(200)
        await expect(cancelDialog2).toBeHidden()
        await expect(empPage.locator('tr', { hasText: `E2E RejCancel ${suffix}` })).toContainText(
          'Cancel Pending'
        )

        // Super Admin approves first cancellation and rejects second on /leaves/approvals
        await saPage.goto('/leaves/approvals', { waitUntil: 'networkidle' })
        await assertNoOverflow(saPage)

        const cancelApproveRow = saPage.locator('tr', { hasText: approveCancelReason })
        await expect(cancelApproveRow).toBeVisible()
        const [cancelApproveRes] = await Promise.all([
          saPage.waitForResponse(
            (r) =>
              r.url().includes(`/api/leaves/${lApprove.id}/cancel`) &&
              r.request().method() === 'PATCH'
          ),
          cancelApproveRow.getByRole('button', { name: 'Approve Cancel' }).click(),
        ])
        expect(cancelApproveRes.status()).toBe(200)
        await expect(cancelApproveRow).toBeHidden()

        const cancelRejectRow = saPage.locator('tr', { hasText: rejectCancelReason })
        await expect(cancelRejectRow).toBeVisible()
        const [cancelRejectRes] = await Promise.all([
          saPage.waitForResponse(
            (r) =>
              r.url().includes(`/api/leaves/${lReject.id}/cancel`) &&
              r.request().method() === 'PATCH'
          ),
          cancelRejectRow.getByRole('button', { name: 'Reject Cancel' }).click(),
        ])
        expect(cancelRejectRes.status()).toBe(200)
        await expect(cancelRejectRow).toBeHidden()

        const dbApp = await prisma.leaveRequest.findUnique({ where: { id: lApprove.id } })
        const dbRej = await prisma.leaveRequest.findUnique({ where: { id: lReject.id } })
        expect(dbApp?.status).toBe('CANCELLED')
        expect(dbRej?.status).toBe('APPROVED')
        expect(dbRej?.cancellationStatus).toBe('REJECTED_CANCEL')

        let bal = await prisma.leaveBalance.findUnique({
          where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: customLtId, year: 2026 } },
        })
        expect(bal?.used.toFixed(2)).toBe('1.00')

        // ===== 4. L04: Carry-forward execution & repeat protection =====
        await saPage.goto('/settings/leave-accrual', { waitUntil: 'networkidle' })
        await assertNoOverflow(saPage)

        const runCfBtn = saPage.getByRole('button', { name: 'Run Carry Forward' }).first()
        await expect(runCfBtn).toBeVisible()
        const [cfRes] = await Promise.all([
          saPage.waitForResponse(
            (r) =>
              new URL(r.url()).pathname === '/api/leave/carry-forward' &&
              r.request().method() === 'POST'
          ),
          runCfBtn.click(),
        ])
        expect(cfRes.status(), await cfRes.text()).toBe(200)
        await expect
          .poll(async () => {
            const b = await prisma.leaveBalance.findUnique({
              where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: customLtId, year: 2026 } },
            })
            return b?.carriedForward.toFixed(2)
          })
          .toBe('1.00')

        // Repeat click -> must NOT add duplicate carry-forward
        await runCfBtn.click()
        await saPage.waitForTimeout(500)
        bal = await prisma.leaveBalance.findUnique({
          where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: customLtId, year: 2026 } },
        })
        expect(bal?.carriedForward.toFixed(2)).toBe('1.00')

        // ===== 5. L04: Encashment request, approval & rejection =====
        await empPage.goto('/leaves', { waitUntil: 'networkidle' })
        const encashBtn = empPage.getByRole('button', { name: 'Request Encashment' })
        await expect(encashBtn).toBeVisible()
        await encashBtn.click()
        const encashDialog1 = empPage.getByRole('dialog')
        await expect(encashDialog1).toBeVisible()
        await encashDialog1.getByLabel('Leave type').click()
        await empPage.getByRole('option', { name: new RegExp(`E2E Earn ${suffix}`) }).click()
        await encashDialog1.getByLabel('Days to encash').fill('1')
        await encashDialog1.getByLabel('Reason').fill(`E2E Encash App ${suffix}`)
        const [encReq1Res] = await Promise.all([
          empPage.waitForResponse(
            (r) => r.url().includes('/api/leave/encashment') && r.request().method() === 'POST'
          ),
          encashDialog1.getByRole('button', { name: 'Submit Request' }).click(),
        ])
        expect(encReq1Res.status()).toBe(201)
        await expect(encashDialog1).toBeHidden()
        await expect(empPage.locator('tr', { hasText: `E2E Encash App ${suffix}` })).toContainText(
          'PENDING'
        )

        // Second encashment request to reject
        await expect(encashBtn).toBeVisible()
        await encashBtn.click()
        const encashDialog2 = empPage.getByRole('dialog')
        await expect(encashDialog2).toBeVisible()
        await encashDialog2.getByLabel('Leave type').click()
        // 5 earned - 1 used - 1 pending encashment. Carry-forward only reclassifies credit.
        await expect(empPage.getByRole('option', { name: new RegExp(`E2E Earn ${suffix}`) }))
          .toContainText('Available: 3.00')
        await empPage.getByRole('option', { name: new RegExp(`E2E Earn ${suffix}`) }).click()
        await encashDialog2.getByLabel('Days to encash').fill('1')
        await encashDialog2.getByLabel('Reason').fill(`E2E Encash Rej ${suffix}`)
        const [encReq2Res] = await Promise.all([
          empPage.waitForResponse(
            (r) => r.url().includes('/api/leave/encashment') && r.request().method() === 'POST'
          ),
          encashDialog2.getByRole('button', { name: 'Submit Request' }).click(),
        ])
        expect(encReq2Res.status()).toBe(201)
        await expect(encashDialog2).toBeHidden()
        await expect(empPage.locator('tr', { hasText: `E2E Encash Rej ${suffix}` })).toContainText(
          'PENDING'
        )

        await saPage.goto('/leaves/approvals', { waitUntil: 'networkidle' })
        const encAppRow = saPage.locator('tr', { hasText: `E2E Encash App ${suffix}` })
        await expect(encAppRow).toBeVisible()
        const [encAppRes] = await Promise.all([
          saPage.waitForResponse(
            (r) => r.url().includes('/api/leave/encashment/') && r.request().method() === 'PATCH'
          ),
          encAppRow.getByRole('button', { name: 'Approve' }).click(),
        ])
        expect(encAppRes.status()).toBe(200)
        await expect(encAppRow).toBeHidden()

        const encRejRow = saPage.locator('tr', { hasText: `E2E Encash Rej ${suffix}` })
        await expect(encRejRow).toBeVisible()
        const [encRejRes] = await Promise.all([
          saPage.waitForResponse(
            (r) => r.url().includes('/api/leave/encashment/') && r.request().method() === 'PATCH'
          ),
          encRejRow.getByRole('button', { name: 'Reject' }).click(),
        ])
        expect(encRejRes.status()).toBe(200)
        await expect(encRejRow).toBeHidden()

        bal = await prisma.leaveBalance.findUnique({
          where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: customLtId, year: 2026 } },
        })
        expect(bal?.encashed.toFixed(2)).toBe('1.00')

        const encRows = await prisma.leaveEncashmentRequest.findMany({
          where: { leaveTypeId: customLtId },
          orderBy: { createdAt: 'asc' },
        })
        expect(encRows.map((r) => r.status)).toEqual(['APPROVED', 'REJECTED'])
      } finally {
        if (createdLeaveIds.length > 0) {
          await prisma.auditLog.deleteMany({ where: { entityId: { in: createdLeaveIds } } })
          await prisma.leaveRequest.deleteMany({ where: { id: { in: createdLeaveIds } } })
        }
        if (customLtId) {
          await prisma.leaveAccrualLedger.deleteMany({ where: { leaveTypeId: customLtId } })
          await prisma.leaveEncashmentRequest.deleteMany({ where: { leaveTypeId: customLtId } })
          await prisma.leaveBalance.deleteMany({ where: { leaveTypeId: customLtId } })
          await prisma.leaveType.deleteMany({ where: { id: customLtId } })
        }
        if (createdAttendanceIds.length > 0) {
          await prisma.auditLog.deleteMany({ where: { entityId: { in: createdAttendanceIds } } })
          await prisma.attendance.deleteMany({ where: { id: { in: createdAttendanceIds } } })
        }
        await empContext.close()
        await saContext.close()
      }

      expect(consoleErrors).toEqual([])
    })
  })
}
