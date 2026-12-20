import { timingSafeEqual } from 'node:crypto'
import { deliverSalaryRevisions } from '@/lib/payroll/salary-zone-notifications'

function reply(body: object, status: number) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: Request) {
  const secret = process.env.SALARY_JOB_SECRET?.trim()
  const day = process.env.SALARY_NOTIFICATIONS_FROM
  if (!secret || secret.length < 32 || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)
    || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) {
    return reply({ error: 'Job disabled' }, 503)
  }
  const actual = Buffer.from(request.headers.get('authorization') ?? '')
  const expected = Buffer.from(`Bearer ${secret}`)
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return reply({ error: 'Unauthorized' }, 401)
  }
  try {
    return reply(await deliverSalaryRevisions(day), 200)
  } catch {
    return reply({ error: 'Delivery failed. Retry safely.' }, 500)
  }
}
