import { createElement } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AuthContext } from '@/lib/api-auth'

const {
  mockTx,
  mockDb,
  mockLogAudit,
  getAuthCtx,
  setAuthCtx,
  getSessionCtx,
  setSessionCtx,
  setAdminCids,
  setEmployedCids,
} = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  let currentSession: {
    user: { id: string; role: string; employeeId: string | null }
  } | null = null

  const tx = {
    announcement: {
      update: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
  }

  const db = {
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    userCompanyScope: {
      findMany: vi.fn(),
    },
    employeeCompanyAssignment: {
      findMany: vi.fn(),
    },
    company: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    announcement: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    notification: {
      createMany: vi.fn(),
    },
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  }

  return {
    mockTx: tx,
    mockDb: db,
    mockLogAudit: vi.fn(),
    getAuthCtx: () => currentAuth,
    setAuthCtx: (ctx: AuthContext | null) => {
      currentAuth = ctx
      db.user.findUnique.mockResolvedValue(
        ctx
          ? {
              id: ctx.userId,
              name: ctx.name,
              role: ctx.role,
              isActive: true,
              employee: ctx.employeeId ? { id: ctx.employeeId } : null,
            }
          : null
      )
    },
    getSessionCtx: () => currentSession,
    setSessionCtx: (
      session: { user: { id: string; role: string; employeeId: string | null } } | null
    ) => {
      currentSession = session
    },
    setAdminCids: (cids: string[]) => {
      db.userCompanyScope.findMany.mockResolvedValue(
        cids.map((companyId) => ({ companyId }))
      )
    },
    setEmployedCids: (cids: string[]) => {
      db.employeeCompanyAssignment.findMany.mockResolvedValue(
        cids.map((companyId) => ({ companyId }))
      )
    },
  }
})

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => {
    const explicitSession = getSessionCtx()
    if (explicitSession !== null) return explicitSession
    const ctx = getAuthCtx()
    return ctx ? { user: { id: ctx.userId, role: ctx.role, employeeId: ctx.employeeId } } : null
  }),
}))

vi.mock('next/navigation', () => ({
  redirect: vi.fn((target: string) => {
    throw new Error(`REDIRECT:${target}`)
  }),
}))

vi.mock('@/lib/db', () => ({
  db: mockDb,
}))

vi.mock('@/lib/audit', () => ({
  logAudit: mockLogAudit,
}))

vi.mock('@/app/(app)/announcements/new-button', () => ({
  NewAnnouncementButton: ({ companies }: { companies: Array<{ id: string; name: string }> }) =>
    createElement('div', { 'data-testid': 'new-btn', 'data-companies': companies.map((c) => c.id).join(',') }),
}))

vi.mock('@/app/(app)/announcements/row-actions', () => ({
  AnnouncementRowActions: ({ announcement }: { announcement: { id: string } }) =>
    createElement('div', { 'data-testid': `row-actions-${announcement.id}` }),
}))

import { ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS } from '@/lib/constants'
import {
  announcementCreateSchema as validationReexportCreate,
  announcementUpdateSchema as validationReexportUpdate,
} from '@/lib/validation'
import {
  announcementCreateSchema,
  announcementUpdateSchema,
  ANNOUNCEMENT_LIST_INCLUDE,
  ANNOUNCEMENT_PAGE_INCLUDE,
  DASHBOARD_ANNOUNCEMENT_INCLUDE,
  listAnnouncements,
  getDashboardAnnouncements,
  getAnnouncementsPageData,
  createAnnouncement,
  updateAnnouncement,
  archiveAnnouncement,
} from '@/lib/announcements'
import { GET as announcementsGET, POST as announcementsPOST } from '@/app/api/announcements/route'
import { PATCH as announcementPATCH } from '@/app/api/announcements/[id]/route'
import { POST as announcementArchivePOST } from '@/app/api/announcements/[id]/archive/route'
import AnnouncementsPage from '@/app/(app)/announcements/page'

const SUPER_AUTH: AuthContext = {
  userId: 'u_sa',
  role: 'SUPER_ADMIN',
  employeeId: null,
  name: 'Super Admin',
}

const HR_AUTH: AuthContext = {
  userId: 'u_hr',
  role: 'HR',
  employeeId: 'e_hr',
  name: 'HR Admin',
}

const EMPLOYEE_AUTH: AuthContext = {
  userId: 'u_emp',
  role: 'EMPLOYEE',
  employeeId: 'e_emp',
  name: 'Employee',
}

const STUDENT_AUTH: AuthContext = {
  userId: 'u_stu',
  role: 'STUDENT',
  employeeId: null,
  name: 'Student',
}

function makeAnnouncementRow(overrides: Record<string, unknown> = {}) {
  const createdAt = new Date('2026-12-01T10:00:00.000Z')
  return {
    id: 'ann_1',
    companyId: 'comp_a',
    title: 'Holiday Notice',
    content: 'Office closed on Friday.',
    createdById: 'u_sa',
    createdAt,
    updatedAt: createdAt,
    archivedAt: null,
    archivedById: null,
    company: { name: 'Company A', code: 'CA' },
    createdBy: { name: 'Super Admin' },
    ...overrides,
  }
}

describe('Announcements Domain Module (Mocked Unit Tests)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setSessionCtx(null)
    setAuthCtx(SUPER_AUTH)
    setAdminCids(['comp_a'])
    setEmployedCids(['comp_a'])
    mockDb.company.findMany.mockResolvedValue([])
    mockDb.announcement.findMany.mockResolvedValue([])
    mockDb.user.findMany.mockResolvedValue([])
    mockDb.notification.createMany.mockResolvedValue({ count: 0 })
  })

  describe('validation schemas and compatibility exports', () => {
    it('keeps @/lib/validation re-exports identical to @/lib/announcements', () => {
      expect(validationReexportCreate).toBe(announcementCreateSchema)
      expect(validationReexportUpdate).toBe(announcementUpdateSchema)
      expect(announcementUpdateSchema).toBe(announcementCreateSchema)
    })

    it('preserves exact accepted inputs, length limits, trimming/nullish behavior, and error messages', () => {
      const ok = announcementCreateSchema.safeParse({
        title: '  Townhall  ',
        content: '  All hands at 4 PM  ',
        companyId: '',
      })
      expect(ok.success).toBe(true)
      if (ok.success) {
        expect(ok.data).toEqual({
          title: 'Townhall',
          content: 'All hands at 4 PM',
          companyId: '',
        })
      }

      // Nullish and trimmed companyId parity (matches shortString.nullish())
      expect(
        announcementCreateSchema.parse({ title: 'T', content: 'C', companyId: null })
      ).toEqual({ title: 'T', content: 'C', companyId: null })
      expect(
        announcementCreateSchema.parse({ title: 'T', content: 'C', companyId: undefined })
      ).toEqual({ title: 'T', content: 'C', companyId: undefined })
      expect(
        announcementCreateSchema.parse({ title: 'T', content: 'C' })
      ).toEqual({ title: 'T', content: 'C' })
      expect(
        announcementCreateSchema.parse({ title: 'T', content: 'C', companyId: '   ' })
      ).toEqual({ title: 'T', content: 'C', companyId: '' })
      expect(
        announcementCreateSchema.parse({
          title: `  ${'A'.repeat(120)}  `,
          content: `  ${'B'.repeat(2000)}  `,
          companyId: `  ${'C'.repeat(120)}  `,
        })
      ).toEqual({
        title: 'A'.repeat(120),
        content: 'B'.repeat(2000),
        companyId: 'C'.repeat(120),
      })

      const emptyTitle = announcementCreateSchema.safeParse({
        title: '   ',
        content: 'Body',
      })
      expect(emptyTitle.success).toBe(false)
      if (!emptyTitle.success) {
        expect(emptyTitle.error.issues[0]?.message).toBe('Name is required')
      }

      const longTitle = announcementCreateSchema.safeParse({
        title: 'A'.repeat(121),
        content: 'Body',
      })
      expect(longTitle.success).toBe(false)
      if (!longTitle.success) {
        expect(longTitle.error.issues[0]?.message).toBe('Name cannot exceed 120 characters')
      }

      const emptyContent = announcementCreateSchema.safeParse({
        title: 'Title',
        content: '   ',
      })
      expect(emptyContent.success).toBe(false)
      if (!emptyContent.success) {
        expect(emptyContent.error.issues[0]?.message).toBe('Content is required')
      }

      const longContent = announcementCreateSchema.safeParse({
        title: 'Title',
        content: 'B'.repeat(2001),
      })
      expect(longContent.success).toBe(false)
      if (!longContent.success) {
        expect(longContent.error.issues[0]?.message).toBe('Content cannot exceed 2000 characters')
      }

      const longCompanyId = announcementCreateSchema.safeParse({
        title: 'Title',
        content: 'Body',
        companyId: 'C'.repeat(121),
      })
      expect(longCompanyId.success).toBe(false)
      if (!longCompanyId.success) {
        expect(longCompanyId.error.issues[0]?.message).toBe('Maximum 120 characters allowed')
      }
    })
  })

  describe('queries', () => {
    it('listAnnouncements filters active rows, enforces companyId scope, and preserves take=50', async () => {
      const row = makeAnnouncementRow()
      mockDb.announcement.findMany.mockResolvedValue([row])

      const globalResult = await listAnnouncements({ scopedIds: null })
      expect(globalResult).toEqual([row])
      expect(mockDb.announcement.findMany).toHaveBeenCalledWith({
        where: { archivedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: ANNOUNCEMENT_LIST_INCLUDE,
      })

      mockDb.announcement.findMany.mockClear()
      await listAnnouncements({ scopedIds: ['comp_a'] })
      expect(mockDb.announcement.findMany).toHaveBeenCalledWith({
        where: {
          archivedAt: null,
          OR: [{ companyId: null }, { companyId: { in: ['comp_a'] } }],
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: ANNOUNCEMENT_LIST_INCLUDE,
      })

      mockDb.announcement.findMany.mockClear()
      await listAnnouncements({ scopedIds: ['comp_a'], companyId: 'comp_a' })
      expect(mockDb.announcement.findMany).toHaveBeenCalledWith({
        where: { archivedAt: null, companyId: 'comp_a' },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: ANNOUNCEMENT_LIST_INCLUDE,
      })

      await expect(
        listAnnouncements({ scopedIds: ['comp_a'], companyId: 'comp_b' })
      ).rejects.toMatchObject({ status: 403, message: 'Forbidden: company out of scope' })

      // Preserves untrimmed whitespace companyId rejection for scoped users
      await expect(
        listAnnouncements({ scopedIds: ['comp_a'], companyId: ' ' })
      ).rejects.toBeInstanceOf(ApiError)
    })

    it('getDashboardAnnouncements preserves role-specific scope and STUDENT global fallback', async () => {
      await getDashboardAnnouncements(SUPER_AUTH)
      expect(mockDb.announcement.findMany).toHaveBeenLastCalledWith({
        where: { archivedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 4,
        include: DASHBOARD_ANNOUNCEMENT_INCLUDE,
      })

      setAdminCids(['comp_a'])
      await getDashboardAnnouncements(HR_AUTH)
      expect(mockDb.announcement.findMany).toHaveBeenLastCalledWith({
        where: {
          OR: [{ companyId: null }, { companyId: { in: ['comp_a'] } }],
          archivedAt: null,
        },
        orderBy: { createdAt: 'desc' },
        take: 4,
        include: DASHBOARD_ANNOUNCEMENT_INCLUDE,
      })

      setAdminCids([])
      await getDashboardAnnouncements(HR_AUTH)
      expect(mockDb.announcement.findMany).toHaveBeenLastCalledWith({
        where: { companyId: null, archivedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 4,
        include: DASHBOARD_ANNOUNCEMENT_INCLUDE,
      })

      setEmployedCids(['comp_b'])
      await getDashboardAnnouncements(EMPLOYEE_AUTH)
      expect(mockDb.announcement.findMany).toHaveBeenLastCalledWith({
        where: {
          OR: [{ companyId: null }, { companyId: { in: ['comp_b'] } }],
          archivedAt: null,
        },
        orderBy: { createdAt: 'desc' },
        take: 4,
        include: DASHBOARD_ANNOUNCEMENT_INCLUDE,
      })

      // Preserves STUDENT falling into employedCompanyIds -> null employeeId -> companyId: null
      await getDashboardAnnouncements(STUDENT_AUTH)
      expect(mockDb.announcement.findMany).toHaveBeenLastCalledWith({
        where: { companyId: null, archivedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 4,
        include: DASHBOARD_ANNOUNCEMENT_INCLUDE,
      })
    })

    it('getAnnouncementsPageData preserves existing employment-assignment and company queries', async () => {
      mockDb.announcement.findMany.mockResolvedValue([makeAnnouncementRow()])
      mockDb.company.findMany.mockResolvedValue([{ id: 'comp_a', name: 'Company A' }])

      const superData = await getAnnouncementsPageData({ userId: 'u_sa', role: 'SUPER_ADMIN', employeeId: null })
      expect(superData.isSuperAdmin).toBe(true)
      expect(superData.canPost).toBe(true)
      expect(mockDb.employeeCompanyAssignment.findMany).not.toHaveBeenCalled()
      expect(mockDb.company.findMany).toHaveBeenLastCalledWith({
        select: { id: true, name: true },
        orderBy: { createdAt: 'asc' },
      })

      vi.clearAllMocks()
      setAdminCids(['comp_a'])
      mockDb.company.findMany.mockResolvedValue([{ id: 'comp_a', name: 'Company A' }])
      mockDb.announcement.findMany.mockResolvedValue([])

      const hrData = await getAnnouncementsPageData({ userId: 'u_hr', role: 'HR', employeeId: 'e_hr' })
      expect(hrData.isSuperAdmin).toBe(false)
      expect(hrData.canPost).toBe(true)
      expect(mockDb.userCompanyScope.findMany).toHaveBeenCalledWith({
        where: { userId: 'u_hr' },
        select: { companyId: true },
      })
      expect(mockDb.employeeCompanyAssignment.findMany).not.toHaveBeenCalled()
      expect(mockDb.announcement.findMany).toHaveBeenCalledWith({
        where: {
          OR: [{ companyId: null }, { companyId: { in: ['comp_a'] } }],
          archivedAt: null,
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: ANNOUNCEMENT_PAGE_INCLUDE,
      })
      expect(mockDb.company.findMany).toHaveBeenCalledWith({
        where: { id: { in: ['comp_a'] } },
        select: { id: true, name: true },
      })

      vi.clearAllMocks()
      // Non-admin employee uses active employment assignments only (excludes inactive & foreign)
      const assignmentRows = [
        { companyId: 'comp_a', isActive: true },
        { companyId: 'comp_inactive', isActive: false },
      ]
      mockDb.employeeCompanyAssignment.findMany.mockImplementationOnce(
        async ({ where }: { where: { employeeId: string; isActive?: boolean } }) =>
          assignmentRows
            .filter((row) => where.isActive === undefined || row.isActive === where.isActive)
            .map(({ companyId }) => ({ companyId }))
      )
      mockDb.announcement.findMany.mockResolvedValue([])

      const empData = await getAnnouncementsPageData({ userId: 'u_emp', role: 'EMPLOYEE', employeeId: 'e_emp' })
      expect(empData.canPost).toBe(false)
      expect(mockDb.userCompanyScope.findMany).not.toHaveBeenCalled()
      expect(mockDb.employeeCompanyAssignment.findMany).toHaveBeenCalledWith({
        where: { employeeId: 'e_emp', isActive: true },
        select: { companyId: true },
      })
      const annWhereArg = JSON.stringify(mockDb.announcement.findMany.mock.calls[0][0])
      expect(annWhereArg).not.toContain('comp_inactive')
      expect(annWhereArg).not.toContain('comp_foreign')

      vi.clearAllMocks()
      setAdminCids([])
      mockDb.company.findMany.mockResolvedValue([])
      mockDb.announcement.findMany.mockResolvedValue([])

      const hrNoScopeData = await getAnnouncementsPageData({ userId: 'u_hr_empty', role: 'HR', employeeId: null })
      expect(hrNoScopeData.canPost).toBe(true)
      expect(mockDb.company.findMany).toHaveBeenCalledWith({
        where: { id: { in: [''] } },
        select: { id: true, name: true },
      })
    })
  })

  describe('service mutations', () => {
    it('createAnnouncement preserves scope guard, non-tx notification fan-out, and no audit log', async () => {
      await expect(
        createAnnouncement(HR_AUTH, ['comp_a'], {
          title: 'Global',
          content: 'Body',
          companyId: null,
        })
      ).rejects.toMatchObject({
        status: 403,
        message: 'Forbidden: companyId required for company administrators',
      })

      await expect(
        createAnnouncement(HR_AUTH, ['comp_a'], {
          title: 'Cross-tenant',
          content: 'Body',
          companyId: 'comp_b',
        })
      ).rejects.toMatchObject({ status: 403, message: 'Forbidden: company out of scope' })

      const created = makeAnnouncementRow({ companyId: 'comp_a' })
      mockDb.announcement.create.mockResolvedValue(created)
      mockDb.user.findMany.mockResolvedValue([{ id: 'u_1' }, { id: 'u_2' }])

      const res = await createAnnouncement(HR_AUTH, ['comp_a'], {
        title: 'Holiday',
        content: 'X'.repeat(150),
        companyId: 'comp_a',
      })
      expect(res).toBe(created)
      expect(mockDb.$transaction).not.toHaveBeenCalled()
      expect(mockLogAudit).not.toHaveBeenCalled()
      expect(mockDb.user.findMany).toHaveBeenCalledWith({
        where: {
          isActive: true,
          role: { in: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] },
          OR: [
            { role: 'SUPER_ADMIN' },
            { employee: { assignments: { some: { companyId: 'comp_a', isActive: true } } } },
          ],
        },
        select: { id: true },
      })
      expect(mockDb.notification.createMany).toHaveBeenCalledWith({
        data: [
          {
            userId: 'u_1',
            title: '📢 Holiday',
            message: 'X'.repeat(120),
            link: '/announcements',
          },
          {
            userId: 'u_2',
            title: '📢 Holiday',
            message: 'X'.repeat(120),
            link: '/announcements',
          },
        ],
      })

      // Global announcement by SUPER_ADMIN skips createMany when no recipients match
      vi.clearAllMocks()
      mockDb.announcement.create.mockResolvedValue(makeAnnouncementRow({ companyId: null }))
      mockDb.user.findMany.mockResolvedValue([])
      await createAnnouncement(SUPER_AUTH, null, {
        title: 'All Hands',
        content: 'Tomorrow at 10 AM',
        companyId: '',
      })
      expect(mockDb.announcement.create).toHaveBeenCalledWith({
        data: {
          title: 'All Hands',
          content: 'Tomorrow at 10 AM',
          companyId: null,
          createdById: 'u_sa',
        },
      })
      expect(mockDb.user.findMany).toHaveBeenCalledWith({
        where: {
          isActive: true,
          role: { in: ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'] },
        },
        select: { id: true },
      })
      expect(mockDb.notification.createMany).not.toHaveBeenCalled()
    })

    it('updateAnnouncement enforces existence/archive/company checks and logs audit in tx', async () => {
      mockDb.announcement.findUnique.mockResolvedValue(null)
      await expect(
        updateAnnouncement(SUPER_AUTH, 'missing', { title: 'A', content: 'B', companyId: null })
      ).rejects.toMatchObject({ status: 404, message: 'Announcement not found' })

      mockDb.announcement.findUnique.mockResolvedValue(
        makeAnnouncementRow({ archivedAt: new Date('2026-12-02T00:00:00.000Z') })
      )
      await expect(
        updateAnnouncement(SUPER_AUTH, 'ann_1', { title: 'A', content: 'B', companyId: null })
      ).rejects.toMatchObject({ status: 400, message: 'Archived announcements cannot be edited' })

      mockDb.announcement.findUnique.mockResolvedValue(makeAnnouncementRow())
      mockDb.company.findUnique.mockResolvedValue(null)
      await expect(
        updateAnnouncement(SUPER_AUTH, 'ann_1', { title: 'A', content: 'B', companyId: 'bad_co' })
      ).rejects.toMatchObject({ status: 404, message: 'Company not found' })

      mockDb.announcement.findUnique.mockResolvedValue(
        makeAnnouncementRow({ title: 'Old Title', companyId: 'comp_a' })
      )
      mockDb.company.findUnique.mockResolvedValue({ id: 'comp_b' })
      const updatedRecord = makeAnnouncementRow({
        title: 'New Title',
        content: 'Updated body',
        companyId: 'comp_b',
        company: { name: 'Company B', code: 'CB' },
      })
      mockTx.announcement.update.mockResolvedValue(updatedRecord)

      const res = await updateAnnouncement(SUPER_AUTH, 'ann_1', {
        title: 'New Title',
        content: 'Updated body',
        companyId: 'comp_b',
      })
      expect(res).toBe(updatedRecord)
      expect(mockTx.announcement.update).toHaveBeenCalledWith({
        where: { id: 'ann_1' },
        data: {
          title: 'New Title',
          content: 'Updated body',
          companyId: 'comp_b',
        },
        include: ANNOUNCEMENT_LIST_INCLUDE,
      })
      expect(mockLogAudit).toHaveBeenCalledWith(
        mockTx,
        'u_sa',
        AUDIT_ACTIONS.ANNOUNCEMENT_UPDATE,
        'Announcement',
        'ann_1',
        {
          previousTitle: 'Old Title',
          newTitle: 'New Title',
          previousCompanyId: 'comp_a',
          newCompanyId: 'comp_b',
        }
      )
    })

    it('archiveAnnouncement enforces existence/archive checks and logs audit in tx', async () => {
      mockDb.announcement.findUnique.mockResolvedValue(null)
      await expect(archiveAnnouncement(SUPER_AUTH, 'missing')).rejects.toMatchObject({
        status: 404,
        message: 'Announcement not found',
      })

      mockDb.announcement.findUnique.mockResolvedValue(
        makeAnnouncementRow({ archivedAt: new Date('2026-12-02T00:00:00.000Z') })
      )
      await expect(archiveAnnouncement(SUPER_AUTH, 'ann_1')).rejects.toMatchObject({
        status: 400,
        message: 'Announcement is already archived',
      })

      const existing = makeAnnouncementRow({ title: 'Notice', companyId: 'comp_a' })
      const archivedRow = makeAnnouncementRow({
        archivedAt: new Date('2026-12-03T00:00:00.000Z'),
        archivedById: 'u_sa',
      })
      mockDb.announcement.findUnique.mockResolvedValue(existing)
      mockTx.announcement.updateMany.mockResolvedValue({ count: 1 })
      mockTx.announcement.findUniqueOrThrow.mockResolvedValue(archivedRow)

      const res = await archiveAnnouncement(SUPER_AUTH, 'ann_1')
      expect(res).toBe(archivedRow)
      expect(mockTx.announcement.updateMany).toHaveBeenCalledWith({
        where: { id: 'ann_1', archivedAt: null },
        data: {
          archivedAt: expect.any(Date),
          archivedById: 'u_sa',
        },
      })
      expect(mockLogAudit).toHaveBeenCalledWith(
        mockTx,
        'u_sa',
        AUDIT_ACTIONS.ANNOUNCEMENT_ARCHIVE,
        'Announcement',
        'ann_1',
        {
          title: 'Notice',
          companyId: 'comp_a',
        }
      )
    })
  })

  describe('Route & Page thin adapters', () => {
    it('GET & POST /api/announcements preserve auth, 200 status, and malformed JSON handling', async () => {
      setAuthCtx(null)
      expect((await announcementsGET(new Request('http://localhost/api/announcements'))).status).toBe(401)
      expect(
        (
          await announcementsPOST(
            new Request('http://localhost/api/announcements', {
              method: 'POST',
              body: '{}',
            })
          )
        ).status
      ).toBe(401)

      setAuthCtx(EMPLOYEE_AUTH)
      expect(
        (
          await announcementsPOST(
            new Request('http://localhost/api/announcements', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ title: 'T', content: 'C', companyId: 'comp_a' }),
            })
          )
        ).status
      ).toBe(403)

      setAuthCtx(SUPER_AUTH)
      const listRow = makeAnnouncementRow()
      mockDb.announcement.findMany.mockResolvedValue([listRow])
      const getRes = await announcementsGET(new Request('http://localhost/api/announcements'))
      expect(getRes.status).toBe(200)
      expect(await getRes.json()).toMatchObject({ ok: true, data: [{ id: 'ann_1' }] })

      // Preserves malformed JSON throwing into handle() -> 500
      const badJsonRes = await announcementsPOST(
        new Request('http://localhost/api/announcements', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{invalid',
        })
      )
      expect(badJsonRes.status).toBe(500)

      const createdRow = makeAnnouncementRow({ id: 'ann_new', companyId: null })
      mockDb.announcement.create.mockResolvedValue(createdRow)
      const postRes = await announcementsPOST(
        new Request('http://localhost/api/announcements', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Hello', content: 'World', companyId: null }),
        })
      )
      expect(postRes.status).toBe(200)
      expect(await postRes.json()).toMatchObject({ ok: true, data: { id: 'ann_new' } })
    })

    it('PATCH /api/announcements/[id] and POST /api/announcements/[id]/archive enforce SUPER_ADMIN and preserve responses', async () => {
      setAuthCtx(HR_AUTH)
      expect(
        (
          await announcementPATCH(
            new Request('http://localhost/api/announcements/ann_1', {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ title: 'T', content: 'C', companyId: null }),
            }),
            { params: Promise.resolve({ id: 'ann_1' }) }
          )
        ).status
      ).toBe(403)
      expect(
        (
          await announcementArchivePOST(
            new Request('http://localhost/api/announcements/ann_1/archive', { method: 'POST' }),
            { params: Promise.resolve({ id: 'ann_1' }) }
          )
        ).status
      ).toBe(403)

      setAuthCtx(SUPER_AUTH)
      mockDb.announcement.findUnique.mockResolvedValue(makeAnnouncementRow())
      mockTx.announcement.update.mockResolvedValue(makeAnnouncementRow({ title: 'Edited', companyId: null }))

      const patchRes = await announcementPATCH(
        new Request('http://localhost/api/announcements/ann_1', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Edited', content: 'Updated', companyId: null }),
        }),
        { params: Promise.resolve({ id: 'ann_1' }) }
      )
      expect(patchRes.status).toBe(200)
      expect(await patchRes.json()).toMatchObject({ ok: true, data: { title: 'Edited' } })

      mockDb.announcement.findUnique.mockResolvedValue(makeAnnouncementRow())
      mockTx.announcement.updateMany.mockResolvedValue({ count: 1 })
      mockTx.announcement.findUniqueOrThrow.mockResolvedValue(
        makeAnnouncementRow({ archivedAt: new Date('2026-12-03T00:00:00.000Z'), archivedById: 'u_sa' })
      )
      const archiveRes = await announcementArchivePOST(
        new Request('http://localhost/api/announcements/ann_1/archive', { method: 'POST' }),
        { params: Promise.resolve({ id: 'ann_1' }) }
      )
      expect(archiveRes.status).toBe(200)
      expect(await archiveRes.json()).toMatchObject({ ok: true, data: { archivedById: 'u_sa' } })
    })

    it('AnnouncementsPage preserves getServerSession /login redirect and renders via getAnnouncementsPageData', async () => {
      setAuthCtx(null)
      setSessionCtx(null)
      await expect(AnnouncementsPage()).rejects.toThrow('REDIRECT:/login')

      setSessionCtx({ user: { id: 'u_sa', role: 'SUPER_ADMIN', employeeId: null } })
      mockDb.company.findMany.mockResolvedValue([{ id: 'comp_a', name: 'Company A' }])
      mockDb.announcement.findMany.mockResolvedValue([makeAnnouncementRow()])

      const html = renderToStaticMarkup(await AnnouncementsPage())
      expect(html).toContain('Announcements')
      expect(html).toContain('Holiday Notice')
      expect(html).toContain('data-testid="new-btn"')
      expect(html).toContain('data-testid="row-actions-ann_1"')
    })
  })
})
