import { test, expect } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { generateInvitationToken } from '../src/lib/employees/activation'

const VIEWPORTS = [
  { name: '1440px', width: 1440, height: 900 },
  { name: '390px', width: 390, height: 844 },
] as const

for (const vp of VIEWPORTS) {
  test.describe(`E02B Final Verification (${vp.name})`, () => {
    const suffix = `${vp.width}${Date.now().toString().slice(-5)}`
    const email = `e02bf.e2e.${suffix}@unihr.test`
    const caEmail = `e02bf.ca.${suffix}@unihr.test`
    const directEmail = `e02bf.dir.${suffix}@unihr.test`
    const rejectEmail = `e02bf.rej.${suffix}@unihr.test`
    const newPassword = 'OnboardedPass123!'

    const userId = `e02bf_u_${suffix}`
    const empId = `e02bf_e_${suffix}`
    const caUserId = `e02bf_cu_${suffix}`
    const caEmpId = `e02bf_ce_${suffix}`
    const dirUserId = `e02bf_du_${suffix}`
    const dirEmpId = `e02bf_de_${suffix}`
    const rejUserId = `e02bf_ru_${suffix}`
    const rejEmpId = `e02bf_re_${suffix}`

    const empCode = `E2BF-${suffix}`
    const caCode = `E2BC-${suffix}`
    const dirCode = `E2BD-${suffix}`
    const rejCode = `E2BR-${suffix}`

    const { rawToken, tokenHash } = generateInvitationToken()
    const { rawToken: expiredToken, tokenHash: expiredHash } = generateInvitationToken()
    const { rawToken: revokedToken, tokenHash: revokedHash } = generateInvitationToken()
    const seededExpiredId = `e02bf_inv_exp_${suffix}`
    const seededRevokedId = `e02bf_inv_rev_${suffix}`
    const seededInvitationIds = [seededExpiredId, seededRevokedId]

    test.beforeAll(async () => {
      const dbUrl = process.env.TEST_DATABASE_URL?.trim()
      if (!dbUrl) throw new Error('TEST_DATABASE_URL is required')
      const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
      try {
        const hrUser = await prisma.user.findUnique({ where: { email: 'hr.alpha@unihr.test' } })
        const hrScope = hrUser
          ? await prisma.userCompanyScope.findFirst({ where: { userId: hrUser.id } })
          : null
        const comp = hrScope
          ? await prisma.company.findUnique({ where: { id: hrScope.companyId } })
          : await prisma.company.findFirst({ orderBy: { createdAt: 'asc' } })
        const admin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', isActive: true } })
        if (!comp || !admin) throw new Error('Missing seeded company or superadmin in unihr_test')

        await prisma.user.createMany({
          data: [
            { id: userId, email, name: `E02BF HR ${suffix}`, role: 'EMPLOYEE', passwordHash: '', isActive: false },
            { id: caUserId, email: caEmail, name: `E02BF CA ${suffix}`, role: 'EMPLOYEE', passwordHash: '', isActive: false },
            { id: dirUserId, email: directEmail, name: `E02BF Dir ${suffix}`, role: 'EMPLOYEE', passwordHash: '', isActive: false },
            { id: rejUserId, email: rejectEmail, name: `E02BF Rej ${suffix}`, role: 'EMPLOYEE', passwordHash: '', isActive: false },
          ],
        })
        await prisma.employee.createMany({
          data: [
            { id: empId, userId, employeeCode: empCode, designation: 'Onboarding Tester', status: 'ACTIVE' },
            { id: caEmpId, userId: caUserId, employeeCode: caCode, designation: 'CA Tester', status: 'ACTIVE' },
            { id: dirEmpId, userId: dirUserId, employeeCode: dirCode, designation: 'Direct Tester', status: 'ACTIVE' },
            { id: rejEmpId, userId: rejUserId, employeeCode: rejCode, designation: 'Reject Tester', status: 'ACTIVE' },
          ],
        })
        await prisma.employeeCompanyAssignment.createMany({
          data: [
            { employeeId: empId, companyId: comp.id, isPrimary: true },
            { employeeId: caEmpId, companyId: comp.id, isPrimary: true },
            { employeeId: dirEmpId, companyId: comp.id, isPrimary: true },
            { employeeId: rejEmpId, companyId: comp.id, isPrimary: true },
          ],
        })
        await prisma.employeeActivationInvitation.createMany({
          data: [
            {
              id: seededExpiredId,
              employeeId: empId,
              userId,
              companyId: comp.id,
              email,
              tokenHash: expiredHash,
              status: 'EXPIRED',
              createdById: admin.id,
              expiresAt: new Date(Date.now() - 3600_000),
            },
            {
              id: seededRevokedId,
              employeeId: empId,
              userId,
              companyId: comp.id,
              email,
              tokenHash: revokedHash,
              status: 'REVOKED',
              createdById: admin.id,
              expiresAt: new Date(Date.now() + 3600_000),
              revokedAt: new Date(),
              revokedById: admin.id,
            },
          ],
        })
      } finally {
        await prisma.$disconnect()
      }
    })

    test.afterAll(async () => {
      const dbUrl = process.env.TEST_DATABASE_URL?.trim()
      if (!dbUrl) return
      const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
      try {
        const uids = [userId, caUserId, dirUserId, rejUserId]
        const eids = [empId, caEmpId, dirEmpId, rejEmpId]
        await prisma.notification.deleteMany({ where: { userId: { in: uids } } })
        await prisma.auditLog.deleteMany({ where: { userId: { in: uids } } })
        await prisma.employeeActivationInvitation.deleteMany({ where: { employeeId: { in: eids } } })
        await prisma.employeeActivationRequest.deleteMany({ where: { employeeId: { in: eids } } })
        await prisma.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: eids } } })
        await prisma.employee.deleteMany({ where: { id: { in: eids } } })
        await prisma.user.deleteMany({ where: { id: { in: uids } } })
      } finally {
        await prisma.$disconnect()
      }
    })

    test(`full Flow A + B drawers, resend/revoke persistence, and /activate at ${vp.name}`, async ({ browser }) => {
      test.setTimeout(120_000)
      const hrCtx = await browser.newContext({ storageState: '.playwright/auth/hr-primary.json' })
      const caCtx = await browser.newContext({ storageState: '.playwright/auth/cadmin.json' })
      const saCtx = await browser.newContext({ storageState: '.playwright/auth/superadmin.json' })
      const anonCtx = await browser.newContext()
      const hrPage = await hrCtx.newPage()
      const caPage = await caCtx.newPage()
      const saPage = await saCtx.newPage()
      const anonPage = await anonCtx.newPage()
      const errors: string[] = []

      for (const p of [hrPage, caPage, saPage, anonPage]) {
        await p.setViewportSize({ width: vp.width, height: vp.height })
        p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
        p.on('pageerror', (e) => errors.push(e.message))
      }

      const checkNoOverflow = async (p: typeof hrPage) => {
        expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      }

      try {
        // 1. HR submits two requests
        await hrPage.goto('/employees/activation-requests', { waitUntil: 'networkidle' })
        await checkNoOverflow(hrPage)
        for (const code of [empCode, rejCode]) {
          await hrPage.getByRole('button', { name: 'New Request' }).click()
          const dlg = hrPage.getByRole('dialog', { name: 'Request Account Activation' })
          await dlg.getByLabel('Employee').click()
          await hrPage.getByRole('option', { name: new RegExp(code) }).click()
          await dlg.getByRole('button', { name: 'Submit for Review' }).click()
          await expect(dlg).toHaveCount(0)
        }

        // 2. Company Admin submits scoped request
        await caPage.goto('/employees/activation-requests', { waitUntil: 'networkidle' })
        await checkNoOverflow(caPage)
        await caPage.getByRole('button', { name: 'New Request' }).click()
        const caDlg = caPage.getByRole('dialog', { name: 'Request Account Activation' })
        await caDlg.getByLabel('Employee').click()
        await caPage.getByRole('option', { name: new RegExp(caCode) }).click()
        await caDlg.getByRole('button', { name: 'Submit for Review' }).click()
        await expect(caDlg).toHaveCount(0)

        // 3. Super Admin checks empty Return reason, then returns
        await saPage.goto(`/employees/activation-requests?q=${empCode}`, { waitUntil: 'networkidle' })
        await checkNoOverflow(saPage)
        await saPage.getByRole('button', { name: 'Review' }).first().click()
        const retDlg = saPage.getByRole('dialog')
        await retDlg.getByRole('button', { name: 'Return' }).click()
        await expect(retDlg.getByRole('alert')).toContainText(/reason/i)
        await retDlg.getByLabel(/Decision Reason/i).fill('Confirm joining date')
        await retDlg.getByRole('button', { name: 'Return' }).click()
        await expect(retDlg).toHaveCount(0)

        // 4. HR corrects & resubmits
        await hrPage.goto(`/employees/activation-requests?q=${empCode}`, { waitUntil: 'networkidle' })
        await hrPage.getByRole('button', { name: 'Details' }).first().click()
        const editDlg = hrPage.getByRole('dialog')
        await editDlg.getByLabel('Request Notes').fill('Joining date confirmed')
        await editDlg.getByRole('button', { name: 'Submit for Review' }).click()
        await expect(editDlg).toHaveCount(0)

        // 5. Super Admin approves, resends, and revokes WITHOUT forced goto/reload between actions
        await saPage.goto(`/employees/activation-requests?q=${empCode}`, { waitUntil: 'networkidle' })
        await saPage.getByRole('button', { name: 'Review' }).first().click()
        const [approveRes] = await Promise.all([
          saPage.waitForResponse(
            (r) => /\/api\/activation-requests\/[^/]+$/.test(r.url()) && r.request().method() === 'PATCH'
          ),
          saPage.getByRole('dialog').getByRole('button', { name: /Approve & Invite/i }).click(),
        ])
        expect(approveRes.status()).toBe(200)
        const approveJson = (await approveRes.json()) as { ok?: boolean; data?: { invitation?: { id?: string } } }
        const approvalInvitationId = approveJson.data?.invitation?.id
        expect(approvalInvitationId).toBeTruthy()
        await expect(saPage.getByRole('dialog')).toHaveCount(0)

        // Immediately open Details (no goto/reload) -> Resend Invitation
        await saPage.getByRole('button', { name: 'Details' }).first().click()
        const [resendRes] = await Promise.all([
          saPage.waitForResponse(
            (r) => /\/api\/activation-invitations$/.test(r.url()) && r.request().method() === 'POST'
          ),
          saPage.getByRole('dialog').getByRole('button', { name: /Resend Invitation/i }).click(),
        ])
        expect(resendRes.status()).toBe(201)
        const resendJson = (await resendRes.json()) as { ok?: boolean; data?: { id?: string } }
        const replacementInvitationId = resendJson.data?.id
        expect(replacementInvitationId).toBeTruthy()
        expect(replacementInvitationId).not.toBe(approvalInvitationId)
        await expect(saPage.getByRole('dialog')).toHaveCount(0)

        // Immediately open Details (no goto/reload) -> Revoke Invitation (must target replacement ID, not stale approval ID)
        await saPage.getByRole('button', { name: 'Details' }).first().click()
        const [revokeRes] = await Promise.all([
          saPage.waitForResponse(
            (r) => /\/api\/activation-invitations\/[^/]+\/revoke$/.test(r.url()) && r.request().method() === 'POST'
          ),
          saPage.getByRole('dialog').getByRole('button', { name: /Revoke Invitation/i }).click(),
        ])
        expect(revokeRes.url()).toContain(`/api/activation-invitations/${replacementInvitationId}/revoke`)
        expect(revokeRes.status()).toBe(200)
        await expect(saPage.getByRole('dialog')).toHaveCount(0)

        // 6. Super Admin checks empty Reject reason, then rejects
        await saPage.goto(`/employees/activation-requests?q=${rejCode}`, { waitUntil: 'networkidle' })
        await saPage.getByRole('button', { name: 'Review' }).first().click()
        const rejDlg = saPage.getByRole('dialog')
        await rejDlg.getByRole('button', { name: 'Reject' }).click()
        await expect(rejDlg.getByRole('alert')).toContainText(/reason/i)
        await rejDlg.getByLabel(/Decision Reason/i).fill('Duplicate hire record')
        await rejDlg.getByRole('button', { name: 'Reject' }).click()
        await expect(rejDlg).toHaveCount(0)

        // 7. Super Admin Direct Invite drawer end-to-end
        await saPage.getByRole('button', { name: 'Direct Invite' }).click()
        const dirDlg = saPage.getByRole('dialog', { name: 'Send Direct Invitation' })
        await dirDlg.getByLabel('Employee').click()
        await saPage.getByRole('option', { name: new RegExp(dirCode) }).click()
        await dirDlg.getByRole('button', { name: 'Send Invitation' }).click()
        await expect(dirDlg).toHaveCount(0)

        // Verify persisted resend & revoke outcomes in DB
        const dbUrl = process.env.TEST_DATABASE_URL?.trim()
        if (dbUrl) {
          const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
          try {
            const approved = await prisma.employeeActivationRequest.findFirst({ where: { employeeId: empId } })
            const rejected = await prisma.employeeActivationRequest.findFirst({ where: { employeeId: rejEmpId } })
            const caReq = await prisma.employeeActivationRequest.findFirst({ where: { employeeId: caEmpId } })
            const dirInv = await prisma.employeeActivationInvitation.findFirst({ where: { employeeId: dirEmpId }, orderBy: { createdAt: 'desc' } })
            const workflowInvs = await prisma.employeeActivationInvitation.findMany({
              where: { employeeId: empId, id: { notIn: seededInvitationIds } },
              orderBy: { createdAt: 'desc' },
            })
            expect(approved?.status).toBe('APPROVED')
            expect(rejected?.status).toBe('REJECTED')
            expect(caReq?.status).toBe('PENDING')
            expect(dirInv?.status).toBe('SENT')
            // Exact approval & replacement invitations (excluding seeded EXPIRED/REVOKED rows)
            expect(workflowInvs.map((i) => i.id).sort()).toEqual(
              [approvalInvitationId as string, replacementInvitationId as string].sort()
            )
            const approvalInv = workflowInvs.find((i) => i.id === approvalInvitationId)
            const replacementInv = workflowInvs.find((i) => i.id === replacementInvitationId)
            expect(approvalInv?.status).toBe('REVOKED')
            expect(replacementInv?.status).toBe('REVOKED')
            // No live invitation remains for empId
            const liveInvs = await prisma.employeeActivationInvitation.findMany({
              where: {
                employeeId: empId,
                status: { in: ['PENDING', 'SENT', 'FAILED'] },
              },
            })
            expect(liveInvs).toEqual([])

            // Seed fresh valid token for final /activate check
            const comp = await prisma.employeeCompanyAssignment.findFirst({ where: { employeeId: empId } })
            const admin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN', isActive: true } })
            if (!comp || !admin) throw new Error('Missing assignment or admin')
            await prisma.employeeActivationInvitation.create({
              data: {
                employeeId: empId,
                userId,
                companyId: comp.companyId,
                email,
                tokenHash,
                status: 'SENT',
                createdById: admin.id,
                expiresAt: new Date(Date.now() + 3600_000),
              },
            })
          } finally {
            await prisma.$disconnect()
          }
        }

        // 8. Private /activate checks expired, revoked (refused on POST), and valid -> fresh login
        await anonPage.goto(`/activate?token=${expiredToken}`, { waitUntil: 'networkidle' })
        await checkNoOverflow(anonPage)
        await expect(anonPage.getByRole('alert').filter({ hasText: /expired/i })).toBeVisible()

        await anonPage.goto(`/activate?token=${revokedToken}`, { waitUntil: 'networkidle' })
        await expect(anonPage.getByRole('alert').filter({ hasText: /revoked/i })).toBeVisible()
        const revokedPost = await anonPage.request.post('/api/activate', {
          data: { token: revokedToken, newPassword: 'ShouldFailPassword1!' },
        })
        expect(revokedPost.status()).toBe(400)

        await anonPage.goto(`/activate?token=${rawToken}`, { waitUntil: 'networkidle' })
        await checkNoOverflow(anonPage)
        await expect(anonPage.getByText(empCode)).toBeVisible()
        await anonPage.locator('#activate-new-password').fill(newPassword)
        await anonPage.locator('#activate-confirm-password').fill(newPassword)
        await anonPage.getByRole('button', { name: /Set Password & Activate Account/i }).click()
        await expect(anonPage.getByRole('heading', { level: 1, name: 'Account activated' })).toBeVisible()

        await anonPage.getByRole('link', { name: /Continue to Sign In/i }).click()
        await anonPage.waitForURL(/\/login$/)
        await anonPage.locator('#email').fill(email)
        await anonPage.locator('#password').fill(newPassword)
        await anonPage.getByRole('button', { name: 'Sign in' }).click()
        await anonPage.waitForURL(/\/dashboard$/)

        expect(errors).toEqual([])
      } finally {
        await hrCtx.close()
        await caCtx.close()
        await saCtx.close()
        await anonCtx.close()
      }
    })
  })
}
