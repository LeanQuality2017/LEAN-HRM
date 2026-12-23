import { test, expect } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { resolveAndEnforceTestDbEnv } from './test-env'

test.use({storageState: '.playwright/auth/hr-ybw.json'})
for (const width of [1440,390]) {
  test('training, certificate, placement partner and HR access at '+width, async ({page})=>{
    test.setTimeout(150000)
    await page.setViewportSize({width,height:900})
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',msg=>{if(msg.type()==='error') errors.push(msg.text())})
    const db = new PrismaClient({ datasourceUrl: resolveAndEnforceTestDbEnv().url })
    const tag='qa'+Date.now()
    const scope=await db.userCompanyScope.findFirstOrThrow({where:{user:{email:'hr.ybw@unihr.test'},company:{type:'INSTITUTE'}}})
    const companyId=scope.companyId
    const studentId=tag
    const courseId=tag
    const batchId=tag
    const checkWidth=async()=>expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true)
    try {
      await db.course.create({data:{id:courseId,companyId,code:tag,name:'QA Program',durationWeeks:4,fee:500}})
      await db.batch.create({data:{id:batchId,companyId,courseId,name:tag,startDate:new Date(),status:'ONGOING'}})
      await db.student.create({data:{id:studentId,companyId,code:tag,name:tag}})
      await page.goto('/institute/fees')
      await expect(page.getByRole('heading',{name:/fee collections/i})).toBeVisible()
      await expect(page.getByText(/export csv/i)).toHaveCount(0)
      expect((await page.request.get('/api/export/fees?from=2026-01-01&to=2026-12-31')).status()).toBe(403)
      expect((await page.request.get('/api/placements/export')).status()).toBe(403)
      const url='/api/students/'+studentId+'/enrollments'
      const enrolled=await page.request.post(url,{data:{batchId}})
      expect(enrolled.ok()).toBe(true)
      const enrollmentId=(await enrolled.json()).data.id
      const cert=url+'/'+enrollmentId+'/certificate'
      expect((await page.request.get(cert)).status()).toBe(409)
      await page.goto('/institute/courses')
      await page.getByRole('row').filter({hasText:tag}).getByRole('button',{name:'Attendance'}).click()
      await page.getByLabel('Attendance for '+tag).selectOption('LATE')
      await page.getByRole('button',{name:'Save Attendance'}).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect((await db.studentBatchAttendance.findFirstOrThrow({where:{batchId,studentId}})).status).toBe('LATE')
      await checkWidth()
      expect((await page.request.patch(url,{data:{enrollmentId,action:'COMPLETE'}})).ok()).toBe(true)
      await page.goto('/institute/students/'+studentId)
      await page.getByRole('tab',{name:/training/i}).click()
      const link=page.locator('a[href="'+cert+'"]')
      await expect(link).toBeVisible()
      const pdf=await page.request.get(cert)
      expect((await pdf.body()).subarray(0,5).toString()).toBe('%PDF-')
      await checkWidth()
      await page.goto('/institute/placements')
      await page.getByRole('tab',{name:'Hiring Partners'}).click()
      await page.getByRole('button',{name:'Add Hiring Partner'}).click()
      await page.locator('#hiring-company-name').fill(tag)
      await page.getByRole('button',{name:'Save Partner'}).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(await db.hiringCompany.count({where:{companyId,name:tag}})).toBe(1)
      for(const name of ['Referrals','External Candidates','Follow-ups']){
        await page.getByRole('tab',{name}).click()
        await expect(page.getByRole('tabpanel')).toBeVisible()
        await checkWidth()
      }
      expect(errors).toEqual([])
    }finally{
      await db.hiringCompany.deleteMany({where:{companyId,name:tag}})
      await db.studentBatchAttendance.deleteMany({where:{batchId,studentId}})
      await db.studentEnrollment.deleteMany({where:{studentId}})
      await db.student.deleteMany({where:{id:studentId}})
      await db.batch.deleteMany({where:{id:batchId}})
      await db.course.deleteMany({where:{id:courseId}})
      await db.$disconnect()
    }
  })
}
