import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

let currentAuthUser = {
  id: '',
  role: 'SUPER_ADMIN',
  employeeId: null as string | null,
  tokenVersion: 0,
}

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { GET as listAnnouncementsGET, POST as createAnnouncementPOST } from '@/app/api/announcements/route'
import { PATCH as updateAnnouncementPATCH } from '@/app/api/announcements/[id]/route'
import { POST as archiveAnnouncementPOST } from '@/app/api/announcements/[id]/archive/route'

describe('Announcement Edit & Archive Integration Tests (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `ann_comp_a_${suffix}`
  const compBId = `ann_comp_b_${suffix}`
  const superUserId = `ann_super_${suffix}`
  const cadminUserId = `ann_ca_${suffix}`
  const hrUserId = `ann_hr_${suffix}`
  const mgrUserId = `ann_mgr_${suffix}`
  const empUserId = `ann_emp_${suffix}`
  const studentUserId = `ann_stu_${suffix}`

  const userIds = [superUserId, cadminUserId, hrUserId, mgrUserId, empUserId, studentUserId]
  const createdAnnouncementIds: string[] = []

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, name: `Ann Co A ${suffix}`, code: `ACA_${suffix}`, type: 'NORMAL', isActive: true },
        { id: compBId, name: `Ann Co B ${suffix}`, code: `ACB_${suffix}`, type: 'NORMAL', isActive: true },
      ],
    })

    await db.user.createMany({
      data: [
        { id: superUserId, email: `ann_super_${suffix}@ed.test`, name: 'Ann Super', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: cadminUserId, email: `ann_ca_${suffix}@ed.test`, name: 'Ann CA', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrUserId, email: `ann_hr_${suffix}@ed.test`, name: 'Ann HR', role: 'HR', passwordHash: 'x', isActive: true },
        { id: mgrUserId, email: `ann_mgr_${suffix}@ed.test`, name: 'Ann Mgr', role: 'MANAGER', passwordHash: 'x', isActive: true },
        { id: empUserId, email: `ann_emp_${suffix}@ed.test`, name: 'Ann Emp', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: studentUserId, email: `ann_stu_${suffix}@ed.test`, name: 'Ann Stu', role: 'STUDENT', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: cadminUserId, companyId: compAId },
        { userId: hrUserId, companyId: compAId },
      ],
    })
  })

  afterAll(async () => {
    if (createdAnnouncementIds.length > 0) {
      await db.announcement.deleteMany({ where: { id: { in: createdAnnouncementIds } } })
    }
    await db.notification.deleteMany({ where: { userId: { in: userIds } } })
    await db.auditLog.deleteMany({ where: { userId: { in: userIds } } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: [cadminUserId, hrUserId] } } })
    await db.user.deleteMany({ where: { id: { in: userIds } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
  })

  it('preserves existing HR announcement creation and company scoping', async () => {
    currentAuthUser = { id: hrUserId, role: 'HR', employeeId: null, tokenVersion: 0 }

    const createRes = await createAnnouncementPOST(
      new Request('http://localhost:3001/api/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `HR Notice ${suffix}`,
          content: 'Company A update',
          companyId: compAId,
        }),
      })
    )
    expect(createRes.status).toBe(200)
    const created = await createRes.json()
    createdAnnouncementIds.push(created.data.id)

    const groupWideRes = await createAnnouncementPOST(
      new Request('http://localhost:3001/api/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `Forbidden Global ${suffix}`,
          content: 'Should fail for HR',
          companyId: null,
        }),
      })
    )
    expect(groupWideRes.status).toBe(403)
  })

  it('allows SUPER_ADMIN to edit an announcement and logs ANNOUNCEMENT_UPDATE audit', async () => {
    currentAuthUser = { id: superUserId, role: 'SUPER_ADMIN', employeeId: null, tokenVersion: 0 }

    const ann = await db.announcement.create({
      data: {
        title: `Original Title ${suffix}`,
        content: 'Original body content',
        companyId: compAId,
        createdById: superUserId,
      },
    })
    createdAnnouncementIds.push(ann.id)

    const patchRes = await updateAnnouncementPATCH(
      new Request(`http://localhost:3001/api/announcements/${ann.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `Updated Title ${suffix}`,
          content: 'Updated body content',
          companyId: compBId,
        }),
      }),
      { params: Promise.resolve({ id: ann.id }) }
    )
    expect(patchRes.status).toBe(200)
    const patchJson = await patchRes.json()
    expect(patchJson.data.title).toBe(`Updated Title ${suffix}`)
    expect(patchJson.data.content).toBe('Updated body content')
    expect(patchJson.data.companyId).toBe(compBId)

    const audit = await db.auditLog.findFirst({
      where: { userId: superUserId, action: 'ANNOUNCEMENT_UPDATE', entityId: ann.id },
    })
    expect(audit).not.toBeNull()
  })

  it('blocks COMPANY_ADMIN, HR, MANAGER, EMPLOYEE, and STUDENT from editing or archiving', async () => {
    currentAuthUser = { id: superUserId, role: 'SUPER_ADMIN', employeeId: null, tokenVersion: 0 }
    const ann = await db.announcement.create({
      data: {
        title: `Protected Notice ${suffix}`,
        content: 'Do not mutate',
        companyId: compAId,
        createdById: superUserId,
      },
    })
    createdAnnouncementIds.push(ann.id)

    const nonSuperRoles: Array<{ id: string; role: string }> = [
      { id: cadminUserId, role: 'COMPANY_ADMIN' },
      { id: hrUserId, role: 'HR' },
      { id: mgrUserId, role: 'MANAGER' },
      { id: empUserId, role: 'EMPLOYEE' },
      { id: studentUserId, role: 'STUDENT' },
    ]

    for (const actor of nonSuperRoles) {
      currentAuthUser = { id: actor.id, role: actor.role, employeeId: null, tokenVersion: 0 }

      const editRes = await updateAnnouncementPATCH(
        new Request(`http://localhost:3001/api/announcements/${ann.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Tampered',
            content: 'Tampered content',
            companyId: compAId,
          }),
        }),
        { params: Promise.resolve({ id: ann.id }) }
      )
      expect(editRes.status).toBe(403)

      const archiveRes = await archiveAnnouncementPOST(
        new Request(`http://localhost:3001/api/announcements/${ann.id}/archive`, { method: 'POST' }),
        { params: Promise.resolve({ id: ann.id }) }
      )
      expect(archiveRes.status).toBe(403)
    }

    const unchanged = await db.announcement.findUnique({ where: { id: ann.id } })
    expect(unchanged?.title).toBe(`Protected Notice ${suffix}`)
    expect(unchanged?.archivedAt).toBeNull()
  })

  it('archives an announcement without deleting it, hides it from GET feeds, and blocks re-edit/re-archive', async () => {
    currentAuthUser = { id: superUserId, role: 'SUPER_ADMIN', employeeId: null, tokenVersion: 0 }
    const ann = await db.announcement.create({
      data: {
        title: `Archive Me ${suffix}`,
        content: 'Temporary update',
        companyId: null,
        createdById: superUserId,
      },
    })
    createdAnnouncementIds.push(ann.id)

    const archiveRes = await archiveAnnouncementPOST(
      new Request(`http://localhost:3001/api/announcements/${ann.id}/archive`, { method: 'POST' }),
      { params: Promise.resolve({ id: ann.id }) }
    )
    expect(archiveRes.status).toBe(200)

    // Retained in DB with archivedAt + archivedById + audit log
    const retained = await db.announcement.findUnique({ where: { id: ann.id } })
    expect(retained).not.toBeNull()
    expect(retained?.archivedAt).not.toBeNull()
    expect(retained?.archivedById).toBe(superUserId)

    const audit = await db.auditLog.findFirst({
      where: { userId: superUserId, action: 'ANNOUNCEMENT_ARCHIVE', entityId: ann.id },
    })
    expect(audit).not.toBeNull()

    // Hidden from GET /api/announcements for both SUPER_ADMIN and HR
    const superListRes = await listAnnouncementsGET(new Request('http://localhost:3001/api/announcements'))
    const superListJson = await superListRes.json()
    expect(superListJson.data.some((a: { id: string }) => a.id === ann.id)).toBe(false)

    currentAuthUser = { id: hrUserId, role: 'HR', employeeId: null, tokenVersion: 0 }
    const hrListRes = await listAnnouncementsGET(new Request('http://localhost:3001/api/announcements'))
    const hrListJson = await hrListRes.json()
    expect(hrListJson.data.some((a: { id: string }) => a.id === ann.id)).toBe(false)

    // Archived announcement cannot be edited or archived again
    currentAuthUser = { id: superUserId, role: 'SUPER_ADMIN', employeeId: null, tokenVersion: 0 }
    const reEditRes = await updateAnnouncementPATCH(
      new Request(`http://localhost:3001/api/announcements/${ann.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'New', content: 'New', companyId: null }),
      }),
      { params: Promise.resolve({ id: ann.id }) }
    )
    expect(reEditRes.status).toBe(400)

    const reArchiveRes = await archiveAnnouncementPOST(
      new Request(`http://localhost:3001/api/announcements/${ann.id}/archive`, { method: 'POST' }),
      { params: Promise.resolve({ id: ann.id }) }
    )
    expect(reArchiveRes.status).toBe(400)
  })

  it('returns 404 for missing announcement IDs on edit and archive', async () => {
    currentAuthUser = { id: superUserId, role: 'SUPER_ADMIN', employeeId: null, tokenVersion: 0 }

    const editMissing = await updateAnnouncementPATCH(
      new Request('http://localhost:3001/api/announcements/missing_ann_id', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'X', content: 'Y', companyId: null }),
      }),
      { params: Promise.resolve({ id: 'missing_ann_id' }) }
    )
    expect(editMissing.status).toBe(404)

    const archiveMissing = await archiveAnnouncementPOST(
      new Request('http://localhost:3001/api/announcements/missing_ann_id/archive', { method: 'POST' }),
      { params: Promise.resolve({ id: 'missing_ann_id' }) }
    )
    expect(archiveMissing.status).toBe(404)
  })
})
