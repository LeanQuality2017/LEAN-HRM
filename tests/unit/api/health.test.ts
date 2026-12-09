import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const mockQueryRaw = vi.fn()

vi.mock('@/lib/db', () => ({
  db: {
    $queryRaw: (...args: unknown[]) => mockQueryRaw(...args),
  },
}))

import { GET } from '@/app/api/health/route'

describe('GET /api/health', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns 200 with { ok: true, db: "up" } when the database query resolves', async () => {
    mockQueryRaw.mockResolvedValueOnce([{ '?column?': 1 }])

    const res = await GET()
    const body = (await res.json()) as Record<string, unknown>

    expect(res.status).toBe(200)
    expect(body).toEqual({ ok: true, db: 'up' })
  })

  it('returns 503 with { ok: false, db: "down" } when the database query rejects', async () => {
    mockQueryRaw.mockRejectedValueOnce(new Error('Connection refused'))

    const res = await GET()
    const body = (await res.json()) as Record<string, unknown>

    expect(res.status).toBe(503)
    expect(body).toEqual({ ok: false, db: 'down' })
  })

  it('returns 503 with { ok: false, db: "timeout" } when the query exceeds 2000ms', async () => {
    vi.useFakeTimers()
    mockQueryRaw.mockReturnValueOnce(new Promise(() => {}))

    const resPromise = GET()
    await vi.advanceTimersByTimeAsync(2000)
    const res = await resPromise
    const body = (await res.json()) as Record<string, unknown>

    expect(res.status).toBe(503)
    expect(body).toEqual({ ok: false, db: 'timeout' })
  })

  it('always sets Cache-Control: no-store and returns no extra keys in the body', async () => {
    mockQueryRaw.mockResolvedValueOnce([{ '?column?': 1 }])
    const upRes = await GET()
    const upBody = (await upRes.json()) as Record<string, unknown>
    expect(upRes.headers.get('Cache-Control')).toBe('no-store')
    expect(Object.keys(upBody).sort()).toEqual(['db', 'ok'])

    mockQueryRaw.mockRejectedValueOnce(new Error('ECONNREFUSED'))
    const downRes = await GET()
    const downBody = (await downRes.json()) as Record<string, unknown>
    expect(downRes.headers.get('Cache-Control')).toBe('no-store')
    expect(Object.keys(downBody).sort()).toEqual(['db', 'ok'])

    vi.useFakeTimers()
    mockQueryRaw.mockReturnValueOnce(new Promise(() => {}))
    const timeoutResPromise = GET()
    await vi.advanceTimersByTimeAsync(2000)
    const timeoutRes = await timeoutResPromise
    const timeoutBody = (await timeoutRes.json()) as Record<string, unknown>
    expect(timeoutRes.headers.get('Cache-Control')).toBe('no-store')
    expect(Object.keys(timeoutBody).sort()).toEqual(['db', 'ok'])
  })
})
