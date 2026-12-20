import { afterEach, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/internal/jobs/salary-effective-notifications/route'
import { deliverSalaryRevisions } from '@/lib/payroll/salary-zone-notifications'

vi.mock('@/lib/payroll/salary-zone-notifications', () => ({ deliverSalaryRevisions: vi.fn() }))
const secret = 'x'.repeat(40)
const job = vi.mocked(deliverSalaryRevisions)
function request(token = secret) {
  return POST(new Request('https://example.invalid/job', {
    method: 'POST', headers: { authorization: 'Bearer ' + token },
    body: JSON.stringify({ recipient: 'ignored' }),
  }))
}
afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

it.each([
  ['', '2027-01-01', secret, 503],
  [secret, '', secret, 503],
  [secret, '2027-02-29', secret, 503],
  [secret, '2027-01-01', '', 401],
  [secret, '2027-01-01', 'z'.repeat(40), 401],
] as const)('fails closed for invalid job configuration or credentials %#', async (key, date, token, status) => {
  vi.stubEnv('SALARY_JOB_SECRET', key)
  vi.stubEnv('SALARY_NOTIFICATIONS_FROM', date)
  expect((await request(token)).status).toBe(status)
  expect(job).not.toHaveBeenCalled()
})

it('redacts failures, ignores caller recipients and supports retry', async () => {
  vi.stubEnv('SALARY_JOB_SECRET', secret)
  vi.stubEnv('SALARY_NOTIFICATIONS_FROM', '2027-02-01')
  job.mockRejectedValueOnce(new Error('private detail'))
    .mockResolvedValueOnce({ delivered: 1, batches: 1, morePossible: false })
  const failure = await request()
  expect(failure.status).toBe(500)
  expect(await failure.text()).not.toContain('private detail')
  const ok = await request()
  expect(ok.headers.get('cache-control')).toBe('no-store')
  expect(await ok.json()).toEqual({ delivered: 1, batches: 1, morePossible: false })
  expect(job).toHaveBeenCalledWith('2027-02-01')
})

it('propagates a second-batch failure and resumes from unclaimed rows on retry', async () => {
  const query = vi.fn()
    .mockResolvedValueOnce([{ last: 'last-id', scanned: 100, sent: 100 }])
    .mockRejectedValueOnce(new Error('connection interrupted'))
    .mockResolvedValueOnce([{ last: 'remaining', scanned: 1, sent: 1 }])
  vi.doMock('@/lib/db', () => ({ db: { $queryRaw: query } }))
  try {
    const actual = await vi.importActual<typeof import('@/lib/payroll/salary-zone-notifications')>(
      '@/lib/payroll/salary-zone-notifications'
    )
    await expect(actual.deliverSalaryRevisions('2027-01-01')).rejects.toThrow('connection interrupted')
    expect(query.mock.calls[1]).toContain('last-id')
    expect(await actual.deliverSalaryRevisions('2027-01-01')).toEqual({
      delivered: 1, batches: 1, morePossible: false,
    })
    expect(query).toHaveBeenCalledTimes(3)
  } finally {
    vi.doUnmock('@/lib/db')
  }
})
