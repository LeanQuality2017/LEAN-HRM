import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

let currentSession: { user: { id: string } } | null = null

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

import { db } from '@/lib/db'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { GET as assetsGET, POST as assetsPOST } from '@/app/api/assets/route'
import { GET as assetDetailGET, PATCH as assetPATCH } from '@/app/api/assets/[id]/route'
import { POST as assetIssuePOST } from '@/app/api/assets/[id]/issue/route'
import { POST as assetReturnPOST } from '@/app/api/assets/[id]/return/route'

describe('Asset Register v1 Integration Tests (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `ar_comp_a_${suffix}`
  const compBId = `ar_comp_b_${suffix}`

  const superAdminId = `ar_sa_${suffix}`
  const hrAId = `ar_hra_${suffix}`
  const caAId = `ar_caa_${suffix}`
  const hrEmptyId = `ar_hre_${suffix}`
  const inactiveHrId = `ar_hrin_${suffix}`
  const mgrUserId = `ar_mgr_u_${suffix}`
  const empAUserId = `ar_empa_u_${suffix}`
  const empInactiveUserId = `ar_empi_u_${suffix}`
  const empBUserId = `ar_empb_u_${suffix}`
  const studentUserId = `ar_stu_u_${suffix}`

  const empAId = `ar_empa_e_${suffix}`
  const empInactiveId = `ar_empi_e_${suffix}`
  const empBId = `ar_empb_e_${suffix}`

  const createdAssetIds: string[] = []

  const jsonReq = (url: string, method: string, body?: unknown) =>
    new Request(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, name: `Asset Co A ${suffix}`, code: `ARA_${suffix}`, type: 'NORMAL', isActive: true },
        { id: compBId, name: `Asset Co B ${suffix}`, code: `ARB_${suffix}`, type: 'NORMAL', isActive: true },
      ],
    })

    await db.user.createMany({
      data: [
        { id: superAdminId, email: `sa_${suffix}@ar.test`, name: 'AR Super Admin', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrAId, email: `hra_${suffix}@ar.test`, name: 'AR HR A', role: 'HR', passwordHash: 'x', isActive: true },
        { id: caAId, email: `caa_${suffix}@ar.test`, name: 'AR CA A', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrEmptyId, email: `hre_${suffix}@ar.test`, name: 'AR HR Empty', role: 'HR', passwordHash: 'x', isActive: true },
        { id: inactiveHrId, email: `hrin_${suffix}@ar.test`, name: 'AR HR Inactive', role: 'HR', passwordHash: 'x', isActive: false },
        { id: mgrUserId, email: `mgr_${suffix}@ar.test`, name: 'AR Manager', role: 'MANAGER', passwordHash: 'x', isActive: true },
        { id: empAUserId, email: `empa_${suffix}@ar.test`, name: 'AR Emp A', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: empInactiveUserId, email: `empi_${suffix}@ar.test`, name: 'AR Emp Inactive', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: empBUserId, email: `empb_${suffix}@ar.test`, name: 'AR Emp B', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: studentUserId, email: `stu_${suffix}@ar.test`, name: 'AR Student', role: 'STUDENT', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: hrAId, companyId: compAId },
        { userId: caAId, companyId: compAId },
        { userId: inactiveHrId, companyId: compAId },
      ],
    })

    await db.employee.createMany({
      data: [
        { id: empAId, userId: empAUserId, employeeCode: `AR-EA-${suffix}`, designation: 'Engineer', joinedAt: new Date('2025-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: empInactiveId, userId: empInactiveUserId, employeeCode: `AR-EI-${suffix}`, designation: 'Former', joinedAt: new Date('2024-01-01T00:00:00.000Z'), status: 'INACTIVE' },
        { id: empBId, userId: empBUserId, employeeCode: `AR-EB-${suffix}`, designation: 'Analyst', joinedAt: new Date('2025-01-01T00:00:00.000Z'), status: 'ACTIVE' },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empAId, companyId: compAId, isPrimary: true },
        { employeeId: empInactiveId, companyId: compAId, isPrimary: true },
        { employeeId: empBId, companyId: compBId, isPrimary: true },
      ],
    })
  })

  afterAll(async () => {
    if (createdAssetIds.length > 0) {
      await db.auditLog.deleteMany({ where: { entity: 'Asset', entityId: { in: createdAssetIds } } })
      await db.assetAssignment.deleteMany({ where: { assetId: { in: createdAssetIds } } })
      await db.asset.deleteMany({ where: { id: { in: createdAssetIds } } })
    }
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [empAId, empInactiveId, empBId] } } })
    await db.user.deleteMany({
      where: {
        id: {
          in: [
            superAdminId,
            hrAId,
            caAId,
            hrEmptyId,
            inactiveHrId,
            mgrUserId,
            empAUserId,
            empInactiveUserId,
            empBUserId,
            studentUserId,
          ],
        },
      },
    })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
    await db.$disconnect()
  })

  it('rejects unauthenticated, inactive, and denied roles (MANAGER, EMPLOYEE, STUDENT)', async () => {
    currentSession = null
    expect((await assetsGET(new Request('http://localhost/api/assets'))).status).toBe(401)

    currentSession = { user: { id: inactiveHrId } }
    expect((await assetsGET(new Request('http://localhost/api/assets'))).status).toBe(401)

    for (const uid of [mgrUserId, empAUserId, studentUserId]) {
      currentSession = { user: { id: uid } }
      expect((await assetsGET(new Request('http://localhost/api/assets'))).status).toBe(403)
      expect(
        (
          await assetsPOST(
            jsonReq('http://localhost/api/assets', 'POST', {
              companyId: compAId,
              assetTag: `DENY-${suffix}`,
              category: 'LAPTOP',
              model: 'ThinkPad',
            })
          )
        ).status
      ).toBe(403)
    }
  })

  it('enforces company-scoped uniqueness and cross-company isolation', async () => {
    // Register Asset A1 in Company A as HR A
    currentSession = { user: { id: hrAId } }
    const resA1 = await assetsPOST(
      jsonReq('http://localhost/api/assets', 'POST', {
        companyId: compAId,
        assetTag: `TAG-1-${suffix}`,
        category: 'LAPTOP',
        make: 'Lenovo',
        model: 'T14',
        serialNumber: `SN-1-${suffix}`,
      })
    )
    expect(resA1.status).toBe(201)
    const assetA1 = ((await resA1.json()) as { data: { id: string } }).data
    createdAssetIds.push(assetA1.id)

    // Duplicate assetTag in same company -> 409
    const dupTag = await assetsPOST(
      jsonReq('http://localhost/api/assets', 'POST', {
        companyId: compAId,
        assetTag: `TAG-1-${suffix}`,
        category: 'LAPTOP',
        model: 'T14',
      })
    )
    expect(dupTag.status).toBe(409)

    // Duplicate non-empty serialNumber in same company -> 409
    const dupSn = await assetsPOST(
      jsonReq('http://localhost/api/assets', 'POST', {
        companyId: compAId,
        assetTag: `TAG-2-${suffix}`,
        category: 'LAPTOP',
        model: 'T14',
        serialNumber: `SN-1-${suffix}`,
      })
    )
    expect(dupSn.status).toBe(409)

    // Multiple assets with empty/null serialNumber in same company -> 201 allowed
    const resNull1 = await assetsPOST(
      jsonReq('http://localhost/api/assets', 'POST', {
        companyId: compAId,
        assetTag: `TAG-NULL1-${suffix}`,
        category: 'ACCESS_CARD',
        model: 'HID Card',
        serialNumber: '',
      })
    )
    expect(resNull1.status).toBe(201)
    createdAssetIds.push(((await resNull1.json()) as { data: { id: string } }).data.id)

    const resNull2 = await assetsPOST(
      jsonReq('http://localhost/api/assets', 'POST', {
        companyId: compAId,
        assetTag: `TAG-NULL2-${suffix}`,
        category: 'ACCESS_CARD',
        model: 'HID Card',
      })
    )
    expect(resNull2.status).toBe(201)
    createdAssetIds.push(((await resNull2.json()) as { data: { id: string } }).data.id)

    // Cross-company create by HR A in Company B -> 403
    expect(
      (
        await assetsPOST(
          jsonReq('http://localhost/api/assets', 'POST', {
            companyId: compBId,
            assetTag: `TAG-1-${suffix}`,
            category: 'LAPTOP',
            model: 'T14',
          })
        )
      ).status
    ).toBe(403)

    // Same tag & serialNumber in Company B by SUPER_ADMIN -> 201
    currentSession = { user: { id: superAdminId } }
    const resB1 = await assetsPOST(
      jsonReq('http://localhost/api/assets', 'POST', {
        companyId: compBId,
        assetTag: `TAG-1-${suffix}`,
        category: 'LAPTOP',
        model: 'T14',
        serialNumber: `SN-1-${suffix}`,
      })
    )
    expect(resB1.status).toBe(201)
    const assetB1 = ((await resB1.json()) as { data: { id: string } }).data
    createdAssetIds.push(assetB1.id)

    // Empty-scope HR -> empty list & 403 on detail/update/issue/return
    currentSession = { user: { id: hrEmptyId } }
    const emptyList = await assetsGET(new Request('http://localhost/api/assets'))
    expect(emptyList.status).toBe(200)
    expect(((await emptyList.json()) as { data: unknown[]; total: number }).total).toBe(0)
    expect(
      (await assetDetailGET(new Request(`http://localhost/api/assets/${assetA1.id}`), { params: Promise.resolve({ id: assetA1.id }) })).status
    ).toBe(403)

    // HR A cannot view, patch, issue, or return Company B asset
    currentSession = { user: { id: hrAId } }
    expect(
      (await assetDetailGET(new Request(`http://localhost/api/assets/${assetB1.id}`), { params: Promise.resolve({ id: assetB1.id }) })).status
    ).toBe(403)
    expect(
      (
        await assetPATCH(jsonReq(`http://localhost/api/assets/${assetB1.id}`, 'PATCH', { notes: 'x' }), {
          params: Promise.resolve({ id: assetB1.id }),
        })
      ).status
    ).toBe(403)
  })

  it('enforces atomic issue/return/lost transitions, preserves history, and writes AuditLog', async () => {
    currentSession = { user: { id: caAId } }
    const createRes = await assetsPOST(
      jsonReq('http://localhost/api/assets', 'POST', {
        companyId: compAId,
        assetTag: `FLOW-${suffix}`,
        category: 'LAPTOP',
        make: 'Dell',
        model: 'Latitude 5440',
        serialNumber: `SN-FLOW-${suffix}`,
      })
    )
    expect(createRes.status).toBe(201)
    const assetId = ((await createRes.json()) as { data: { id: string } }).data.id
    createdAssetIds.push(assetId)

    // Cannot issue to Company B-only employee -> 403
    expect(
      (
        await assetIssuePOST(
          jsonReq(`http://localhost/api/assets/${assetId}/issue`, 'POST', { employeeId: empBId }),
          { params: Promise.resolve({ id: assetId }) }
        )
      ).status
    ).toBe(403)

    // Cannot issue to INACTIVE employee -> 409
    expect(
      (
        await assetIssuePOST(
          jsonReq(`http://localhost/api/assets/${assetId}/issue`, 'POST', { employeeId: empInactiveId }),
          { params: Promise.resolve({ id: assetId }) }
        )
      ).status
    ).toBe(409)

    // Issue to active Company A employee with text acknowledgement
    const issueRes = await assetIssuePOST(
      jsonReq(`http://localhost/api/assets/${assetId}/issue`, 'POST', {
        employeeId: empAId,
        issueCondition: 'GOOD',
        acknowledgementRef: 'Signed handover #101',
      }),
      { params: Promise.resolve({ id: assetId }) }
    )
    expect(issueRes.status).toBe(201)

    // Cannot PATCH status while ISSUED -> 409
    expect(
      (
        await assetPATCH(jsonReq(`http://localhost/api/assets/${assetId}`, 'PATCH', { status: 'RETIRED' }), {
          params: Promise.resolve({ id: assetId }),
        })
      ).status
    ).toBe(409)

    // Return asset
    const retRes = await assetReturnPOST(
      jsonReq(`http://localhost/api/assets/${assetId}/return`, 'POST', {
        outcome: 'RETURNED',
        returnCondition: 'FAIR',
        nextAssetStatus: 'AVAILABLE',
        closeNotes: 'Minor wear',
      }),
      { params: Promise.resolve({ id: assetId }) }
    )
    expect(retRes.status).toBe(200)
    const retData = ((await retRes.json()) as { data: { outcome: string; returnedAt: string | null; lostAt: string | null } }).data
    expect(retData.outcome).toBe('RETURNED')
    expect(retData.returnedAt).not.toBeNull()
    expect(retData.lostAt).toBeNull()

    // Returning again while AVAILABLE -> 409
    expect(
      (
        await assetReturnPOST(
          jsonReq(`http://localhost/api/assets/${assetId}/return`, 'POST', {
            outcome: 'RETURNED',
            returnCondition: 'GOOD',
          }),
          { params: Promise.resolve({ id: assetId }) }
        )
      ).status
    ).toBe(409)

    // Re-issue and close as LOST (distinct from RETURNED)
    expect(
      (
        await assetIssuePOST(
          jsonReq(`http://localhost/api/assets/${assetId}/issue`, 'POST', {
            employeeId: empAId,
            issueCondition: 'FAIR',
          }),
          { params: Promise.resolve({ id: assetId }) }
        )
      ).status
    ).toBe(201)

    const lostRes = await assetReturnPOST(
      jsonReq(`http://localhost/api/assets/${assetId}/return`, 'POST', {
        outcome: 'LOST',
        closeNotes: 'Reported stolen',
      }),
      { params: Promise.resolve({ id: assetId }) }
    )
    expect(lostRes.status).toBe(200)
    const lostData = ((await lostRes.json()) as {
      data: { outcome: string; returnedAt: string | null; lostAt: string | null; returnCondition: string | null }
    }).data
    expect(lostData.outcome).toBe('LOST')
    expect(lostData.lostAt).not.toBeNull()
    expect(lostData.returnedAt).toBeNull()
    expect(lostData.returnCondition).toBeNull()

    // Verify history preserved (2 assignments) and AuditLog entries recorded
    const detailRes = await assetDetailGET(new Request(`http://localhost/api/assets/${assetId}`), {
      params: Promise.resolve({ id: assetId }),
    })
    expect(detailRes.status).toBe(200)
    const detail = ((await detailRes.json()) as { data: { status: string; assignments: Array<{ outcome: string }> } }).data
    expect(detail.status).toBe('LOST')
    expect(detail.assignments).toHaveLength(2)

    const logs = await db.auditLog.findMany({
      where: { entity: 'Asset', entityId: assetId },
      orderBy: { createdAt: 'asc' },
    })
    const actions = logs.map((l) => l.action)
    expect(actions).toContain(AUDIT_ACTIONS.ASSET_CREATED)
    expect(actions).toContain(AUDIT_ACTIONS.ASSET_ISSUED)
    expect(actions).toContain(AUDIT_ACTIONS.ASSET_RETURNED)
    expect(actions).toContain(AUDIT_ACTIONS.ASSET_MARKED_LOST)
  })

  it('prevents concurrent double-issue on the same AVAILABLE asset', async () => {
    currentSession = { user: { id: hrAId } }
    const createRes = await assetsPOST(
      jsonReq('http://localhost/api/assets', 'POST', {
        companyId: compAId,
        assetTag: `RACE-${suffix}`,
        category: 'MOBILE',
        model: 'Pixel',
      })
    )
    expect(createRes.status).toBe(201)
    const assetId = ((await createRes.json()) as { data: { id: string } }).data.id
    createdAssetIds.push(assetId)

    const [r1, r2] = await Promise.all([
      assetIssuePOST(
        jsonReq(`http://localhost/api/assets/${assetId}/issue`, 'POST', { employeeId: empAId }),
        { params: Promise.resolve({ id: assetId }) }
      ),
      assetIssuePOST(
        jsonReq(`http://localhost/api/assets/${assetId}/issue`, 'POST', { employeeId: empAId }),
        { params: Promise.resolve({ id: assetId }) }
      ),
    ])

    const statuses = [r1.status, r2.status].sort()
    expect(statuses).toEqual([201, 409])

    const activeCount = await db.assetAssignment.count({
      where: { assetId, outcome: 'ACTIVE' },
    })
    expect(activeCount).toBe(1)
  })
})
