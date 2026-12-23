import { test, expect, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { resolveAndEnforceTestDbEnv } from './test-env'
import { hashPassword } from '../src/lib/password'
import { todayISO } from '../src/lib/constants'

const VIEWPORTS = [
  { name: '1440px', width: 1440, height: 900 },
  { name: '390px', width: 390, height: 844 },
] as const

const TEST_PW = 'UniHR@2026'

async function login(page: Page, email: string, password: string) {
  await page.goto('/login', { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60000 })
}

test.describe('E03 employment management, masters, hierarchy & manual probation (1440px & 390px)', () => {
  const dbUrl = resolveAndEnforceTestDbEnv().url
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `e03_${Date.now().toString().slice(-6)}`
  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []
  const createdDeptIds: string[] = []
  const createdDesigIds: string[] = []
  const createdLocIds: string[] = []

  let companyId = ''
  let companyCode = ''
  let companyName = ''
  let secondCompanyId = ''
  let secondCompanyCode = ''
  let secondCompanyName = ''
  let saEmail = ''
  let empId = ''
  let mgrEmpCode = ''
  let mgrAId = ''
  let mgrAName = ''
  let mgrBId = ''
  let mgrBName = ''
  let peerAId = ''
  let peerACode = ''
  let hrAEmail = ''
  let caAEmail = ''
  let hrBEmail = ''

  test.beforeAll(async () => {
    const companies = await prisma.company.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      take: 2,
    })
    if (companies.length < 2) throw new Error('Need at least 2 active companies in unihr_test')
    companyId = companies[0].id
    companyCode = companies[0].code
    companyName = companies[0].name
    secondCompanyId = companies[1].id
    secondCompanyCode = companies[1].code
    secondCompanyName = companies[1].name

    const pwHash = hashPassword(TEST_PW)
    saEmail = `sa_${suffix}@test.local`
    const sa = await prisma.user.create({
      data: {
        email: saEmail,
        name: 'SA E03 Browser',
        passwordHash: pwHash,
        role: 'SUPER_ADMIN',
        isActive: true,
        mustChangePassword: false,
      },
    })
    createdUserIds.push(sa.id)

    const mgrUser = await prisma.user.create({
      data: {
        email: `mgr_${suffix}@test.local`,
        name: 'Kavita Manager',
        passwordHash: pwHash,
        role: 'EMPLOYEE',
        isActive: true,
        mustChangePassword: false,
      },
    })
    createdUserIds.push(mgrUser.id)
    mgrAName = 'Kavita Manager'
    mgrEmpCode = `MGR${suffix}`.toUpperCase()
    const mgr = await prisma.employee.create({
      data: {
        userId: mgrUser.id,
        employeeCode: mgrEmpCode,
        designation: 'Senior Manager',
        joinedAt: new Date('2024-01-15T00:00:00.000Z'),
        assignments: { create: { companyId, isPrimary: true, isActive: true } },
      },
    })
    mgrAId = mgr.id
    createdEmployeeIds.push(mgr.id)

    const peerUser = await prisma.user.create({
      data: {
        email: `peer_${suffix}@test.local`,
        name: 'Anil Deshmukh',
        passwordHash: pwHash,
        role: 'COMPANY_ADMIN',
        isActive: true,
        mustChangePassword: false,
        companyScopes: { create: { companyId } },
      },
    })
    createdUserIds.push(peerUser.id)
    peerACode = `PEER${suffix}`.toUpperCase()
    const peer = await prisma.employee.create({
      data: {
        userId: peerUser.id,
        employeeCode: peerACode,
        designation: 'Head of Operations',
        joinedAt: new Date('2023-06-01T00:00:00.000Z'),
        assignments: { create: { companyId, isPrimary: true, isActive: true } },
      },
    })
    peerAId = peer.id
    createdEmployeeIds.push(peer.id)

    const mgrBUser = await prisma.user.create({
      data: {
        email: `mgrb_${suffix}@test.local`,
        name: 'Priya Nair',
        passwordHash: pwHash,
        role: 'EMPLOYEE',
        isActive: true,
        mustChangePassword: false,
      },
    })
    createdUserIds.push(mgrBUser.id)
    mgrBName = 'Priya Nair'
    const mgrB = await prisma.employee.create({
      data: {
        userId: mgrBUser.id,
        employeeCode: `MGRB${suffix}`.toUpperCase(),
        designation: 'Delivery Manager',
        joinedAt: new Date('2024-02-01T00:00:00.000Z'),
        assignments: { create: { companyId: secondCompanyId, isPrimary: true, isActive: true } },
      },
    })
    mgrBId = mgrB.id
    createdEmployeeIds.push(mgrB.id)

    hrAEmail = `hra_${suffix}@test.local`
    const hrA = await prisma.user.create({
      data: {
        email: hrAEmail,
        name: 'HR A E03',
        passwordHash: pwHash,
        role: 'HR',
        isActive: true,
        mustChangePassword: false,
        companyScopes: { create: { companyId } },
      },
    })
    createdUserIds.push(hrA.id)

    caAEmail = `caa_${suffix}@test.local`
    const caA = await prisma.user.create({
      data: {
        email: caAEmail,
        name: 'Company Admin A E03',
        passwordHash: pwHash,
        role: 'COMPANY_ADMIN',
        isActive: true,
        mustChangePassword: false,
        companyScopes: { create: { companyId } },
      },
    })
    createdUserIds.push(caA.id)

    hrBEmail = `hrb_${suffix}@test.local`
    const hrB = await prisma.user.create({
      data: {
        email: hrBEmail,
        name: 'HR B E03',
        passwordHash: pwHash,
        role: 'HR',
        isActive: true,
        mustChangePassword: false,
        companyScopes: { create: { companyId: secondCompanyId } },
      },
    })
    createdUserIds.push(hrB.id)

    const empUser = await prisma.user.create({
      data: {
        email: `emp_${suffix}@test.local`,
        name: 'Rohan Kulkarni',
        passwordHash: pwHash,
        role: 'EMPLOYEE',
        isActive: true,
        mustChangePassword: false,
      },
    })
    createdUserIds.push(empUser.id)
    const emp = await prisma.employee.create({
      data: {
        userId: empUser.id,
        employeeCode: `EMP${suffix}`.toUpperCase(),
        designation: 'Executive',
        joinedAt: new Date('2025-02-01T00:00:00.000Z'),
        assignments: { create: { companyId, isPrimary: true, isActive: true } },
      },
    })
    empId = emp.id
    createdEmployeeIds.push(emp.id)
  })

  test.afterAll(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    })
    await prisma.probationActionRequest.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.employmentChangeRecord.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.employeeProbationHistory.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await prisma.department.deleteMany({ where: { id: { in: createdDeptIds } } })
    await prisma.designation.deleteMany({ where: { id: { in: createdDesigIds } } })
    await prisma.officeLocation.deleteMany({ where: { id: { in: createdLocIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.$disconnect()
  })

  async function createFixtureEmployee(opts: {
    tag: string
    includeSecondCompany?: boolean
    primaryManagerId?: string | null
    secondaryManagerId?: string | null
    designation?: string
    secondaryDesignation?: string
  }) {
    const tagUpper = opts.tag.toUpperCase()
    const email = `${opts.tag.toLowerCase()}_${suffix}@test.local`
    const user = await prisma.user.create({
      data: {
        email,
        name: `Fixture ${opts.tag}`,
        passwordHash: hashPassword(TEST_PW),
        role: 'EMPLOYEE',
        isActive: true,
        mustChangePassword: false,
      },
    })
    createdUserIds.push(user.id)
    const employeeCode = `${tagUpper}${suffix}`.toUpperCase()
    const primaryDesignation = opts.designation ?? 'Executive'
    const secondaryDesignation = opts.secondaryDesignation ?? 'Analyst'
    const emp = await prisma.employee.create({
      data: {
        userId: user.id,
        employeeCode,
        designation: primaryDesignation,
        managerId: opts.primaryManagerId ?? null,
        groupJoinedAt: new Date('2024-06-01T00:00:00.000Z'),
        joinedAt: new Date('2025-03-01T00:00:00.000Z'),
        assignments: {
          create: [
            {
              companyId,
              isPrimary: true,
              isActive: true,
              designation: primaryDesignation,
              managerId: opts.primaryManagerId ?? null,
              joinedAt: new Date('2025-03-01T00:00:00.000Z'),
              workMode: 'WORK_FROM_OFFICE',
            },
            ...(opts.includeSecondCompany
              ? [
                  {
                    companyId: secondCompanyId,
                    isPrimary: false,
                    isActive: true,
                    designation: secondaryDesignation,
                    managerId: opts.secondaryManagerId ?? null,
                    joinedAt: new Date('2025-04-01T00:00:00.000Z'),
                    workMode: 'WORK_FROM_OFFICE',
                  },
                ]
              : []),
          ],
        },
      },
    })
    createdEmployeeIds.push(emp.id)
    return { id: emp.id, userId: user.id, email, employeeCode, name: `Fixture ${opts.tag}` }
  }

  for (const vp of VIEWPORTS) {
    test(`masters CRUD, employment tab, manager selection, manual probation & history at ${vp.name}`, async ({
      page,
    }) => {
      test.setTimeout(150_000)
      await page.setViewportSize({ width: vp.width, height: vp.height })
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })

      const tag = `${vp.width}${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`

      await login(page, saEmail, TEST_PW)

      // 1. Employment Masters CRUD (/settings/employment)
      await page.goto('/settings/employment')
      await page.getByRole('button', { name: 'Add Department' }).click()
      const deptName = `Operations ${tag}`
      await page.getByLabel('Name *').fill(deptName)
      await page.getByRole('button', { name: 'Create Department' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })
      await expect(page.getByText(deptName)).toBeVisible({ timeout: 10000 })

      const createdDept = await prisma.department.findFirst({ where: { companyId, name: deptName } })
      if (createdDept) createdDeptIds.push(createdDept.id)

      // Department edit, deactivate, reactivate
      await page.getByRole('button', { name: `Edit ${deptName}` }).click()
      await page.getByLabel('Code (optional)').fill(`OPS${vp.width}`)
      await page.getByRole('button', { name: 'Save Changes' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })
      await expect(page.getByText(`OPS${vp.width}`).first()).toBeVisible({ timeout: 10000 })
      const deptRow = page.getByRole('row').filter({ hasText: deptName })
      await page.getByRole('button', { name: `Deactivate ${deptName}` }).click()
      await expect(deptRow.getByText('Inactive', { exact: true })).toBeVisible({ timeout: 10000 })
      await page.getByRole('button', { name: `Activate ${deptName}` }).click()
      await expect(deptRow.getByText('Active', { exact: true })).toBeVisible({ timeout: 10000 })

      // Keyboard tab switch: Departments -> Designations -> Departments -> Designations
      await page.getByRole('tab', { name: 'Departments' }).focus()
      await page.keyboard.press('ArrowRight')
      await expect(page.getByRole('tab', { name: 'Designations' })).toHaveAttribute('aria-selected', 'true')
      await page.getByRole('tab', { name: 'Designations' }).focus()
      await page.keyboard.press('ArrowLeft')
      await expect(page.getByRole('tab', { name: 'Departments' })).toHaveAttribute('aria-selected', 'true')
      await page.getByRole('tab', { name: 'Departments' }).focus()
      await page.keyboard.press('ArrowRight')
      await expect(page.getByRole('tab', { name: 'Designations' })).toHaveAttribute('aria-selected', 'true')

      const desigName = `Senior Executive ${tag}`
      await page.getByRole('button', { name: 'Add Designation' }).click()
      await page.getByLabel('Name *').fill(desigName)
      await page.getByRole('button', { name: 'Create Designation' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })
      await expect(page.getByText(desigName)).toBeVisible({ timeout: 10000 })

      const createdDesig = await prisma.designation.findFirst({ where: { companyId, name: desigName } })
      if (createdDesig) createdDesigIds.push(createdDesig.id)

      // Designation edit, deactivate, reactivate
      await page.getByRole('button', { name: `Edit ${desigName}` }).click()
      await page.getByLabel('Code (optional)').fill(`DES${vp.width}`)
      await page.getByRole('button', { name: 'Save Changes' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })
      await expect(page.getByText(`DES${vp.width}`).first()).toBeVisible({ timeout: 10000 })
      const desigRow = page.getByRole('row').filter({ hasText: desigName })
      await page.getByRole('button', { name: `Deactivate ${desigName}` }).click()
      await expect(desigRow.getByText('Inactive', { exact: true })).toBeVisible({ timeout: 10000 })
      await page.getByRole('button', { name: `Activate ${desigName}` }).click()
      await expect(desigRow.getByText('Active', { exact: true })).toBeVisible({ timeout: 10000 })

      // Office Location CRUD + deactivate/reactivate
      await page.getByRole('tab', { name: 'Office Locations' }).click()
      const locName = `Pune Branch ${tag}`
      await page.getByRole('button', { name: 'Add Office Location' }).click()
      await page.getByLabel('Name *').fill(locName)
      await page.getByLabel('City *').fill('Pune')
      await page.getByLabel('State *').fill('Maharashtra')
      await page.getByRole('button', { name: 'Create Office Location' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })
      await expect(page.getByText(locName)).toBeVisible({ timeout: 10000 })

      const createdLoc = await prisma.officeLocation.findFirst({ where: { companyId, name: locName } })
      if (createdLoc) createdLocIds.push(createdLoc.id)

      // Master Edit, Deactivate & Reactivate on Office Location
      await page.getByRole('button', { name: `Edit ${locName}` }).click()
      await page.getByLabel('Code (optional)').fill('PNQ-HQ')
      await page.getByRole('button', { name: 'Save Changes' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })
      await expect(page.getByText('PNQ-HQ').first()).toBeVisible({ timeout: 10000 })

      await page.getByRole('button', { name: `Deactivate ${locName}` }).click()
      await expect(page.getByText('Inactive').first()).toBeVisible({ timeout: 10000 })
      await page.getByRole('button', { name: `Activate ${locName}` }).click()
      await expect(page.getByRole('button', { name: `Deactivate ${locName}` })).toBeVisible({ timeout: 10000 })

      // 2. Employee Profile → Employment tab
      await page.goto(`/employees/${empId}?tab=employment`)
      await expect(page.getByRole('heading', { name: 'Employment Overview' })).toBeVisible({ timeout: 10000 })
      await expect(page.getByRole('heading', { name: 'Reporting Hierarchy' })).toBeVisible()

      // Edit Assignment drawer (department + manager + work mode + reason)
      await page.getByRole('button', { name: 'Edit Assignment' }).first().click()
      await page.getByLabel('Department').click()
      await page.getByRole('option', { name: new RegExp(deptName) }).click()

      await page.getByPlaceholder('Filter managers by name, ID, or designation...').fill(mgrEmpCode)
      await page.waitForTimeout(350)
      await page.getByLabel('Reporting Manager (Single)').click()
      await page.getByRole('option', { name: new RegExp(mgrEmpCode) }).click()

      await page.getByLabel('Work Mode').click()
      await page.getByRole('option', { name: 'Hybrid' }).click()

      await page.getByLabel('Change Reason *').fill(`Assigned for ${vp.name} E03 verification`)
      await page.getByRole('button', { name: 'Save Employment' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })
      await expect(page.getByText(deptName).first()).toBeVisible({ timeout: 10000 })
      await expect(page.getByText(/Kavita Manager/).first()).toBeVisible()
      await expect(page.getByText('Hybrid').first()).toBeVisible()

      // 3. Manual Probation drawer (NO fixed default duration)
      await page.getByRole('button', { name: 'Update Probation' }).click()
      await page.getByLabel('Probation Status').click()
      await page.getByRole('option', { name: 'On Probation' }).click()
      await page.getByLabel('Start Date (manual)').fill('2026-01-01')
      await page.getByLabel('Reason *').fill(`Manual probation set at ${vp.name}`)
      await page.getByRole('button', { name: 'Save Probation' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })
      await expect(page.getByText('On Probation').first()).toBeVisible({ timeout: 10000 })

      // History reflects saved changes
      await expect(page.getByText(`Assigned for ${vp.name} E03 verification`).first()).toBeVisible({
        timeout: 10000,
      })

      // 4. Direct CONFIRMED update is prohibited (403); scheduled confirmation requires CA recommendation -> SA approval
      expect(errors).toEqual([])
      await page.getByRole('button', { name: 'Update Probation' }).click()
      await page.getByLabel('Probation Status').click()
      await page.getByRole('option', { name: 'Confirmed' }).click()
      await page.getByLabel('Confirmation Date *').fill('2099-05-01')
      await page.getByLabel('Effective Date *').fill('2099-05-01')
      await page.getByLabel('Reason *').fill(`Direct confirm denied at ${vp.name}`)
      const [directDenyRes] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes(`/api/employees/${empId}/employment/probation`) &&
            r.request().method() === 'PATCH'
        ),
        page.getByRole('button', { name: 'Save Probation' }).click(),
      ])
      expect(directDenyRes.status()).toBe(403)
      await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
        /Company Admin recommendation and Super Admin approval/i
      )
      page.once('dialog', (d) => d.accept())
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })

      // CA recommends scheduled confirmation -> SA approves via Lifecycle workflow
      await page.goto('/api/auth/clear-session')
      await login(page, caAEmail, TEST_PW)
      await page.goto(`/employees/${empId}?tab=lifecycle`, { waitUntil: 'networkidle' })
      await page.getByRole('button', { name: 'Recommend Confirmation' }).click()
      await page.locator('#prob-date').fill('2099-05-01')
      await page.locator('#prob-eff').fill('2099-05-01')
      await page.locator('#prob-reason').fill(`Future confirmation at ${vp.name}`)
      const [recRes] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes(`/api/employees/${empId}/lifecycle/probation`) &&
            r.request().method() === 'POST'
        ),
        page.getByRole('dialog').getByRole('button', { name: 'Submit' }).click(),
      ])
      expect(recRes.status()).toBe(201)
      const recJson = (await recRes.json()) as { data: { id: string } }
      const probReqId = recJson.data.id
      await expect(page.getByText('Pending Super Admin').first()).toBeVisible({ timeout: 10000 })

      await page.goto('/api/auth/clear-session')
      await login(page, saEmail, TEST_PW)
      await page.goto(`/employees/${empId}?tab=lifecycle`, { waitUntil: 'networkidle' })
      const [approveRes] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes(`/api/employees/${empId}/lifecycle/probation/${probReqId}`) &&
            r.request().method() === 'PATCH'
        ),
        page.getByRole('button', { name: 'Approve', exact: true }).click(),
      ])
      expect(approveRes.status()).toBe(200)
      await expect(page.getByText('Probation request approved.')).toBeVisible({ timeout: 10000 })

      const empAfterSchedule = await prisma.employee.findUnique({ where: { id: empId } })
      expect(empAfterSchedule?.probationStatus).toBe('ON_PROBATION')
      const schedRecord = await prisma.employmentChangeRecord.findFirst({
        where: {
          employeeId: empId,
          changeType: 'PROBATION_CONFIRMATION',
          appliedAt: null,
          reason: `Future confirmation at ${vp.name}`,
        },
      })
      expect(schedRecord).toBeTruthy()
      expect((schedRecord?.newValue as Record<string, unknown>)?.approvedProbationRequestId).toBe(
        probReqId
      )

      await page.goto(`/employees/${empId}?tab=employment`, { waitUntil: 'networkidle' })
      await expect(page.getByText('Scheduled').first()).toBeVisible({ timeout: 10000 })
      await expect(page.getByText('On Probation').first()).toBeVisible()

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      )
      expect(overflow).toBe(false)
      expect(errors).toEqual([
        'Failed to load resource: the server responded with a status of 403 (Forbidden)',
      ])
    })

    test(`two-company employee independent edits, legacy manager consistency & scheduled history at ${vp.name}`, async ({
      page,
    }) => {
      test.setTimeout(150_000)
      await page.setViewportSize({ width: vp.width, height: vp.height })
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })

      const tag = `T${vp.width}${Date.now().toString(36)}`
      const fx = await createFixtureEmployee({
        tag,
        includeSecondCompany: true,
        primaryManagerId: mgrAId,
        secondaryManagerId: mgrBId,
      })
      await login(page, saEmail, TEST_PW)

      await page.goto(`/employees/${fx.id}?tab=employment`)
      await expect(page.getByRole('heading', { name: 'Employment Overview' })).toBeVisible({ timeout: 10000 })

      const cardA = () => page.locator('div.p-4.space-y-3').filter({ hasText: companyCode }).first()
      const cardB = () =>
        page.locator('div.p-4.space-y-3').filter({ hasText: secondCompanyCode }).first()
      await expect(cardA()).toBeVisible({ timeout: 10000 })
      await expect(cardB()).toBeVisible({ timeout: 10000 })
      await expect(cardA().getByText(mgrAName).first()).toBeVisible()
      await expect(cardB().getByText(mgrBName).first()).toBeVisible()
      const hierarchy = page.locator('section[aria-labelledby="hierarchy-heading"]')
      await expect(hierarchy.getByText(mgrAName).first()).toBeVisible()
      await expect(hierarchy.getByText(mgrBName).first()).toBeVisible()

      // Manager options are company-scoped
      const mgrRes = await page.request.get(
        `/api/employees/${fx.id}/employment/managers?companyId=${secondCompanyId}&q=${encodeURIComponent(mgrBName)}`
      )
      expect(mgrRes.status()).toBe(200)
      const mgrIds = ((await mgrRes.json()).data as Array<{ id: string }>).map((m) => m.id)
      expect(mgrIds).toContain(mgrBId)
      const wrongCompanyRes = await page.request.get(
        `/api/employees/${fx.id}/employment/managers?companyId=${secondCompanyId}&q=${encodeURIComponent(mgrAName)}`
      )
      expect(wrongCompanyRes.status()).toBe(200)
      const wrongCompanyIds = ((await wrongCompanyRes.json()).data as Array<{ id: string }>).map(
        (m) => m.id
      )
      expect(wrongCompanyIds).not.toContain(mgrAId)

      // Independent edit: Company B assignment
      await cardB().getByRole('button', { name: 'Edit Assignment' }).click()
      await expect(page.getByRole('dialog')).toBeVisible({ timeout: 10000 })
      await page.getByLabel('Work Mode').click()
      await page.getByRole('option', { name: 'Work from Home' }).click()
      await page.getByLabel('Change Reason *').fill(`Independent B edit ${tag}`)
      await page.getByRole('button', { name: 'Save Employment' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15000 })

      let assignA = await prisma.employeeCompanyAssignment.findUnique({
        where: { employeeId_companyId: { employeeId: fx.id, companyId } },
      })
      let assignB = await prisma.employeeCompanyAssignment.findUnique({
        where: { employeeId_companyId: { employeeId: fx.id, companyId: secondCompanyId } },
      })
      expect(assignB?.workMode).toBe('WORK_FROM_HOME')
      expect(assignB?.managerId).toBe(mgrBId)
      expect(assignA?.workMode).toBe('WORK_FROM_OFFICE')
      expect(assignA?.managerId).toBe(mgrAId)
      await expect(page.getByText('Work from Home').first()).toBeVisible({ timeout: 10000 })

      // Independent edit: Company A assignment does not affect Company B
      await cardA().getByRole('button', { name: 'Edit Assignment' }).click()
      await expect(page.getByRole('dialog')).toBeVisible({ timeout: 10000 })
      await page.getByLabel('Work Mode').click()
      await page.getByRole('option', { name: 'Hybrid' }).click()
      await page.getByLabel('Change Reason *').fill(`Independent A edit ${tag}`)
      await page.getByRole('button', { name: 'Save Employment' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15000 })

      assignA = await prisma.employeeCompanyAssignment.findUnique({
        where: { employeeId_companyId: { employeeId: fx.id, companyId } },
      })
      assignB = await prisma.employeeCompanyAssignment.findUnique({
        where: { employeeId_companyId: { employeeId: fx.id, companyId: secondCompanyId } },
      })
      expect(assignA?.workMode).toBe('HYBRID')
      expect(assignA?.managerId).toBe(mgrAId)
      expect(assignB?.workMode).toBe('WORK_FROM_HOME')
      expect(assignB?.managerId).toBe(mgrBId)
      await expect(page.getByText('Hybrid').first()).toBeVisible({ timeout: 10000 })

      // Legacy Edit Employee dialog changes primary manager + designation; syncs legacy fields
      await page.goto('/employees', { waitUntil: 'networkidle' })
      await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/employees/directory') &&
            r.url().includes(encodeURIComponent(fx.employeeCode)) &&
            r.status() === 200
        ),
        page.getByLabel('Search employees', { exact: true }).fill(fx.employeeCode),
      ])
      const directoryItem =
        vp.width < 768
          ? page.locator('article', { hasText: fx.employeeCode })
          : page.locator('tr', { hasText: fx.employeeCode })
      await expect(directoryItem).toBeVisible({ timeout: 10000 })
      await directoryItem.getByRole('button', { name: 'Edit employee' }).click()
      const editDialog = page.getByRole('dialog', { name: 'Edit Employee' })
      await expect(editDialog).toBeVisible({ timeout: 10000 })
      await editDialog.getByLabel('Designation').fill('Principal Lead')
      await editDialog.locator(`#edit-emp-manager-${fx.id}`).click()
      await page.getByRole('option', { name: new RegExp(peerACode) }).click()
      await editDialog.getByLabel('Change Reason').fill(`Legacy sync ${tag}`)
      await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes(`/api/employees?id=${fx.id}`) &&
            r.request().method() === 'PATCH' &&
            r.status() === 200
        ),
        editDialog.getByRole('button', { name: 'Save Changes' }).click(),
      ])
      await expect(editDialog).toHaveCount(0, { timeout: 15000 })

      assignA = await prisma.employeeCompanyAssignment.findUnique({
        where: { employeeId_companyId: { employeeId: fx.id, companyId } },
      })
      assignB = await prisma.employeeCompanyAssignment.findUnique({
        where: { employeeId_companyId: { employeeId: fx.id, companyId: secondCompanyId } },
      })
      let empRow = await prisma.employee.findUnique({ where: { id: fx.id } })
      expect(empRow?.designation).toBe('Principal Lead')
      expect(empRow?.managerId).toBe(peerAId)
      expect(assignA?.designation).toBe('Principal Lead')
      expect(assignA?.managerId).toBe(peerAId)
      expect(assignA?.workMode).toBe('HYBRID')
      expect(assignB?.designation).toBe('Analyst')
      expect(assignB?.managerId).toBe(mgrBId)
      expect(assignB?.workMode).toBe('WORK_FROM_HOME')
      const legacyRecords = await prisma.employmentChangeRecord.findMany({
        where: { employeeId: fx.id, reason: `Legacy sync ${tag}` },
      })
      expect(legacyRecords.length).toBeGreaterThanOrEqual(1)
      expect(legacyRecords.every((r) => r.appliedAt !== null)).toBe(true)

      await page.goto(`/employees/${fx.id}?tab=employment`)
      await expect(page.getByRole('heading', { name: 'Employment Overview' })).toBeVisible({ timeout: 10000 })
      const hierarchyAfter = page.locator('section[aria-labelledby="hierarchy-heading"]')
      await expect(hierarchyAfter.getByText('Anil Deshmukh').first()).toBeVisible({ timeout: 10000 })
      await expect(hierarchyAfter.getByText(mgrBName).first()).toBeVisible()
      await expect(page.getByText('Principal Lead').first()).toBeVisible()
      await expect(page.getByText(`Legacy sync ${tag}`).first()).toBeVisible()
      await expect(cardB().getByText('Analyst').first()).toBeVisible()

      // Future-dated assignment change records scheduled notice/history without premature mutation
      await cardB().getByRole('button', { name: 'Edit Assignment' }).click()
      await expect(page.getByRole('dialog')).toBeVisible({ timeout: 10000 })
      await page.getByLabel('Work Mode').click()
      await page.getByRole('option', { name: 'Work from Office' }).click()
      await page.getByLabel('Effective Date *').fill('2099-11-01')
      await page.getByLabel('Change Reason *').fill(`Future assignment B ${tag}`)
      await page.getByRole('button', { name: 'Save Employment' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15000 })
      await expect(page.getByText(/Scheduled for 2099-11-01/).first()).toBeVisible({ timeout: 10000 })

      assignA = await prisma.employeeCompanyAssignment.findUnique({
        where: { employeeId_companyId: { employeeId: fx.id, companyId } },
      })
      assignB = await prisma.employeeCompanyAssignment.findUnique({
        where: { employeeId_companyId: { employeeId: fx.id, companyId: secondCompanyId } },
      })
      empRow = await prisma.employee.findUnique({ where: { id: fx.id } })
      expect(assignB?.workMode).toBe('WORK_FROM_HOME')
      expect(assignA?.workMode).toBe('HYBRID')
      expect(empRow?.designation).toBe('Principal Lead')
      const schedRecord = await prisma.employmentChangeRecord.findFirst({
        where: {
          employeeId: fx.id,
          changeType: 'WORK_MODE_CHANGE',
          appliedAt: null,
          reason: `Future assignment B ${tag}`,
        },
      })
      expect(schedRecord).not.toBeNull()
      expect(schedRecord!.effectiveDate.toISOString().slice(0, 10)).toBe('2099-11-01')
      await expect(page.getByText('Scheduled', { exact: true }).first()).toBeVisible({ timeout: 10000 })
      await expect(page.getByText(`Future assignment B ${tag}`).first()).toBeVisible()
      await expect(page.getByText('Work from Home').first()).toBeVisible()
      await expect(page.getByText('Analyst').first()).toBeVisible()

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      )
      expect(overflow).toBe(false)
      expect(errors).toEqual([])
    })

    test(`transfers, future scheduling, role restrictions & access outcomes at ${vp.name}`, async ({
      page,
      browser,
    }) => {
      test.setTimeout(180_000)
      await page.setViewportSize({ width: vp.width, height: vp.height })
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })

      const tag = `X${vp.width}${Date.now().toString(36)}`
      const imm = await createFixtureEmployee({ tag: `IM${tag}`, primaryManagerId: mgrAId })
      const fut = await createFixtureEmployee({ tag: `FU${tag}`, primaryManagerId: mgrAId })

      await login(page, saEmail, TEST_PW)
      const origin = new URL(page.url()).origin
      const today = todayISO()

      // 1. Super Admin immediate transfer (with source deactivated)
      await page.goto(`/employees/${imm.id}?tab=employment`)
      await expect(page.getByRole('heading', { name: 'Employment Overview' })).toBeVisible({ timeout: 10000 })
      await page.getByRole('button', { name: 'Company Transfer' }).click()
      await expect(page.getByRole('dialog')).toBeVisible({ timeout: 10000 })
      await page.locator('#transfer-company').click()
      await page.getByRole('option', { name: new RegExp(secondCompanyCode) }).click()
      await page.getByLabel(/Mark previous primary assignment inactive/).check()
      await page.getByLabel('Transfer Reason *').fill(`Immediate transfer ${tag}`)
      await page.getByRole('button', { name: 'Confirm Transfer' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15000 })
      await expect(page.getByText(/Company transfer completed/i).first()).toBeVisible({ timeout: 10000 })
      await expect(page.getByText(secondCompanyName).first()).toBeVisible({ timeout: 10000 })

      const immA = await prisma.employeeCompanyAssignment.findUnique({
        where: { employeeId_companyId: { employeeId: imm.id, companyId } },
      })
      const immB = await prisma.employeeCompanyAssignment.findUnique({
        where: { employeeId_companyId: { employeeId: imm.id, companyId: secondCompanyId } },
      })
      const immEmp = await prisma.employee.findUnique({ where: { id: imm.id } })
      const immRecord = await prisma.employmentChangeRecord.findFirst({
        where: { employeeId: imm.id, changeType: 'COMPANY_TRANSFER' },
      })
      expect(immA?.isActive).toBe(false)
      expect(immA?.isPrimary).toBe(false)
      expect(immA?.endedAt).not.toBeNull()
      expect(immB?.isActive).toBe(true)
      expect(immB?.isPrimary).toBe(true)
      expect(immEmp?.groupJoinedAt?.toISOString().slice(0, 10)).toBe('2024-06-01')
      expect(immRecord).not.toBeNull()
      expect(immRecord?.appliedAt).not.toBeNull()
      expect(page.url()).toContain(`/employees/${imm.id}`)

      // 2. Access outcomes: HR A denied, HR B allowed only for its company's active assignment
      const ctxHrA = await browser.newContext({
        baseURL: origin,
        viewport: { width: vp.width, height: vp.height },
      })
      const pHrA = await ctxHrA.newPage()
      await login(pHrA, hrAEmail, TEST_PW)
      const hrADenied = await pHrA.request.get(`/api/employees/${imm.id}/employment`)
      expect(hrADenied.status()).toBe(403)

      // HR (Company A) cannot see transfer action or call transfer API for active employee in A
      await pHrA.goto(`/employees/${fut.id}?tab=employment`)
      await expect(pHrA.getByRole('heading', { name: 'Employment Overview' })).toBeVisible({ timeout: 10000 })
      await expect(pHrA.getByRole('button', { name: 'Company Transfer' })).toHaveCount(0)
      const hrATransfer = await pHrA.request.post(`/api/employees/${fut.id}/employment/transfer`, {
        data: {
          targetCompanyId: secondCompanyId,
          sourceCompanyId: companyId,
          deactivateSource: true,
          effectiveDate: today,
          reason: 'HR transfer must be rejected',
        },
      })
      expect(hrATransfer.status()).toBe(403)
      await ctxHrA.close()

      // Company Admin (Company A) also denied transfer and access to transferred employee
      const ctxCa = await browser.newContext({
        baseURL: origin,
        viewport: { width: vp.width, height: vp.height },
      })
      const pCa = await ctxCa.newPage()
      await login(pCa, caAEmail, TEST_PW)
      const caDenied = await pCa.request.get(`/api/employees/${imm.id}/employment`)
      expect(caDenied.status()).toBe(403)
      await pCa.goto(`/employees/${fut.id}?tab=employment`)
      await expect(pCa.getByRole('heading', { name: 'Employment Overview' })).toBeVisible({ timeout: 10000 })
      await expect(pCa.getByRole('button', { name: 'Company Transfer' })).toHaveCount(0)
      const caTransfer = await pCa.request.post(`/api/employees/${fut.id}/employment/transfer`, {
        data: {
          targetCompanyId: secondCompanyId,
          sourceCompanyId: companyId,
          deactivateSource: true,
          effectiveDate: today,
          reason: 'Company Admin transfer must be rejected',
        },
      })
      expect(caTransfer.status()).toBe(403)
      await ctxCa.close()

      const ctxHrB = await browser.newContext({
        baseURL: origin,
        viewport: { width: vp.width, height: vp.height },
      })
      const pHrB = await ctxHrB.newPage()
      await login(pHrB, hrBEmail, TEST_PW)
      const hrBAllowed = await pHrB.request.get(`/api/employees/${imm.id}/employment`)
      expect(hrBAllowed.status()).toBe(200)
      const hrBJson = (await hrBAllowed.json()) as {
        data: { assignments: Array<{ companyId: string; isPrimary: boolean; isActive: boolean }> }
      }
      expect(hrBJson.data.assignments.every((a) => a.companyId === secondCompanyId)).toBe(true)
      expect(hrBJson.data.assignments.some((a) => a.isPrimary && a.isActive)).toBe(true)

      const futStillA = await prisma.employeeCompanyAssignment.findFirst({
        where: { employeeId: fut.id, isPrimary: true, isActive: true },
      })
      expect(futStillA?.companyId).toBe(companyId)
      expect(
        await prisma.employmentChangeRecord.count({
          where: { employeeId: fut.id, changeType: 'COMPANY_TRANSFER' },
        })
      ).toBe(0)

      // 3. Super Admin future transfer: scheduled, no premature mutation or access
      await page.goto(`/employees/${fut.id}?tab=employment`)
      await expect(page.getByRole('heading', { name: 'Employment Overview' })).toBeVisible({ timeout: 10000 })
      await page.getByRole('button', { name: 'Company Transfer' }).click()
      await expect(page.getByRole('dialog')).toBeVisible({ timeout: 10000 })
      await page.locator('#transfer-company').click()
      await page.getByRole('option', { name: new RegExp(secondCompanyCode) }).click()
      await page.locator('#transfer-eff').fill('2099-12-01')
      await page.getByLabel('Transfer Reason *').fill(`Future transfer ${tag}`)
      await page.getByRole('button', { name: 'Confirm Transfer' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15000 })
      await expect(page.getByText(/Company transfer scheduled for 2099-12-01/i).first()).toBeVisible({
        timeout: 10000,
      })
      await expect(page.getByText(companyName).first()).toBeVisible({ timeout: 10000 })
      await expect(page.getByText('Scheduled', { exact: true }).first()).toBeVisible({ timeout: 10000 })
      await expect(page.getByText(`Future transfer ${tag}`).first()).toBeVisible()

      const futActive = await prisma.employeeCompanyAssignment.findMany({
        where: { employeeId: fut.id, isActive: true },
      })
      expect(futActive).toHaveLength(1)
      expect(futActive[0].companyId).toBe(companyId)
      expect(futActive[0].isPrimary).toBe(true)
      expect(
        await prisma.employeeCompanyAssignment.findUnique({
          where: { employeeId_companyId: { employeeId: fut.id, companyId: secondCompanyId } },
        })
      ).toBeNull()
      const futEmpRow = await prisma.employee.findUnique({ where: { id: fut.id } })
      expect(futEmpRow?.managerId).toBe(mgrAId)
      const futSched = await prisma.employmentChangeRecord.findFirst({
        where: { employeeId: fut.id, changeType: 'COMPANY_TRANSFER', appliedAt: null },
      })
      expect(futSched).not.toBeNull()
      expect(futSched!.effectiveDate.toISOString().slice(0, 10)).toBe('2099-12-01')
      expect((futSched!.newValue as { primaryCompanyId?: string }).primaryCompanyId).toBe(secondCompanyId)

      // HR B still cannot access future-transfer employee before effective date
      const hrBFutureDenied = await pHrB.request.get(`/api/employees/${fut.id}/employment`)
      expect(hrBFutureDenied.status()).toBe(403)
      await ctxHrB.close()

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      )
      expect(overflow).toBe(false)
      expect(errors).toEqual([])
    })
  }
})
