import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

interface SwFetchEvent {
  request: Request
  respondWith: (promise: Promise<Response>) => void
}

function loadServiceWorker(options?: {
  cachedEntries?: Record<string, Response>
  fetchImpl?: (input: RequestInfo | URL) => Promise<Response>
}) {
  const listeners = new Map<string, (event: SwFetchEvent) => void>()
  const cachePut = vi.fn(async () => undefined)
  const cacheAddAll = vi.fn(async () => undefined)
  const cachedMap = new Map<string, Response>(
    Object.entries(options?.cachedEntries ?? {})
  )

  const cacheInstance = {
    put: cachePut,
    addAll: cacheAddAll,
  }

  const cachesMock = {
    match: vi.fn(async (req: Request | string) => {
      const key = typeof req === 'string' ? req : new URL(req.url).pathname
      return cachedMap.get(key)
    }),
    open: vi.fn(async () => cacheInstance),
    keys: vi.fn(async () => ['unihr-v1']),
    delete: vi.fn(async () => true),
  }

  const fetchMock = vi.fn(
    options?.fetchImpl ??
      (async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
  )

  const selfMock = {
    location: { origin: 'http://localhost:3001' },
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined) },
    addEventListener: (type: string, handler: (event: SwFetchEvent) => void) => {
      listeners.set(type, handler)
    },
  }

  const swSource = fs.readFileSync(
    path.resolve(process.cwd(), 'public/sw.js'),
    'utf8'
  )

  vm.runInNewContext(swSource, {
    self: selfMock,
    caches: cachesMock,
    fetch: fetchMock,
    URL,
    Response,
    Promise,
  })

  function dispatchFetch(request: Request): Promise<Response> | null {
    const handler = listeners.get('fetch')
    if (!handler) throw new Error('fetch listener not registered')
    let responsePromise: Promise<Response> | null = null
    handler({
      request,
      respondWith: (p) => {
        responsePromise = p
      },
    })
    return responsePromise
  }

  return { dispatchFetch, cachesMock, cachePut, fetchMock }
}

describe('public/sw.js static font caching', () => {
  it('applies cache-first with revalidate for /fonts/*.woff2 assets', async () => {
    const networkFont = new Response(new Uint8Array([0x77, 0x4f, 0x46, 0x32]), {
      status: 200,
      headers: { 'Content-Type': 'font/woff2' },
    })
    const sw = loadServiceWorker({
      fetchImpl: async () => networkFont,
    })

    const req = new Request('http://localhost:3001/fonts/outfit.woff2', {
      method: 'GET',
    })
    const promise = sw.dispatchFetch(req)

    expect(promise).not.toBeNull()
    const res = await promise!
    expect(res.status).toBe(200)
    expect(sw.cachesMock.match).toHaveBeenCalledWith(req)
    expect(sw.fetchMock).toHaveBeenCalledWith(req)
    expect(sw.cachesMock.open).toHaveBeenCalledWith('unihr-v1')
    expect(sw.cachePut).toHaveBeenCalledTimes(1)
  })

  it('serves cached /fonts/*.woff2 immediately while revalidating in the background', async () => {
    const cachedFont = new Response('cached-font', { status: 200 })
    const revalidatedFont = new Response('fresh-font', { status: 200 })
    const sw = loadServiceWorker({
      cachedEntries: { '/fonts/poiret-one.woff2': cachedFont },
      fetchImpl: async () => revalidatedFont,
    })

    const req = new Request('http://localhost:3001/fonts/poiret-one.woff2', {
      method: 'GET',
    })
    const promise = sw.dispatchFetch(req)

    expect(promise).not.toBeNull()
    const res = await promise!
    expect(res).toBe(cachedFont)
    expect(sw.fetchMock).toHaveBeenCalledWith(req)
  })

  it('continues passing /api/* requests directly to network without caching', () => {
    const sw = loadServiceWorker()
    const req = new Request('http://localhost:3001/api/employees', {
      method: 'GET',
    })
    const promise = sw.dispatchFetch(req)

    expect(promise).toBeNull()
    expect(sw.cachesMock.match).not.toHaveBeenCalled()
    expect(sw.fetchMock).not.toHaveBeenCalled()
  })

  it('does not cache /fonts/readme.txt or nested WOFF2 paths', () => {
    const sw = loadServiceWorker()

    for (const path of ['/fonts/readme.txt', '/fonts/nested/outfit.woff2']) {
      const req = new Request(`http://localhost:3001${path}`, {
        method: 'GET',
      })
      const promise = sw.dispatchFetch(req)

      expect(promise).toBeNull()
    }
    expect(sw.cachesMock.match).not.toHaveBeenCalled()
    expect(sw.fetchMock).not.toHaveBeenCalled()
  })
})
