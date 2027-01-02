import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'
import { ApiError } from '@/lib/api-auth'
import { mockStorageRoot } from '@/lib/documents/mock-storage'

const authState = vi.hoisted(() => ({
  current: {
    userId: '',
    role: 'SUPER_ADMIN',
    employeeId: null as string | null,
    email: 'admin@unihr.test',
    name: 'Test Admin',
  },
}))

vi.mock('@/lib/api-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-auth')>('@/lib/api-auth')
  return {
    ...actual,
    requireAuth: async (allowedRoles?: string[]) => {
      if (allowedRoles && !allowedRoles.includes(authState.current.role)) {
        throw new actual.ApiError(403, 'Forbidden')
      }
      return authState.current
    },
  }
})

import { GET as listDrafts, POST as createDraft } from '@/app/api/employee-drafts/route'
import {
  GET as getDraft,
  PATCH as patchDraft,
  DELETE as deleteDraft,
} from '@/app/api/employee-drafts/[id]/route'
import { POST as submitDraft } from '@/app/api/employee-drafts/[id]/submit/route'
import {
  GET as previewPhoto,
  POST as uploadPhoto,
  DELETE as removePhoto,
} from '@/app/api/employee-drafts/[id]/photo/route'
import { GET as listEmployees } from '@/app/api/employees/route'

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || ''
const hasIsolatedTestDb =
  dbUrl.includes('127.0.0.1:5433/unihr_test') || dbUrl.includes('localhost:5433/unihr_test')

describe.skipIf(!hasIsolatedTestDb)('E02C employee registration integration (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `e2c_${Date.now().toString().slice(-6)}`
  const createdDraftIds: string[] = []
  const createdEmployeeIds: string[] = []
  const createdUserIds: string[] = []

  let superAdminId = ''
  let companyIds: string[] = []

  function fullPayload(code: string, email: string, mobile: string) {
    return {
      employeeCode: code,
      firstName: 'Test',
      lastName: 'Hire',
      dateOfBirth: '1994-06-15',
      gender: 'FEMALE',
      maritalStatus: 'SINGLE',
      bloodGroup: 'O+',
      primaryCompanyId: companyIds[0],
      companyIds: companyIds.slice(0, 2),
      officialEmail: email,
      primaryMobile: mobile,
      permanentAddress: {
        line1: '10 Anna Salai',
        city: 'Chennai',
        district: 'Chennai',
        state: 'Tamil Nadu',
        postalCode: '600002',
        country: 'India',
      },
      sameAsPermanent: true,
      emergencyContacts: [
        { name: 'Emergency Contact', relationship: 'Parent', mobile: '+919999900099' },
      ],
    }
  }

  beforeAll(async () => {
    const admin = await prisma.user.create({
      data: {
        email: `e2c.sa.${suffix}@unihr.test`,
        name: `E02C Super Admin ${suffix}`,
        role: 'SUPER_ADMIN',
        passwordHash: 'unused-test-hash',
        isActive: true,
      },
    })
    createdUserIds.push(admin.id)

    const companyA = await prisma.company.create({
      data: {
        name: `E02C Test Co A ${suffix}`,
        code: `E2CA_${suffix}`.slice(0, 20),
        type: 'NORMAL',
        isActive: true,
      },
    })
    const companyB = await prisma.company.create({
      data: {
        name: `E02C Test Co B ${suffix}`,
        code: `E2CB_${suffix}`.slice(0, 20),
        type: 'NORMAL',
        isActive: true,
      },
    })
    superAdminId = admin.id
    companyIds = [companyA.id, companyB.id]
    authState.current = {
      userId: superAdminId,
      role: 'SUPER_ADMIN',
      employeeId: null,
      email: admin.email,
      name: admin.name,
    }
  })

  afterAll(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    })
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { entityId: { in: [...createdDraftIds, ...createdEmployeeIds] } },
          { userId: { in: createdUserIds } },
        ],
      },
    })
    await prisma.employeeRegistrationDraft.deleteMany({
      where: {
        OR: [
          { id: { in: createdDraftIds } },
          ...(superAdminId ? [{ createdById: superAdminId }, { updatedById: superAdminId }] : []),
        ],
      },
    })
    await prisma.employeeCompanyAssignment.deleteMany({
      where: { OR: [{ employeeId: { in: createdEmployeeIds } }, { companyId: { in: companyIds } }] },
    })
    await prisma.userCompanyScope.deleteMany({
      where: { companyId: { in: companyIds } },
    })
    await prisma.employee.deleteMany({
      where: { id: { in: createdEmployeeIds } },
    })
    await prisma.user.deleteMany({
      where: { id: { in: createdUserIds } },
    })
    await prisma.company.deleteMany({
      where: { id: { in: companyIds } },
    })
    await prisma.$disconnect()
  })

  it('denies non-SUPER_ADMIN roles and leaves DB unchanged', async () => {
    const deniedCode = `E2C-DENY-${suffix}`.toUpperCase()
    const deniedEmail = `denied.${suffix}@unihr.test`
    const deniedName = `Denied_${suffix}`
    for (const role of ['COMPANY_ADMIN', 'HR', 'EMPLOYEE']) {
      authState.current = { ...authState.current, role }
      const r1 = await listDrafts()
      const r2 = await createDraft(
        new Request('http://localhost/api/employee-drafts', {
          method: 'POST',
          body: JSON.stringify({
            data: {
              employeeCode: deniedCode,
              officialEmail: deniedEmail,
              firstName: deniedName,
            },
          }),
        })
      )
      expect(r1.status).toBe(403)
      expect(r2.status).toBe(403)
    }
    authState.current = { ...authState.current, role: 'SUPER_ADMIN' }
    expect(
      await prisma.employeeRegistrationDraft.count({
        where: {
          OR: [
            { reservedCode: deniedCode },
            { officialEmail: deniedEmail },
            { displayName: { contains: deniedName } },
            { createdById: superAdminId },
          ],
        },
      })
    ).toBe(0)
  })

  it('creates draft without creating User/Employee/Invite, enforces optimistic locking, and rejects forged photos', async () => {
    const draftCode = `E2C-DRF-${suffix}`.toUpperCase()
    const draftEmail = `drafty.${suffix}@unihr.test`
    const draftMobile = `+9189${Date.now().toString().slice(-8)}`

    const createRes = await createDraft(
      new Request('http://localhost/api/employee-drafts', {
        method: 'POST',
        body: JSON.stringify({
          currentStep: 1,
          data: {
            firstName: 'Drafty',
            employeeCode: draftCode,
            officialEmail: draftEmail,
            primaryMobile: draftMobile,
          },
        }),
      })
    )
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as { data: { id: string; version: number } }
    createdDraftIds.push(created.data.id)
    expect(created.data.version).toBe(1)

    expect(
      await prisma.user.count({
        where: { OR: [{ email: draftEmail }, { phone: draftMobile }] },
      })
    ).toBe(0)
    expect(
      await prisma.employee.count({
        where: {
          OR: [
            { employeeCode: draftCode },
            { user: { email: draftEmail } },
            { user: { phone: draftMobile } },
          ],
        },
      })
    ).toBe(0)
    expect(
      await prisma.employeeActivationInvitation.count({
        where: { OR: [{ email: draftEmail }, { createdById: superAdminId }] },
      })
    ).toBe(0)
    const draftRow = await prisma.employeeRegistrationDraft.findUnique({
      where: { id: created.data.id },
      select: { status: true, convertedEmployeeId: true },
    })
    expect(draftRow?.status).toBe('DRAFT')
    expect(draftRow?.convertedEmployeeId).toBeNull()

    // Save v1 -> v2
    const patch1 = await patchDraft(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          currentStep: 2,
          expectedVersion: 1,
          data: { lastName: 'Person' },
        }),
      }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(patch1.status).toBe(200)

    // Stale save using v1 must return 409 STALE_DRAFT
    const stalePatch = await patchDraft(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          currentStep: 2,
          expectedVersion: 1,
          data: { firstName: 'ShouldNotOverwrite' },
        }),
      }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(stalePatch.status).toBe(409)

    // Reject forged non-image photo
    const fd = new FormData()
    fd.append('file', new File(['<svg>bad</svg>'], 'fake.png', { type: 'image/png' }))
    fd.append('expectedVersion', '2')
    const badPhoto = await uploadPhoto(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}/photo`, {
        method: 'POST',
        body: fd,
      }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(badPhoto.status).toBe(400)

    // Reject oversized photo (>2MB)
    const bigBytes = new Uint8Array(2 * 1024 * 1024 + 10)
    bigBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const bigFd = new FormData()
    bigFd.append('file', new File([bigBytes], 'big.png', { type: 'image/png' }))
    bigFd.append('expectedVersion', '2')
    const bigRes = await uploadPhoto(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}/photo`, {
        method: 'POST',
        body: bigFd,
      }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(bigRes.status).toBe(413)

    // Valid PNG upload (v2 -> v3), preview, stale-version conflict, replace (v3 -> v4), remove (v4 -> v5)
    const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2])
    const okFd = new FormData()
    okFd.append('file', new File([validPng], 'ok.png', { type: 'image/png' }))
    okFd.append('expectedVersion', '2')
    const okPhoto = await uploadPhoto(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}/photo`, {
        method: 'POST',
        body: okFd,
      }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(okPhoto.status).toBe(200)
    const okPhotoJson = (await okPhoto.json()) as { data: { version: number; hasPhoto: boolean } }
    expect(okPhotoJson.data.hasPhoto).toBe(true)
    expect(okPhotoJson.data.version).toBe(3)

    // Preview allowed for SUPER_ADMIN, denied for HR
    const previewOk = await previewPhoto(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}/photo`),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(previewOk.status).toBe(200)
    expect(previewOk.headers.get('content-type')).toBe('image/png')

    authState.current = { ...authState.current, role: 'HR' }
    const previewDenied = await previewPhoto(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}/photo`),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(previewDenied.status).toBe(403)
    authState.current = { ...authState.current, role: 'SUPER_ADMIN' }

    // Stale version on upload & remove must fail with 409
    const staleFd = new FormData()
    staleFd.append('file', new File([validPng], 'ok2.png', { type: 'image/png' }))
    staleFd.append('expectedVersion', '2')
    const staleUpload = await uploadPhoto(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}/photo`, {
        method: 'POST',
        body: staleFd,
      }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(staleUpload.status).toBe(409)

    const staleRemove = await removePhoto(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}/photo?expectedVersion=2`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(staleRemove.status).toBe(409)

    // Replace with valid JPEG (v3 -> v4)
    const validJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 1])
    const repFd = new FormData()
    repFd.append('file', new File([validJpg], 'rep.jpg', { type: 'image/jpeg' }))
    repFd.append('expectedVersion', '3')
    const repRes = await uploadPhoto(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}/photo`, {
        method: 'POST',
        body: repFd,
      }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(repRes.status).toBe(200)

    // Remove photo with current version (v4 -> v5)
    const rmRes = await removePhoto(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}/photo?expectedVersion=4`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(rmRes.status).toBe(200)

    // Verify GET returns merged data without overwriting
    const resumed = await getDraft(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}`),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    const resumedJson = (await resumed.json()) as {
      data: { payload: { firstName?: string; lastName?: string }; hasPhoto: boolean; version: number }
    }
    expect(resumedJson.data.payload.firstName).toBe('Drafty')
    expect(resumedJson.data.payload.lastName).toBe('Person')
    expect(resumedJson.data.hasPhoto).toBe(false)
    expect(resumedJson.data.version).toBe(5)

    // Discard draft with stale version -> 409, then current version -> 200
    const staleDel = await deleteDraft(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}?expectedVersion=2`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(staleDel.status).toBe(409)

    const delRes = await deleteDraft(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}?expectedVersion=5`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(delRes.status).toBe(200)
  })

  it('validates photo upload Content-Type, multipart boundary, and storage/auth guards with zero side effects', async () => {
    const draftCode = `E2C-PH-${suffix}`.toUpperCase()
    const draftEmail = `photo.guard.${suffix}@unihr.test`
    const createRes = await createDraft(
      new Request('http://localhost/api/employee-drafts', {
        method: 'POST',
        body: JSON.stringify({
          currentStep: 1,
          data: { firstName: 'Photo', lastName: 'Guard', employeeCode: draftCode, officialEmail: draftEmail },
        }),
      })
    )
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as { data: { id: string; version: number } }
    const draftId = created.data.id
    createdDraftIds.push(draftId)
    const photoUrl = `http://localhost/api/employee-drafts/${draftId}/photo`
    const draftStorageDir = path.join(mockStorageRoot(), 'employee-photos', `draft-${draftId}`)
    const initialAuditCount = await prisma.auditLog.count({
      where: { OR: [{ entityId: draftId }, { userId: superAdminId }] },
    })

    // 1. Auth & storage guard order preserved before body parsing (even for JSON POST)
    authState.current = { ...authState.current, role: 'HR' }
    const deniedJsonRes = await uploadPhoto(
      new Request(photoUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      { params: Promise.resolve({ id: draftId }) }
    )
    expect(deniedJsonRes.status).toBe(403)
    authState.current = { ...authState.current, role: 'SUPER_ADMIN' }

    const prevDisableMock = process.env.DISABLE_MOCK_STORAGE
    process.env.DISABLE_MOCK_STORAGE = 'true'
    try {
      const storageOffRes = await uploadPhoto(
        new Request(photoUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }),
        { params: Promise.resolve({ id: draftId }) }
      )
      expect(storageOffRes.status).toBe(503)
    } finally {
      if (prevDisableMock === undefined) {
        delete process.env.DISABLE_MOCK_STORAGE
      } else {
        process.env.DISABLE_MOCK_STORAGE = prevDisableMock
      }
    }

    // 2. Invalid Content-Type and malformed multipart bodies must return 400 (never 500 or leaked parser details)
    const missingCtReq = new Request(photoUrl, { method: 'POST' })
    expect(missingCtReq.headers.get('content-type')).toBeNull()

    const missingFileFd = new FormData()
    missingFileFd.set('expectedVersion', '1')

    const invalidCases: Array<{ label: string; req: Request }> = [
      {
        label: 'JSON POST',
        req: new Request(photoUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }),
      },
      { label: 'Missing Content-Type', req: missingCtReq },
      {
        label: 'Unsupported text/plain',
        req: new Request(photoUrl, {
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: 'hello',
        }),
      },
      {
        label: 'Unsupported application/x-www-form-urlencoded',
        req: new Request(photoUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: 'expectedVersion=1',
        }),
      },
      {
        label: 'Spoofed media type multipart/form-data-evil',
        req: new Request(photoUrl, {
          method: 'POST',
          headers: { 'content-type': 'multipart/form-data-evil; boundary=abc' },
          body: '--abc--\r\n',
        }),
      },
      {
        label: 'Malformed multipart missing boundary',
        req: new Request(photoUrl, {
          method: 'POST',
          headers: { 'content-type': 'multipart/form-data' },
          body: '--x',
        }),
      },
      {
        label: 'Malformed multipart empty boundary',
        req: new Request(photoUrl, {
          method: 'POST',
          headers: { 'content-type': 'multipart/form-data; boundary=' },
          body: '--x',
        }),
      },
      {
        label: 'Malformed multipart quoted empty boundary',
        req: new Request(photoUrl, {
          method: 'POST',
          headers: { 'content-type': 'multipart/form-data; boundary=""' },
          body: '--x',
        }),
      },
      {
        label: 'Malformed multipart invalid boundary/body',
        req: new Request(photoUrl, {
          method: 'POST',
          headers: { 'content-type': 'multipart/form-data; boundary=invalid' },
          body: 'not valid multipart',
        }),
      },
      {
        label: 'Malformed multipart xboundary lookalike',
        req: new Request(photoUrl, {
          method: 'POST',
          headers: { 'content-type': 'multipart/form-data; xboundary=abc' },
          body: '--abc--\r\n',
        }),
      },
      {
        label: 'Valid multipart missing file',
        req: new Request(photoUrl, { method: 'POST', body: missingFileFd }),
      },
    ]

    for (const c of invalidCases) {
      const res = await uploadPhoto(c.req, { params: Promise.resolve({ id: draftId }) })
      const body = (await res.json()) as { error?: string }
      expect(res.status, `${c.label} returned ${res.status} (${body.error ?? ''})`).toBe(400)
      expect(body.error, `${c.label} missing error string`).toBeTruthy()
      expect(body.error?.toLowerCase()).not.toContain('typeerror')
      expect(body.error?.toLowerCase()).not.toContain('undici')
      expect(body.error?.toLowerCase()).not.toContain('failed to parse')
      expect(body.error?.toLowerCase()).not.toContain('content-type was not one of')
    }

    // Rejected payloads must leave DB, audits, and mock storage untouched
    const unchanged = await prisma.employeeRegistrationDraft.findUnique({
      where: { id: draftId },
      select: { version: true, photoFileKey: true, photoMime: true, photoSize: true },
    })
    expect(unchanged).toEqual({
      version: 1,
      photoFileKey: null,
      photoMime: null,
      photoSize: null,
    })
    expect(
      await prisma.auditLog.count({
        where: { OR: [{ entityId: draftId }, { userId: superAdminId }] },
      })
    ).toBe(initialAuditCount)
    expect(fs.existsSync(draftStorageDir)).toBe(false)

    // 3. Non-parser exceptions from req.formData() must NOT be swallowed as 400
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const nonParserReq = new Request(photoUrl, {
        method: 'POST',
        headers: { 'content-type': 'multipart/form-data; boundary=abc' },
        body: '--abc--\r\n',
      })
      vi.spyOn(nonParserReq, 'formData').mockRejectedValue(new Error('boom-non-parser'))
      const errRes = await uploadPhoto(nonParserReq, { params: Promise.resolve({ id: draftId }) })
      const errJson = (await errRes.json()) as { error?: string }
      expect(errRes.status).toBe(500)
      expect(errJson.error).toBe('Internal server error')
    } finally {
      errSpy.mockRestore()
    }

    // 4. Valid multipart with quoted boundary + extra parameter and case-insensitive media type
    const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2])
    const boundary = '---opt04n4-quoted'
    const head = Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="expectedVersion"\r\n\r\n1\r\n` +
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="test.png"\r\n` +
        `Content-Type: image/png\r\n\r\n`,
      'utf8'
    )
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8')
    const rawMultipart = Buffer.concat([head, Buffer.from(validPng), tail])

    const quotedRes = await uploadPhoto(
      new Request(photoUrl, {
        method: 'POST',
        headers: { 'content-type': `MULTIPART/FORM-DATA; charset=utf-8; boundary="${boundary}"` },
        body: rawMultipart,
      }),
      { params: Promise.resolve({ id: draftId }) }
    )
    expect(quotedRes.status).toBe(200)
    const quotedJson = (await quotedRes.json()) as { data: { version: number; hasPhoto: boolean } }
    expect(quotedJson.data.hasPhoto).toBe(true)
    expect(quotedJson.data.version).toBe(2)

    const previewRes = await previewPhoto(new Request(photoUrl), {
      params: Promise.resolve({ id: draftId }),
    })
    expect(previewRes.status).toBe(200)
    expect(previewRes.headers.get('content-type')).toBe('image/png')
    const previewBytes = new Uint8Array(await previewRes.arrayBuffer())
    expect(previewBytes).toEqual(validPng)

    // Cleanup uploaded draft photo
    const cleanupRes = await removePhoto(new Request(`${photoUrl}?expectedVersion=2`, { method: 'DELETE' }), {
      params: Promise.resolve({ id: draftId }),
    })
    expect(cleanupRes.status).toBe(200)
  })

  it('atomically submits registration as inactive unprovisioned EMPLOYEE with no invitation and redacts audit values', async () => {
    const code = `E2CI-${suffix}`.toUpperCase()
    const email = `e2ci.${suffix}@unihr.test`
    const mobile = `+9188${Date.now().toString().slice(-8)}`

    const createRes = await createDraft(
      new Request('http://localhost/api/employee-drafts', {
        method: 'POST',
        body: JSON.stringify({ currentStep: 5, data: fullPayload(code, email, mobile) }),
      })
    )
    const created = (await createRes.json()) as { data: { id: string; version: number } }
    createdDraftIds.push(created.data.id)

    const submitRes = await submitDraft(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ expectedVersion: created.data.version }),
      }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(submitRes.status).toBe(201)
    const submitted = (await submitRes.json()) as {
      data: { employeeId: string; userId: string; employeeCode: string; loginProvisioned: boolean }
    }
    createdEmployeeIds.push(submitted.data.employeeId)
    createdUserIds.push(submitted.data.userId)

    const user = await prisma.user.findUnique({ where: { id: submitted.data.userId } })
    expect(user?.role).toBe('EMPLOYEE')
    expect(user?.isActive).toBe(false)
    expect(user?.passwordHash).toBe('')

    // No automatic activation invitation
    const invCount = await prisma.employeeActivationInvitation.count({
      where: { employeeId: submitted.data.employeeId },
    })
    expect(invCount).toBe(0)

    // No payroll records created
    const payrollCount = await prisma.payroll.count({
      where: { employeeId: submitted.data.employeeId },
    })
    expect(payrollCount).toBe(0)

    // Audit entry exists and does NOT contain sensitive personal values
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'EMPLOYEE_REGISTER', entityId: submitted.data.employeeId },
    })
    expect(audit).toBeTruthy()
    const metaStr = JSON.stringify(audit?.meta ?? {})
    expect(metaStr).not.toContain(email)
    expect(metaStr).not.toContain(mobile)
    expect(metaStr).not.toContain('1994-06-15')
    expect(metaStr).not.toContain('Anna Salai')

    // Re-submit must fail with 409
    const dupSubmit = await submitDraft(
      new Request(`http://localhost/api/employee-drafts/${created.data.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ expectedVersion: created.data.version + 1 }),
      }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(dupSubmit.status).toBe(409)
  })

  it('prevents concurrent duplicate submissions across two drafts via advisory locks', async () => {
    const code = `E2CR-${suffix}`.toUpperCase()
    const email = `e2cr.${suffix}@unihr.test`
    const mobile = `+9177${Date.now().toString().slice(-8)}`
    const payload = fullPayload(code, email, mobile)

    const [d1Res, d2Res] = await Promise.all([
      createDraft(new Request('http://localhost/api/employee-drafts', { method: 'POST', body: JSON.stringify({ data: payload }) })),
      createDraft(new Request('http://localhost/api/employee-drafts', { method: 'POST', body: JSON.stringify({ data: payload }) })),
    ])
    const d1 = (await d1Res.json()) as { data: { id: string; version: number } }
    const d2 = (await d2Res.json()) as { data: { id: string; version: number } }
    createdDraftIds.push(d1.data.id, d2.data.id)

    const [s1, s2] = await Promise.all([
      submitDraft(
        new Request(`http://localhost/api/employee-drafts/${d1.data.id}/submit`, {
          method: 'POST',
          body: JSON.stringify({ expectedVersion: d1.data.version }),
        }),
        { params: Promise.resolve({ id: d1.data.id }) }
      ),
      submitDraft(
        new Request(`http://localhost/api/employee-drafts/${d2.data.id}/submit`, {
          method: 'POST',
          body: JSON.stringify({ expectedVersion: d2.data.version }),
        }),
        { params: Promise.resolve({ id: d2.data.id }) }
      ),
    ])

    const statuses = [s1.status, s2.status].sort((a, b) => a - b)
    expect(statuses).toEqual([201, 409])

    const winnerRes = s1.status === 201 ? s1 : s2
    const winnerJson = (await winnerRes.json()) as { data: { employeeId: string; userId: string } }
    createdEmployeeIds.push(winnerJson.data.employeeId)
    createdUserIds.push(winnerJson.data.userId)
    expect(ApiError).toBeDefined()
  })

  it('rejects separate duplicate code, email, and normalized mobile, handles same-draft race, rollback, and hides sensitive fields in GET /api/employees', async () => {
    const baseCode = `E2CD-${suffix}`.toUpperCase()
    const baseEmail = `e2cd.${suffix}@unihr.test`
    const baseMobileRaw = `+91 76${Date.now().toString().slice(-8)}`
    const baseMobileNorm = baseMobileRaw.replace(/\s+/g, '')

    // Register base employee
    const dBaseRes = await createDraft(
      new Request('http://localhost/api/employee-drafts', {
        method: 'POST',
        body: JSON.stringify({ data: fullPayload(baseCode, baseEmail, baseMobileRaw) }),
      })
    )
    const dBase = (await dBaseRes.json()) as { data: { id: string; version: number } }
    createdDraftIds.push(dBase.data.id)
    const sBase = await submitDraft(
      new Request(`http://localhost/api/employee-drafts/${dBase.data.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ expectedVersion: dBase.data.version }),
      }),
      { params: Promise.resolve({ id: dBase.data.id }) }
    )
    expect(sBase.status).toBe(201)
    const baseJson = (await sBase.json()) as { data: { employeeId: string; userId: string } }
    createdEmployeeIds.push(baseJson.data.employeeId)
    createdUserIds.push(baseJson.data.userId)

    // 1. Separate duplicate code, email, normalized mobile
    const dupCases = [
      { label: 'code', p: fullPayload(baseCode, `u1.${suffix}@unihr.test`, `+9171${Date.now().toString().slice(-8)}`), key: 'employeeCode' },
      { label: 'email', p: fullPayload(`E2CE-${suffix}`, baseEmail, `+9172${Date.now().toString().slice(-8)}`), key: 'officialEmail' },
      { label: 'mobile', p: fullPayload(`E2CF-${suffix}`, `u3.${suffix}@unihr.test`, baseMobileNorm), key: 'primaryMobile' },
    ]
    for (const c of dupCases) {
      const dr = await createDraft(
        new Request('http://localhost/api/employee-drafts', {
          method: 'POST',
          body: JSON.stringify({ data: c.p }),
        })
      )
      const dj = (await dr.json()) as { data: { id: string; version: number } }
      createdDraftIds.push(dj.data.id)
      const sr = await submitDraft(
        new Request(`http://localhost/api/employee-drafts/${dj.data.id}/submit`, {
          method: 'POST',
          body: JSON.stringify({ expectedVersion: dj.data.version }),
        }),
        { params: Promise.resolve({ id: dj.data.id }) }
      )
      expect(sr.status).toBe(409)
      const sj = (await sr.json()) as { fieldErrors?: Record<string, string> }
      expect(sj.fieldErrors?.[c.key]).toBeTruthy()
    }

    // 2. Same-draft concurrent submit -> [201, 409]
    const sameRes = await createDraft(
      new Request('http://localhost/api/employee-drafts', {
        method: 'POST',
        body: JSON.stringify({
          data: fullPayload(`E2CS-${suffix}`, `same.${suffix}@unihr.test`, `+9173${Date.now().toString().slice(-8)}`),
        }),
      })
    )
    const same = (await sameRes.json()) as { data: { id: string; version: number } }
    createdDraftIds.push(same.data.id)
    const [cs1, cs2] = await Promise.all([
      submitDraft(
        new Request(`http://localhost/api/employee-drafts/${same.data.id}/submit`, {
          method: 'POST',
          body: JSON.stringify({ expectedVersion: same.data.version }),
        }),
        { params: Promise.resolve({ id: same.data.id }) }
      ),
      submitDraft(
        new Request(`http://localhost/api/employee-drafts/${same.data.id}/submit`, {
          method: 'POST',
          body: JSON.stringify({ expectedVersion: same.data.version }),
        }),
        { params: Promise.resolve({ id: same.data.id }) }
      ),
    ])
    expect([cs1.status, cs2.status].sort((a, b) => a - b)).toEqual([201, 409])
    const sameWinner = cs1.status === 201 ? cs1 : cs2
    const sameWinnerJson = (await sameWinner.json()) as { data: { employeeId: string; userId: string } }
    createdEmployeeIds.push(sameWinnerJson.data.employeeId)
    createdUserIds.push(sameWinnerJson.data.userId)

    // 3. Rollback on invalid company -> no orphaned User/Employee
    const rbCode = `E2CX-${suffix}`.toUpperCase()
    const rbEmail = `rb.${suffix}@unihr.test`
    const rbMobile = `+9174${Date.now().toString().slice(-8)}`
    const badCompRes = await createDraft(
      new Request('http://localhost/api/employee-drafts', {
        method: 'POST',
        body: JSON.stringify({
          data: {
            ...fullPayload(rbCode, rbEmail, rbMobile),
            primaryCompanyId: 'nonexistent-company-id',
            companyIds: ['nonexistent-company-id'],
          },
        }),
      })
    )
    const badComp = (await badCompRes.json()) as { data: { id: string; version: number } }
    createdDraftIds.push(badComp.data.id)
    const rbSubmit = await submitDraft(
      new Request(`http://localhost/api/employee-drafts/${badComp.data.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ expectedVersion: badComp.data.version }),
      }),
      { params: Promise.resolve({ id: badComp.data.id }) }
    )
    expect(rbSubmit.status).toBe(400)
    expect(
      await prisma.user.count({
        where: { OR: [{ email: rbEmail }, { phone: rbMobile }] },
      })
    ).toBe(0)
    expect(
      await prisma.employee.count({
        where: {
          OR: [
            { employeeCode: rbCode },
            { user: { email: rbEmail } },
            { user: { phone: rbMobile } },
          ],
        },
      })
    ).toBe(0)
    const badCompDraft = await prisma.employeeRegistrationDraft.findUnique({
      where: { id: badComp.data.id },
      select: { status: true, convertedEmployeeId: true },
    })
    expect(badCompDraft?.status).toBe('DRAFT')
    expect(badCompDraft?.convertedEmployeeId).toBeNull()

    // 4. Verify GET /api/employees does NOT leak sensitive E02C fields
    const listRes = await listEmployees(new Request(`http://localhost/api/employees?q=${baseCode}`))
    expect(listRes.status).toBe(200)
    const listJson = (await listRes.json()) as { data: Array<Record<string, unknown>> }
    const row = listJson.data.find((r) => r.employeeCode === baseCode)
    expect(row).toBeTruthy()
    for (const secret of [
      'dateOfBirth',
      'personalEmail',
      'alternatePhone',
      'permanentAddress',
      'currentAddress',
      'emergencyContacts',
      'photoFileKey',
      'photoMime',
    ]) {
      expect(row?.[secret]).toBeUndefined()
    }
  })
})
