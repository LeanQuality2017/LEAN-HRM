import { test, expect, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { resolveAndEnforceTestDbEnv } from './test-env'
import { hashPassword } from '../src/lib/password'

const TEST_PW = 'UniHR@2026'

function createDeferred() {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

async function login(page: Page, email: string, password: string) {
  await page.goto('/login', { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60000 })
}

async function checkNoOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1
  )
  expect(overflow).toBe(false)
}

test.describe('OPT-02.3 Employee Directory Search & Refresh Race Regressions', () => {
  const dbUrl = resolveAndEnforceTestDbEnv().url
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `race_${Date.now().toString().slice(-6)}`
  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []
  const createdCodes: string[] = []

  let companyId = ''
  let companyCode = ''
  let saEmail = ''
  let alphaCode = ''
  let betaCode = ''

  test.beforeAll(async () => {
    const company = await prisma.company.findFirst({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    })
    if (!company) throw new Error('Need 1 active company in unihr_test')
    companyId = company.id
    companyCode = company.code

    const pwHash = hashPassword(TEST_PW)
    saEmail = `sa_${suffix}@test.local`
    const sa = await prisma.user.create({
      data: {
        email: saEmail,
        name: 'SA Race Regression',
        passwordHash: pwHash,
        role: 'SUPER_ADMIN',
        isActive: true,
        mustChangePassword: false,
      },
    })
    createdUserIds.push(sa.id)

    for (let i = 1; i <= 12; i++) {
      const idx = String(i).padStart(2, '0')
      const tag = i === 1 ? 'ALPHA' : i === 2 ? 'BETA' : 'NORM'
      const code = `RC${idx}-${tag}-${suffix}`
      if (i === 1) alphaCode = code
      if (i === 2) betaCode = code
      createdCodes.push(code)
      const u = await prisma.user.create({
        data: {
          email: `rc${idx}_${suffix}@test.local`,
          name: `Race Staff ${idx} ${tag} ${suffix}`,
          passwordHash: '',
          role: 'EMPLOYEE',
          isActive: false,
        },
      })
      createdUserIds.push(u.id)
      const e = await prisma.employee.create({
        data: {
          userId: u.id,
          employeeCode: code,
          designation: i === 1 ? 'Junior Analyst' : 'Engineer',
          status: 'ACTIVE',
          assignments: {
            create: {
              companyId,
              isPrimary: true,
              isActive: true,
            },
          },
        },
      })
      createdEmployeeIds.push(e.id)
    }
  })

  test.afterAll(async () => {
    const addedUsers = await prisma.user.findMany({
      where: { email: { contains: suffix } },
      select: { id: true },
    })
    const allUserIds = Array.from(new Set([...createdUserIds, ...addedUsers.map((u) => u.id)]))
    const addedEmps = await prisma.employee.findMany({
      where: {
        OR: [{ userId: { in: allUserIds } }, { employeeCode: { contains: suffix } }],
      },
      select: { id: true },
    })
    const allEmpIds = Array.from(new Set([...createdEmployeeIds, ...addedEmps.map((e) => e.id)]))

    await prisma.auditLog.deleteMany({ where: { userId: { in: allUserIds } } })
    await prisma.employeeCompanyAssignment.deleteMany({
      where: { employeeId: { in: allEmpIds } },
    })
    await prisma.employee.deleteMany({ where: { id: { in: allEmpIds } } })
    await prisma.userCompanyScope.deleteMany({ where: { userId: { in: allUserIds } } })
    await prisma.user.deleteMany({ where: { id: { in: allUserIds } } })
    await prisma.$disconnect()
  })

  for (const vp of [
    { name: '1440px', width: 1440, height: 900, isMobile: false },
    { name: '390px', width: 390, height: 844, isMobile: true },
  ] as const) {
    test(`delayed router.refresh() after Add Employee does not overwrite newer search at ${vp.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await login(page, saEmail, TEST_PW)
      await page.goto('/employees', { waitUntil: 'networkidle' })
      await checkNoOverflow(page)

      const newCode = `ADD-${vp.width}-${suffix}`
      const newEmail = `add.${vp.width}.${suffix}@test.local`
      const newName = `Added Race ${vp.width} ${suffix}`

      const rscStarted = createDeferred()
      const allowRscRelease = createDeferred()
      const rscFinished = createDeferred()
      let holdNextRsc = false
      let heldRscMatched = false

      await page.route('**/employees**', async (route) => {
        const req = route.request()
        const url = new URL(req.url())
        const isRscRefresh =
          url.pathname === '/employees' &&
          !url.searchParams.has('search') &&
          (req.headers()['rsc'] === '1' || url.searchParams.has('_rsc'))

        if (holdNextRsc && isRscRefresh) {
          holdNextRsc = false
          heldRscMatched = true
          const response = await route.fetch()
          rscStarted.resolve()
          await allowRscRelease.promise
          await route.fulfill({ response })
          rscFinished.resolve()
          return
        }
        await route.continue()
      })

      await page.getByRole('button', { name: /Add Employee/i }).click()
      const addDialog = page.getByRole('dialog', { name: 'Add Employee' })
      await expect(addDialog).toBeVisible()

      await addDialog.getByLabel('Name *').fill(newName)
      await addDialog.getByLabel('Employee Code *').fill(newCode)
      await addDialog.getByLabel('Email *').fill(newEmail)
      await addDialog.getByLabel('Designation').fill('QA Engineer')
      await addDialog.getByRole('button', { name: new RegExp(`^${companyCode}\\b`) }).click()

      holdNextRsc = true
      await addDialog.getByRole('button', { name: 'Create Employee' }).click()
      await expect(addDialog).toHaveCount(0)

      // Ensure the unfiltered RSC refresh has been captured and is delayed in flight
      await rscStarted.promise
      expect(heldRscMatched).toBe(true)

      // Perform newer filtered search while router.refresh() is still in flight
      const searchInput = page.getByLabel('Search employees', { exact: true })
      await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/employees/directory') &&
            r.url().includes(encodeURIComponent(newCode)) &&
            r.status() === 200
        ),
        searchInput.fill(newCode),
      ])

      await expect(page.getByText(/Showing 1–1 of 1 employees/)).toBeVisible()
      if (vp.isMobile) {
        await expect(page.locator('article').filter({ hasText: newCode })).toBeVisible()
      } else {
        await expect(page.getByRole('row').filter({ hasText: newCode })).toBeVisible()
      }

      // Now release the delayed unfiltered RSC refresh and wait for it to finish
      allowRscRelease.resolve()
      await rscFinished.promise

      // Verify the stale server payload did NOT overwrite the newer filtered search result
      try {
        await expect(searchInput).toHaveValue(newCode)
        expect(page.url()).toContain(`search=${encodeURIComponent(newCode)}`)
        await expect(page.getByText(/Showing 1–1 of 1 employees/)).toBeVisible()
        if (vp.isMobile) {
          await expect(page.locator('article').filter({ hasText: newCode })).toBeVisible()
        } else {
          await expect(page.getByRole('row').filter({ hasText: newCode })).toBeVisible()
        }
        await checkNoOverflow(page)
      } finally {
        const addedEmp = await prisma.employee.findUnique({
          where: { employeeCode: newCode },
          select: { id: true, userId: true },
        })
        if (addedEmp) {
          await prisma.auditLog.deleteMany({ where: { userId: addedEmp.userId } })
          await prisma.employeeCompanyAssignment.deleteMany({ where: { employeeId: addedEmp.id } })
          await prisma.employee.delete({ where: { id: addedEmp.id } })
          await prisma.user.delete({ where: { id: addedEmp.userId } })
        }
      }
    })
  }

  test('Edit Employee while filtered updates the displayed row via legitimate refresh', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await login(page, saEmail, TEST_PW)
    await page.goto('/employees', { waitUntil: 'networkidle' })

    const searchInput = page.getByLabel('Search employees', { exact: true })
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes('/api/employees/directory') &&
          r.url().includes(encodeURIComponent(alphaCode)) &&
          r.status() === 200
      ),
      searchInput.fill(alphaCode),
    ])

    const row = page.getByRole('row').filter({ hasText: alphaCode })
    await expect(row).toBeVisible()
    await expect(row).toContainText('Junior Analyst')

    await row.getByRole('button', { name: 'Edit employee' }).click()
    const editDialog = page.getByRole('dialog', { name: 'Edit Employee' })
    await expect(editDialog).toBeVisible()

    const updatedDesignation = `Senior Analyst ${suffix}`
    await editDialog.getByLabel('Designation').fill(updatedDesignation)
    await editDialog.getByLabel('Change Reason').fill('Promotion after annual review')
    await editDialog.getByRole('button', { name: 'Save Changes' }).click()
    await expect(editDialog).toHaveCount(0)

    await expect(page.getByText(/Showing 1–1 of 1 employees/)).toBeVisible()
    await expect(row).toContainText(updatedDesignation)
    await expect(searchInput).toHaveValue(alphaCode)
    expect(page.url()).toContain(`search=${encodeURIComponent(alphaCode)}`)
  })

  test('rapid out-of-order searches never let stale response overwrite newer query, and clear resets', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await login(page, saEmail, TEST_PW)
    await page.goto('/employees', { waitUntil: 'networkidle' })

    const alphaCaptured = createDeferred()
    const releaseAlpha = createDeferred()
    let alphaResponseDone = false

    await page.route('**/api/employees/directory**', async (route) => {
      const reqUrl = new URL(route.request().url())
      const searchParam = reqUrl.searchParams.get('search') ?? ''
      if (searchParam === alphaCode && !alphaResponseDone) {
        const response = await route.fetch()
        alphaCaptured.resolve()
        await releaseAlpha.promise
        alphaResponseDone = true
        await route.fulfill({ response }).catch(() => {
          // Request may already be aborted by the newer search
        })
        return
      }
      await route.continue()
    })

    const searchInput = page.getByLabel('Search employees', { exact: true })
    await searchInput.fill(alphaCode)
    await alphaCaptured.promise

    // Issue newer search while ALPHA response is still delayed
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes('/api/employees/directory') &&
          r.url().includes(encodeURIComponent(betaCode)) &&
          r.status() === 200
      ),
      searchInput.fill(betaCode),
    ])

    await expect(page.getByRole('row').filter({ hasText: betaCode })).toBeVisible()
    await expect(page.getByText(/Showing 1–1 of 1 employees/)).toBeVisible()

    // Release delayed ALPHA response AFTER BETA has already rendered
    releaseAlpha.resolve()
    await expect(page.getByRole('row').filter({ hasText: betaCode })).toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: alphaCode })).toHaveCount(0)
    await expect(searchInput).toHaveValue(betaCode)

    // Clear search and confirm directory resets cleanly
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes('/api/employees/directory') &&
          !r.url().includes('search=') &&
          r.status() === 200
      ),
      searchInput.fill(''),
    ])
    await expect(searchInput).toHaveValue('')
    expect(page.url()).not.toContain('search=')
    await expect(page.getByText(/Showing 1–/)).toBeVisible()
  })

  for (const vp of [
    { name: '1440px', width: 1440, height: 900 },
    { name: '390px', width: 390, height: 844 },
  ] as const) {
    test(`preserves filter, sorting, pagination across browser back navigation at ${vp.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await login(page, saEmail, TEST_PW)
      await page.goto('/employees', { waitUntil: 'networkidle' })

      const searchInput = page.getByLabel('Search employees', { exact: true })
      await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/employees/directory') &&
            r.url().includes(encodeURIComponent(suffix)) &&
            r.status() === 200
        ),
        searchInput.fill(suffix),
      ])
      await expect(page.getByText(/Showing 1–12 of 12 employees/)).toBeVisible()

      // Switch page size to 10 -> 2 pages
      await page.getByLabel('Rows per page').click()
      await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/employees/directory') &&
            r.url().includes('pageSize=10') &&
            r.status() === 200
        ),
        page.getByRole('option', { name: '10', exact: true }).click(),
      ])
      await expect(page.getByText(/Showing 1–10 of 12 employees/)).toBeVisible()

      // Navigate to page 2
      await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/employees/directory') &&
            r.url().includes('page=2') &&
            r.status() === 200
        ),
        page.getByRole('button', { name: 'Next page' }).click(),
      ])
      await expect(page.getByText(/Showing 11–12 of 12 employees/)).toBeVisible()

      // Desktop also checks sorting persistence across browser back
      if (vp.width >= 1024) {
        await Promise.all([
          page.waitForResponse(
            (r) =>
              r.url().includes('/api/employees/directory') &&
              r.url().includes('sortDir=desc') &&
              r.status() === 200
          ),
          page.getByRole('button', { name: 'Employee ID' }).click(),
        ])
        expect(page.url()).toContain('sortDir=desc')
        // Sorting resets to page 1; go back to page 2 so we test page + sort + filter + pageSize together
        await Promise.all([
          page.waitForResponse(
            (r) =>
              r.url().includes('/api/employees/directory') &&
              r.url().includes('page=2') &&
              r.url().includes('sortDir=desc') &&
              r.status() === 200
          ),
          page.getByRole('button', { name: 'Next page' }).click(),
        ])
        await expect(page.getByText(/Showing 11–12 of 12 employees/)).toBeVisible()
      }

      // Open an employee detail on page 2, then use browser Back
      const detailLink = page.getByRole('link', { name: /Race Staff (01|11)/ }).first()
      await detailLink.click()
      await page.waitForURL(/\/employees\/[^/]+/, { timeout: 15000 })

      await page.goBack({ waitUntil: 'networkidle' })
      await expect(page).toHaveURL(/\/employees\?.*page=2/)
      expect(page.url()).toContain('pageSize=10')
      expect(page.url()).toContain(`search=${encodeURIComponent(suffix)}`)
      if (vp.width >= 1024) {
        expect(page.url()).toContain('sortDir=desc')
      }
      await expect(searchInput).toHaveValue(suffix)
      await expect(page.getByText(/Showing 11–12 of 12 employees/)).toBeVisible()
      await checkNoOverflow(page)
    })
  }
})
