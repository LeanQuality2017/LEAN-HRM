import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { POST as candidate } from '@/app/api/placements/candidates/route'
import { PATCH as editCandidate } from '@/app/api/placements/candidates/[id]/route'
import { POST as recruiter } from '@/app/api/placements/recruiters/route'
import { POST as reminders } from '@/app/api/placements/followups/reminders/route'
import { POST as hire } from '@/app/api/placements/hiring-companies/route'
import { POST as refer } from '@/app/api/placements/referrals/route'
import { PATCH as stage } from '@/app/api/placements/referrals/[id]/route'
import { POST as schedule } from '@/app/api/placements/referrals/[id]/interviews/route'
import { PATCH as feedback } from '@/app/api/placements/interviews/[id]/route'
import { POST as offer } from '@/app/api/placements/offers/route'
import { PATCH as decide } from '@/app/api/placements/offers/[id]/route'
import { GET as download } from '@/app/api/placements/export/route'
import { POST as follow } from '@/app/api/placements/followups/route'
import { PATCH as patchLegacyPlacement } from '@/app/api/placements/route'
import { GET as dashboardGET } from '@/app/api/placements/dashboard/route'

process.env.ENABLE_DEMO_MODULES = 'true'
const companyId = 'pl' + crypto.randomUUID()
const studentId = 's' + companyId
const user = { id: 'u' + companyId, role: 'COMPANY_ADMIN', employeeId: null }
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user }) }))

const req = (body: object, method = 'POST') => new Request('http://localhost/api/placements', { method, body: JSON.stringify(body) })
const ctx = (id: string) => ({params: Promise.resolve({id})})
async function saved(response: Response) {
  const json = await response.json()
  expect(response.ok, json.error).toBe(true)
  return json.data
}

beforeAll(async () => {
  expect(new URL(process.env.TEST_DATABASE_URL!).pathname).toBe('/unihr_test')
  await db.company.create({data:{id:companyId, code:companyId, name:'Synthetic Institute',type:'INSTITUTE'}})
  await db.user.create({data:{id:user.id, email:user.id+'@test.local', name:'Placement Staff',role:user.role,passwordHash:'x'}})
  await db.userCompanyScope.create({data:{companyId,userId:user.id}})
  await db.student.create({data:{id:studentId,companyId,code:studentId,name:'Test learner', status:'IN_TRAINING'}})
})
afterAll(async () => {
  await db.document.deleteMany({where:{ownerId:studentId}})
  await db.placementFollowUp.deleteMany({where:{companyId}})
  await db.placementInterview.deleteMany({where:{companyId}})
  await db.placementOffer.deleteMany({where:{companyId}})
  await db.placementReferral.deleteMany({where:{companyId}})
  await db.recruiter.deleteMany({where:{companyId}})
  await db.externalCandidate.deleteMany({where:{companyId}})
  await db.hiringCompany.deleteMany({where:{companyId}})
  await db.student.deleteMany({where:{companyId}})
  await db.userCompanyScope.deleteMany({where:{companyId}})
  await db.user.deleteMany({where:{id:user.id}})
  await db.company.deleteMany({where:{id:companyId}})
})

it('enforces readiness, scoped export and confirmed joining without blocking later opportunities',async()=>{
  const partner = await saved(await hire(req({companyId,name:'Sample employer'})))
  const input = {companyId, studentId,hiringCompanyId:partner.id,role:'Developer'}
  expect((await refer(req(input))).status).toBe(409)
  await db.document.create({data:{ownerId:studentId,ownerType:'STUDENT',type:'RESUME',mime:'application/pdf',size:30,fileKey:studentId}})
  const referrals = await Promise.all([refer(req(input)),refer(req(input))])
  expect(referrals.map(r=>r.status).sort()).toEqual([200,409])
  const ref = await saved(referrals.find(r=>r.ok)!)
  const change = (body:object)=>stage(req(body,'PATCH'),ctx(ref.id))
  await saved(await change({status:'SHORTLISTED'}))
  const round = ()=>schedule(req({scheduledAt:new Date().toISOString(),mode:'VIDEO',interviewer:'Test interviewer'}),ctx(ref.id))
  expect((await round()).status).toBe(409)
  await saved(await change({earlyInterviewApproved:true,earlyInterviewReason:'Staff review'}))
  const meeting = await saved(await round())
  await saved(await feedback(req({status:'COMPLETED',result:'SELECTED',feedback:'Passed practical'},'PATCH'),ctx(meeting.id)))
  await saved(await follow(req({referralId:ref.id,dueAt:new Date().toISOString(),note:'Check decision'})))
  const dispatches = await Promise.all([reminders(),reminders()])
  const counts = await Promise.all(dispatches.map(async res=>(await saved(res)).reminders))
  expect(counts.sort()).toEqual([0,1])
  const job = await saved(await offer(req({referralId:ref.id,annualCtcInr:'450000.50'})))
  await saved(await decide(req({status:'OFFER_ACCEPTED'},'PATCH'),ctx(job.id)))
  const student = ()=>db.student.findUniqueOrThrow({where:{id:studentId}})
  expect((await student()).status).toBe('IN_TRAINING')
  expect((await change({status:'JOINED',actualJoiningDate:'2099-01-01'})).ok).toBe(false)
  await saved(await change({status:'JOINED',actualJoiningDate:new Date().toISOString()}))
  expect((await student()).status).toBe('PLACED')
  await saved(await refer(req({...input,role:'Analyst'})))
  const exportRequest = new Request('http://localhost/api/placements/export')
  expect((await download(exportRequest)).status).toBe(200)
  user.role='HR'
  await db.user.update({where:{id:user.id},data:{role:user.role}})
  expect((await download(exportRequest)).status).toBe(403)
})

it('keeps external candidates separate, requires their own resume and retains rejection history',async()=>{
  const partner=await saved(await hire(req({companyId,name:'Another employer'})))
  const contact=await saved(await recruiter(req({companyId,hiringCompanyId:partner.id,name:'Recruiter',email:'hiring@example.org'})))
  const person=await saved(await candidate(req({companyId,name:'External applicant',email:'external@example.org'})))
  const input={externalCandidateId:person.id,hiringCompanyId:partner.id,recruiterId:contact.id,role:'Designer'}
  expect((await editCandidate(req({status:'PLACED'},'PATCH'),ctx(person.id))).status).toBe(409)
  expect((await refer(req(input))).status).toBe(409)
  const resume=await db.document.create({data:{ownerId:person.id,ownerType:'EXTERNAL_CANDIDATE',type:'RESUME',mime:'application/pdf',size:30,fileKey:person.id}})
  try {
    await saved(await editCandidate(req({resumeDocumentId:resume.id},'PATCH'),ctx(person.id)))
    const ref=await saved(await refer(req(input)))
    expect((await stage(req({status:'REJECTED'},'PATCH'),ctx(ref.id))).status).toBe(400)
    await saved(await stage(req({status:'REJECTED',rejectionReason:'Vacancy closed'},'PATCH'),ctx(ref.id)))
    expect(await db.student.count({where:{companyId}})).toBe(1)
    expect((await db.placementReferral.findUniqueOrThrow({where:{id:ref.id}})).rejectionReason).toBe('Vacancy closed')
  } finally {
    await db.document.delete({where:{id:resume.id}})
  }
})


it('S01: blocks archived interview/legacy-join, blocks foreign scope, preserves closed referrals, and allows re-referral after rejection', async () => {
  const foreignCo = `pl_f_${crypto.randomUUID().slice(0, 8)}`
  const stuArch = `sa_${foreignCo}`
  const extArch = `ea_${foreignCo}`
  const docArch = `da_${foreignCo}`
  const prevRole = user.role
  user.role = 'COMPANY_ADMIN'
  await db.user.update({ where: { id: user.id }, data: { role: 'COMPANY_ADMIN' } })

  try {
    await db.company.create({ data: { id: foreignCo, code: foreignCo, name: 'Foreign Inst', type: 'INSTITUTE' } })
    const partner = await saved(await hire(req({ companyId, name: `S01 Partner ${foreignCo}` })))
    const partner2 = await saved(await hire(req({ companyId, name: `S01 Partner2 ${foreignCo}` })))
    const foreignPartner = await db.hiringCompany.create({
      data: { companyId: foreignCo, name: 'Foreign Employer', normalizedName: `foreign employer ${foreignCo}` },
    })

    await db.student.create({ data: { id: stuArch, companyId, code: stuArch, name: 'Arch Student', status: 'TRAINED' } })
    await db.document.create({ data: { id: docArch, ownerId: stuArch, ownerType: 'STUDENT', type: 'RESUME', mime: 'application/pdf', size: 20, fileKey: docArch } })

    const refA = await saved(await refer(req({ companyId, studentId: stuArch, hiringCompanyId: partner.id, role: 'QA Lead' })))
    const refB = await saved(await refer(req({ companyId, studentId: stuArch, hiringCompanyId: partner2.id, role: 'QA Lead' })))
    expect(refA.id).not.toBe(refB.id)

    const foreignRef = await refer(req({ companyId, studentId: stuArch, hiringCompanyId: foreignPartner.id, role: 'QA Lead' }))
    expect([403, 404]).toContain(foreignRef.status)

    await saved(await stage(req({ status: 'REJECTED', rejectionReason: 'Role paused' }, 'PATCH'), ctx(refA.id)))
    const refA2 = await saved(await refer(req({ companyId, studentId: stuArch, hiringCompanyId: partner.id, role: '  qa   lead ' })))
    expect(refA2.id).not.toBe(refA.id)
    expect((await db.placementReferral.findUniqueOrThrow({ where: { id: refA.id } })).status).toBe('REJECTED')

    const legacy = await db.placement.create({
      data: { companyId, studentId: stuArch, companyName: 'Legacy Co', role: 'Tester', status: 'PLACED', placedAt: new Date() },
    })
    await db.student.update({ where: { id: stuArch }, data: { archivedAt: new Date() } })

    const archStuInt = await schedule(
      req({ scheduledAt: new Date().toISOString(), mode: 'PHONE', interviewer: 'Tech Lead' }),
      ctx(refA2.id)
    )
    expect(archStuInt.status).toBe(409)

    const archLegacyJoin = await patchLegacyPlacement(
      new Request(`http://localhost/api/placements?id=${legacy.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'JOINED', actualJoiningDate: new Date().toISOString() }),
      })
    )
    expect(archLegacyJoin.status).toBe(409)
    expect((await db.placement.findUniqueOrThrow({ where: { id: legacy.id } })).status).toBe('PLACED')

    const extCreated = await saved(await candidate(req({ companyId, name: 'Arch Ext', email: `${extArch}@test.local` })))
    const extDoc = await db.document.create({ data: { ownerId: extCreated.id, ownerType: 'EXTERNAL_CANDIDATE', type: 'RESUME', mime: 'application/pdf', size: 20, fileKey: extArch } })
    try {
      await saved(await editCandidate(req({ resumeDocumentId: extDoc.id }, 'PATCH'), ctx(extCreated.id)))
      const extRef = await saved(await refer(req({ externalCandidateId: extCreated.id, hiringCompanyId: partner.id, role: 'Support' })))
      await db.externalCandidate.update({ where: { id: extCreated.id }, data: { archivedAt: new Date() } })
      const archExtInt = await schedule(
        req({ scheduledAt: new Date().toISOString(), mode: 'PHONE', interviewer: 'HR' }),
        ctx(extRef.id)
      )
      expect(archExtInt.status).toBe(409)
    } finally {
      await db.document.delete({ where: { id: extDoc.id } })
    }
  } finally {
    user.role = prevRole
    await db.user.update({ where: { id: user.id }, data: { role: prevRole } })
    await db.placement.deleteMany({ where: { studentId: stuArch } })
    await db.document.deleteMany({ where: { id: docArch } })
    await db.hiringCompany.deleteMany({ where: { companyId: foreignCo } })
    await db.company.deleteMany({ where: { id: foreignCo } })
  }
})

it('S02: enforces contact presence, preserves PLACED external status, flags matches without auto-merge, and blocks foreign resume linking', async () => {
  const prevRole = user.role
  user.role = 'COMPANY_ADMIN'
  await db.user.update({ where: { id: user.id }, data: { role: 'COMPANY_ADMIN' } })
  const foreignUserCountBefore = await db.user.count({ where: { email: { contains: 's02dup@test.local' } } })
  const studentCountBefore = await db.student.count({ where: { companyId } })
  const foreignDocId = `s02_fdoc_${crypto.randomUUID().slice(0, 8)}`

  try {
    const c1 = await saved(await candidate(req({ companyId, name: 'Ext One', email: 's02dup@test.local' })))
    const c2 = await saved(await candidate(req({ companyId, name: 'Ext Two', email: 's02dup@test.local', phone: '9876543210' })))
    expect(c2.id).not.toBe(c1.id)
    expect(c2.possibleMatches).toContain(c1.id)
    expect(c2.matchNote).toMatch(/never auto-merged/i)
    expect(await db.user.count({ where: { email: { contains: 's02dup@test.local' } } })).toBe(foreignUserCountBefore)
    expect(await db.student.count({ where: { companyId } })).toBe(studentCountBefore)

    // Cannot clear the last contact channel
    const clearContactRes = await editCandidate(req({ email: null }, 'PATCH'), ctx(c1.id))
    expect(clearContactRes.status).toBe(400)

    // Cannot attach another candidate's or student's resume document
    await db.document.create({
      data: { id: foreignDocId, ownerId: studentId, ownerType: 'STUDENT', type: 'RESUME', mime: 'application/pdf', size: 20, fileKey: foreignDocId },
    })
    const wrongResumeRes = await editCandidate(req({ resumeDocumentId: foreignDocId }, 'PATCH'), ctx(c1.id))
    expect(wrongResumeRes.status).toBe(400)

    // PLACED external candidate cannot be overwritten back to ACTIVE or INACTIVE
    await db.externalCandidate.update({ where: { id: c1.id }, data: { status: 'PLACED' } })
    for (const nextStatus of ['ACTIVE', 'INACTIVE']) {
      const overwriteRes = await editCandidate(req({ status: nextStatus }, 'PATCH'), ctx(c1.id))
      expect(overwriteRes.status).toBe(409)
    }
    expect((await db.externalCandidate.findUniqueOrThrow({ where: { id: c1.id } })).status).toBe('PLACED')
  } finally {
    await db.document.deleteMany({ where: { id: foreignDocId } })
    user.role = prevRole
    await db.user.update({ where: { id: user.id }, data: { role: prevRole } })
  }
})

it('S03: handles multi-round interviews, declined-then-new offer, >200-row dashboard stats, XLSX export headers, and archived offer denial', async () => {
  const prevRole = user.role
  user.role = 'COMPANY_ADMIN'
  await db.user.update({ where: { id: user.id }, data: { role: 'COMPANY_ADMIN' } })
  const bulkCompanyId = `pl_s03_${crypto.randomUUID().slice(0, 8)}`
  const bulkUserId = `u_${bulkCompanyId}`
  const bulkStuId = `s_${bulkCompanyId}`

  try {
    // 1. Multi-round interviews + offer declined -> new offer on same referral
    const partner = await saved(await hire(req({ companyId, name: `S03 Partner ${bulkCompanyId}` })))
    const ref = await saved(await refer(req({ companyId, studentId, hiringCompanyId: partner.id, role: 'SDET' })))
    await saved(await stage(req({ status: 'SHORTLISTED' }, 'PATCH'), ctx(ref.id)))
    await saved(await stage(req({ earlyInterviewApproved: true, earlyInterviewReason: 'Mock check' }, 'PATCH'), ctx(ref.id)))

    const r1 = await saved(await schedule(req({ scheduledAt: new Date().toISOString(), mode: 'PHONE', interviewer: 'R1' }), ctx(ref.id)))
    expect(r1.roundNumber).toBe(1)
    await saved(await feedback(req({ status: 'COMPLETED', result: 'ON_HOLD', feedback: 'Proceed to round 2' }, 'PATCH'), ctx(r1.id)))
    const r2 = await saved(await schedule(req({ scheduledAt: new Date().toISOString(), mode: 'VIDEO', interviewer: 'R2' }), ctx(ref.id)))
    expect(r2.roundNumber).toBe(2)
    await saved(await feedback(req({ status: 'CANCELLED' }, 'PATCH'), ctx(r2.id)))
    const r3 = await saved(await schedule(req({ scheduledAt: new Date().toISOString(), mode: 'IN_PERSON', interviewer: 'R3' }), ctx(ref.id)))
    expect(r3.roundNumber).toBe(3)
    await saved(await feedback(req({ status: 'COMPLETED', result: 'SELECTED', feedback: 'Strong automation' }, 'PATCH'), ctx(r3.id)))

    const offer1 = await saved(await offer(req({ referralId: ref.id, annualCtcInr: '500000.00' })))
    expect((await offer(req({ referralId: ref.id, annualCtcInr: '520000.00' }))).status).toBe(409)
    await saved(await decide(req({ status: 'OFFER_DECLINED', declineReason: 'Location mismatch' }, 'PATCH'), ctx(offer1.id)))
    const offer2 = await saved(await offer(req({ referralId: ref.id, annualCtcInr: '600000.00' })))
    expect(offer2.id).not.toBe(offer1.id)
    expect(offer2.annualCtcInr).toBe('600000.00')

    // 2. Archived student cannot receive new offer on SELECTED referral
    const archStu = `sarch_${bulkCompanyId}`
    const archDoc = `darch_${bulkCompanyId}`
    await db.student.create({ data: { id: archStu, companyId, code: archStu, name: 'Arch Offer', status: 'TRAINED' } })
    await db.document.create({ data: { id: archDoc, ownerId: archStu, ownerType: 'STUDENT', type: 'RESUME', mime: 'application/pdf', size: 20, fileKey: archDoc } })
    try {
      const archRef = await saved(await refer(req({ companyId, studentId: archStu, hiringCompanyId: partner.id, role: 'SRE' })))
      await saved(await stage(req({ status: 'SHORTLISTED' }, 'PATCH'), ctx(archRef.id)))
      const archRound = await saved(await schedule(req({ scheduledAt: new Date().toISOString(), mode: 'VIDEO', interviewer: 'Lead' }), ctx(archRef.id)))
      await saved(await feedback(req({ status: 'COMPLETED', result: 'SELECTED', feedback: 'Cleared' }, 'PATCH'), ctx(archRound.id)))
      await db.student.update({ where: { id: archStu }, data: { archivedAt: new Date() } })
      expect((await offer(req({ referralId: archRef.id, annualCtcInr: '700000.00' }))).status).toBe(409)
    } finally {
      await db.document.deleteMany({ where: { id: archDoc } })
    }

    // 3. Dashboard aggregates beyond old 200-row cap (205 referrals: 3 confirmed JOINED, 2 OFFER_ACCEPTED)
    await db.company.create({ data: { id: bulkCompanyId, code: bulkCompanyId, name: 'Bulk Inst', type: 'INSTITUTE' } })
    await db.user.create({ data: { id: bulkUserId, email: `${bulkUserId}@test.local`, name: 'Bulk Admin', role: 'COMPANY_ADMIN', passwordHash: 'x' } })
    await db.userCompanyScope.create({ data: { companyId: bulkCompanyId, userId: bulkUserId } })
    await db.student.create({ data: { id: bulkStuId, companyId: bulkCompanyId, code: bulkStuId, name: 'Bulk Student', status: 'TRAINED' } })

    const now = new Date()
    await db.placementReferral.createMany({
      data: Array.from({ length: 205 }, (_, i) => ({
        companyId: bulkCompanyId,
        studentId: bulkStuId,
        companyName: `Co ${i}`,
        role: `Role ${i}`,
        status: i < 3 ? 'JOINED' : i < 5 ? 'OFFER_ACCEPTED' : 'REFERRED',
        actualJoiningDate: i < 3 ? now : null,
        confirmedBy: i < 3 ? bulkUserId : null,
      })),
    })

    const origUserId = user.id
    user.id = bulkUserId
    try {
      const dashRes = await dashboardGET(new Request(`http://localhost/api/placements/dashboard?companyId=${bulkCompanyId}`))
      expect(dashRes.status).toBe(200)
      const dashJson = await dashRes.json()
      expect(dashJson.data.counts.totalReferrals).toBe(205)
      expect(dashJson.data.stats.totalReferrals).toBe(205)
      expect(dashJson.data.stats.confirmedJoined).toBe(3)

      // 4. XLSX export magic bytes + private/no-store + nosniff
      const xlsxRes = await download(new Request(`http://localhost/api/placements/export?companyId=${bulkCompanyId}`))
      expect(xlsxRes.status).toBe(200)
      expect(xlsxRes.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      expect(xlsxRes.headers.get('cache-control')).toBe('private, no-store')
      expect(xlsxRes.headers.get('x-content-type-options')).toBe('nosniff')
      expect(xlsxRes.headers.get('x-export-record-count')).toBe('205')
      const bytes = new Uint8Array(await xlsxRes.arrayBuffer())
      expect(String.fromCharCode(bytes[0], bytes[1])).toBe('PK')

      // Foreign company admin denied (403)
      user.id = origUserId
      expect((await dashboardGET(new Request(`http://localhost/api/placements/dashboard?companyId=${bulkCompanyId}`))).status).toBe(403)
      expect((await download(new Request(`http://localhost/api/placements/export?companyId=${bulkCompanyId}`))).status).toBe(403)
    } finally {
      user.id = origUserId
    }
  } finally {
    await db.placementReferral.deleteMany({ where: { companyId: bulkCompanyId } })
    await db.student.deleteMany({ where: { companyId: bulkCompanyId } })
    await db.userCompanyScope.deleteMany({ where: { companyId: bulkCompanyId } })
    await db.user.deleteMany({ where: { id: bulkUserId } })
    await db.company.deleteMany({ where: { id: bulkCompanyId } })
    user.role = prevRole
    await db.user.update({ where: { id: user.id }, data: { role: prevRole } })
  }
})
