import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SignInResponse } from 'next-auth/react'

const mockSignIn = vi.fn<(...args: unknown[]) => Promise<SignInResponse | undefined>>()
const mockGetSession = vi.fn(async () => null)
const mockToast = vi.fn()
const mockClearOnboardingSnoozeKeys = vi.fn()
let mockSearchParams = new URLSearchParams()
let mockRequestHeaders = new Headers()

const hookOverrides: {
  active: boolean
  useState?: typeof React.useState
  useRef?: typeof React.useRef
  useSyncExternalStore?: typeof React.useSyncExternalStore
} = { active: false }

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  const wrap = {
    ...actual,
    useState: ((init?: unknown) =>
      hookOverrides.active && hookOverrides.useState
        ? (hookOverrides.useState as (i?: unknown) => unknown)(init)
        : actual.useState(init)) as typeof actual.useState,
    useRef: ((init?: unknown) =>
      hookOverrides.active && hookOverrides.useRef
        ? (hookOverrides.useRef as (i?: unknown) => unknown)(init)
        : actual.useRef(init)) as typeof actual.useRef,
    useSyncExternalStore: ((sub: Parameters<typeof actual.useSyncExternalStore>[0], getSnap: Parameters<typeof actual.useSyncExternalStore>[1], getServerSnap?: Parameters<typeof actual.useSyncExternalStore>[2]) =>
      hookOverrides.active && hookOverrides.useSyncExternalStore
        ? hookOverrides.useSyncExternalStore(sub, getSnap, getServerSnap)
        : actual.useSyncExternalStore(sub, getSnap, getServerSnap)) as typeof actual.useSyncExternalStore,
  }
  return {
    ...wrap,
    default: wrap,
  }
})

vi.mock('next-auth/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next-auth/react')>()
  return {
    ...actual,
    signIn: mockSignIn,
    getSession: mockGetSession,
  }
})

vi.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams,
}))

vi.mock('next/headers', () => ({
  headers: async () => mockRequestHeaders,
}))

vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => React.createElement('img', props),
}))

vi.mock('@/hooks/use-toast', () => ({
  toast: mockToast,
}))

vi.mock('@/lib/tutorial/onboarding', () => ({
  clearOnboardingSnoozeKeys: mockClearOnboardingSnoozeKeys,
}))

vi.mock('@/components/ui/toaster', () => ({
  Toaster: () => null,
}))

vi.mock('@/app/globals.css', () => ({}))

type ElementNode = {
  type?: unknown
  props?: Record<string, unknown> & { children?: unknown }
}

function findElement(node: unknown, predicate: (el: ElementNode) => boolean): ElementNode | null {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate)
      if (found) return found
    }
    return null
  }
  const el = node as ElementNode
  if (predicate(el)) return el
  return findElement(el.props?.children, predicate)
}

interface LoginHarness {
  render: () => ElementNode
  submit: () => Promise<void>
  getForm: () => ElementNode
  getSubmitButton: () => ElementNode
  getErrorText: () => string | null
  isLoading: () => boolean
  isMfaRequired: () => boolean
  setHydrated: (value: boolean) => void
  setCredentials: (email: string, password: string) => void
}

async function createLoginHarness(search = ''): Promise<LoginHarness> {
  mockSearchParams = new URLSearchParams(search)
  const mod = await import('@/app/login/page')
  const suspenseTree = mod.default() as unknown as ElementNode
  const loginFormChild = suspenseTree.props?.children as ElementNode
  const LoginForm = loginFormChild.type as () => ElementNode

  const stateSlots: unknown[] = []
  const refSlots: Array<{ current: unknown }> = []
  let hydrated = true

  function renderWithHooks(): ElementNode {
    let stateIdx = 0
    let refIdx = 0

    hookOverrides.active = true
    hookOverrides.useState = ((init?: unknown) => {
      const idx = stateIdx++
      if (!(idx in stateSlots)) {
        stateSlots[idx] = typeof init === 'function' ? (init as () => unknown)() : init
      }
      const setState = (next: unknown) => {
        stateSlots[idx] = typeof next === 'function'
          ? (next as (prev: unknown) => unknown)(stateSlots[idx])
          : next
      }
      return [stateSlots[idx], setState] as [unknown, React.Dispatch<React.SetStateAction<unknown>>]
    }) as typeof React.useState

    hookOverrides.useRef = ((init?: unknown) => {
      const idx = refIdx++
      if (!(idx in refSlots)) {
        refSlots[idx] = { current: init }
      }
      return refSlots[idx] as React.MutableRefObject<unknown>
    }) as typeof React.useRef

    hookOverrides.useSyncExternalStore = ((_sub, getSnap, getServerSnap) => {
      return hydrated ? getSnap() : (getServerSnap ? getServerSnap() : getSnap())
    }) as typeof React.useSyncExternalStore

    try {
      return LoginForm()
    } finally {
      hookOverrides.active = false
      hookOverrides.useState = undefined
      hookOverrides.useRef = undefined
      hookOverrides.useSyncExternalStore = undefined
    }
  }

  // Hook order in LoginForm:
  // state[0]=email, state[1]=password, state[2]=mfaRequired, state[3]=useRecoveryCode,
  // state[4]=totpCode, state[5]=recoveryCode, state[6]=loading, state[7]=errorMessage
  return {
    render: renderWithHooks,
    submit: async () => {
      const tree = renderWithHooks()
      const form = findElement(tree, (el) => el.type === 'form')
      if (!form || typeof form.props?.onSubmit !== 'function') {
        throw new Error('Login form onSubmit handler not found')
      }
      await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
        preventDefault: () => {},
      })
    },
    getForm: () => {
      const form = findElement(renderWithHooks(), (el) => el.type === 'form')
      if (!form) throw new Error('form not found')
      return form
    },
    getSubmitButton: () => {
      const btn = findElement(
        renderWithHooks(),
        (el) => el.props?.type === 'submit'
      )
      if (!btn) throw new Error('submit button not found')
      return btn
    },
    getErrorText: () => (stateSlots[7] as string | null) ?? null,
    isLoading: () => Boolean(stateSlots[6]),
    isMfaRequired: () => Boolean(stateSlots[2]),
    setHydrated: (value: boolean) => {
      hydrated = value
    },
    setCredentials: (email: string, password: string) => {
      renderWithHooks()
      stateSlots[0] = email
      stateSlots[1] = password
    },
  }
}

const originalWindow = globalThis.window

function installMockWindow(origin = 'http://localhost:3001') {
  const assign = vi.fn()
  const storage = new Map<string, string>()
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { origin, assign, href: `${origin}/login` },
      sessionStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
        removeItem: (k: string) => void storage.delete(k),
      },
    },
  })
  return { assign }
}

beforeEach(() => {
  mockSignIn.mockReset()
  mockGetSession.mockReset()
  mockToast.mockReset()
  mockClearOnboardingSnoozeKeys.mockReset()
  mockSearchParams = new URLSearchParams()
  mockRequestHeaders = new Headers()
})

afterEach(() => {
  if (originalWindow === undefined) {
    Reflect.deleteProperty(globalThis, 'window')
  } else {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow })
  }
  vi.restoreAllMocks()
})

describe('CI-62B Phase 1 — Login flow & SessionProvider mount fetch prevention', () => {
  it('renders submit button disabled pre-hydration in SSR HTML and preserves initial error messages', async () => {
    mockSearchParams = new URLSearchParams('error=SessionExpired')
    const { default: LoginPage } = await import('@/app/login/page')
    const html = renderToStaticMarkup(React.createElement(LoginPage))
    expect(html).toContain('disabled=""')
    expect(html).toContain('Your session has expired. Please sign in again.')

    mockSearchParams = new URLSearchParams('error=NetworkRestricted')
    const htmlNet = renderToStaticMarkup(React.createElement(LoginPage))
    expect(htmlNet).toContain('Access is restricted from this network. Please connect from an authorized office network.')
  })

  it('RootLayout sets disableSessionProvider={true} on /login and false on /dashboard', async () => {
    const { default: RootLayout } = await import('@/app/layout')
    const { Providers } = await import('@/components/providers')

    mockRequestHeaders = new Headers({ 'x-pathname': '/login', 'x-nonce': 'nonce-1' })
    const loginLayout = (await RootLayout({ children: null })) as unknown as ElementNode
    const loginProviders = findElement(loginLayout, (el) => el.type === Providers)
    expect(loginProviders?.props?.disableSessionProvider).toBe(true)
    expect(loginProviders?.props?.nonce).toBe('nonce-1')

    mockRequestHeaders = new Headers({ 'x-pathname': '/dashboard', 'x-nonce': 'nonce-2' })
    const dashLayout = (await RootLayout({ children: null })) as unknown as ElementNode
    const dashProviders = findElement(dashLayout, (el) => el.type === Providers)
    expect(dashProviders?.props?.disableSessionProvider).toBe(false)
    expect(dashProviders?.props?.nonce).toBe('nonce-2')
  })

  it('Providers omits SessionProvider when disableSessionProvider is true (immune to StrictMode double-effect fetch)', async () => {
    const { Providers } = await import('@/components/providers')
    const { SessionProvider } = await import('next-auth/react')

    const loginTree = Providers({ children: null, nonce: 'n-1', disableSessionProvider: true }) as unknown as ElementNode
    expect(findElement(loginTree, (el) => el.type === SessionProvider)).toBeNull()

    const defaultTree = Providers({ children: null }) as unknown as ElementNode
    const defaultSp = findElement(defaultTree, (el) => el.type === SessionProvider)
    expect(defaultSp).not.toBeNull()
    expect(defaultSp?.props?.refetchOnWindowFocus).toBe(false)
    expect(defaultSp?.props?.refetchInterval).toBe(0)
  })

  it('blocks submission before hydration and blocks duplicate concurrent submissions via ref guard', async () => {
    const { assign } = installMockWindow()
    const harness = await createLoginHarness()
    harness.setCredentials('user@unihr.test', 'synthetic-pw')

    // Pre-hydration submit is completely blocked
    harness.setHydrated(false)
    expect(harness.getSubmitButton().props?.disabled).toBe(true)
    await harness.submit()
    expect(mockSignIn).not.toHaveBeenCalled()
    expect(assign).not.toHaveBeenCalled()

    // Hydrated concurrent duplicate submissions invoke signIn exactly once
    harness.setHydrated(true)
    expect(harness.getSubmitButton().props?.disabled).toBe(false)
    let resolveSignIn: (value: SignInResponse) => void = () => {}
    mockSignIn.mockImplementationOnce(
      () => new Promise<SignInResponse>((resolve) => {
        resolveSignIn = resolve
      })
    )
    const first = harness.submit()
    const second = harness.submit()
    expect(mockSignIn).toHaveBeenCalledTimes(1)
    expect(harness.isLoading()).toBe(true)

    resolveSignIn({ ok: true, status: 200, error: null, url: 'http://localhost:3001/dashboard' })
    await Promise.all([first, second])

    // On success: loading stays true until navigation completes, and duplicate submit stays blocked
    expect(harness.isLoading()).toBe(true)
    expect(assign).toHaveBeenCalledTimes(1)
    expect(assign).toHaveBeenCalledWith('/dashboard')
    await harness.submit()
    expect(mockSignIn).toHaveBeenCalledTimes(1)
  })

  it('rejects undefined, thrown, CSRF, !ok, 503, and explicit errors without navigating', async () => {
    const { assign } = installMockWindow()

    // 1. undefined response
    {
      const h = await createLoginHarness()
      h.setCredentials('user@unihr.test', 'synthetic-pw')
      mockSignIn.mockResolvedValueOnce(undefined)
      await h.submit()
      expect(h.getErrorText()).toBe('Unable to sign in right now. Please try again.')
      expect(h.isLoading()).toBe(false)
      expect(assign).not.toHaveBeenCalled()
    }

    // 2. signIn throws
    {
      const h = await createLoginHarness()
      h.setCredentials('user@unihr.test', 'synthetic-pw')
      mockSignIn.mockRejectedValueOnce(new Error('network failure'))
      await h.submit()
      expect(h.getErrorText()).toBe('Unable to sign in right now. Please try again.')
      expect(h.isLoading()).toBe(false)
      expect(assign).not.toHaveBeenCalled()
    }

    // 3. CSRF mismatch (NextAuth returns HTTP 200 with ok=true, error=null, url=?csrf=true)
    {
      const h = await createLoginHarness()
      h.setCredentials('user@unihr.test', 'synthetic-pw')
      mockSignIn.mockResolvedValueOnce({
        ok: true,
        status: 200,
        error: null,
        url: 'http://localhost:3001/api/auth/signin?csrf=true',
      })
      await h.submit()
      expect(h.getErrorText()).toBe('Your sign-in request expired or could not be verified. Please try again.')
      expect(h.isLoading()).toBe(false)
      expect(assign).not.toHaveBeenCalled()
    }

    // 4. !res.ok with null error (HTTP 401)
    {
      const h = await createLoginHarness()
      h.setCredentials('user@unihr.test', 'synthetic-pw')
      mockSignIn.mockResolvedValueOnce({ ok: false, status: 401, error: null, url: null })
      await h.submit()
      expect(h.getErrorText()).toBe('Invalid email or password, or sign-in is not permitted from this network.')
      expect(h.isLoading()).toBe(false)
      expect(assign).not.toHaveBeenCalled()
    }

    // 5. HTTP 503 transient failure
    {
      const h = await createLoginHarness()
      h.setCredentials('user@unihr.test', 'synthetic-pw')
      mockSignIn.mockResolvedValueOnce({ ok: false, status: 503, error: null, url: null })
      await h.submit()
      expect(h.getErrorText()).toBe('Unable to sign in right now. Please try again.')
      expect(h.isLoading()).toBe(false)
      expect(assign).not.toHaveBeenCalled()
    }

    // 6. MFA_REQUIRED & MFA_INVALID & Too many attempts
    {
      const h = await createLoginHarness()
      h.setCredentials('owner@unihr.test', 'synthetic-pw')
      mockSignIn.mockResolvedValueOnce({ ok: false, status: 401, error: 'MFA_REQUIRED', url: null })
      await h.submit()
      expect(h.isMfaRequired()).toBe(true)
      expect(h.getErrorText()).toBe('Enter the 6-digit code from your authenticator app to continue.')
      expect(h.isLoading()).toBe(false)

      mockSignIn.mockResolvedValueOnce({ ok: false, status: 401, error: 'MFA_INVALID', url: null })
      await h.submit()
      expect(h.isMfaRequired()).toBe(true)
      expect(h.getErrorText()).toBe('Invalid or expired verification code. Try again.')
      expect(h.isLoading()).toBe(false)

      mockSignIn.mockResolvedValueOnce({
        ok: false,
        status: 401,
        error: 'Too many attempts, try again later',
        url: null,
      })
      await h.submit()
      expect(h.getErrorText()).toBe('Too many attempts, try again later')
      expect(mockToast).toHaveBeenLastCalledWith(
        expect.objectContaining({
          title: 'Too many attempts, try again later',
          description: 'Account locked due to multiple failed attempts.',
          variant: 'destructive',
        })
      )
      expect(assign).not.toHaveBeenCalled()
    }
  })

  it('sanitizes callbackUrl, skips redundant getSession(), and uses single full document navigation on success', async () => {
    const { assign } = installMockWindow()

    // Valid internal path is preserved
    {
      const h = await createLoginHarness('callbackUrl=/leaves?tab=approvals')
      h.setCredentials('user@unihr.test', 'synthetic-pw')
      mockSignIn.mockResolvedValueOnce({
        ok: true,
        status: 200,
        error: null,
        url: 'http://localhost:3001/leaves?tab=approvals',
      })
      await h.submit()
      expect(mockSignIn).toHaveBeenCalledWith(
        'credentials',
        expect.objectContaining({ callbackUrl: '/leaves?tab=approvals', redirect: false })
      )
      expect(mockGetSession).not.toHaveBeenCalled()
      expect(mockClearOnboardingSnoozeKeys).toHaveBeenCalledTimes(1)
      expect(assign).toHaveBeenCalledWith('/leaves?tab=approvals')
    }

    // External / protocol-relative / backslash / auth-loop callbackUrls fall back to /dashboard
    const unsafeCallbacks = [
      'https://evil.example/phish',
      '//evil.example/phish',
      '/\\evil.example',
      '/%5cevil.example',
      '/login',
      '/login?error=SessionExpired',
      '/login/callback',
      '/api',
      '/api/auth/signout',
      '/',
    ]
    for (const badUrl of unsafeCallbacks) {
      assign.mockClear()
      mockSignIn.mockClear()
      const h = await createLoginHarness(`callbackUrl=${encodeURIComponent(badUrl)}`)
      h.setCredentials('user@unihr.test', 'synthetic-pw')
      mockSignIn.mockResolvedValueOnce({
        ok: true,
        status: 200,
        error: null,
        url: 'http://localhost:3001/dashboard',
      })
      await h.submit()
      expect(mockSignIn).toHaveBeenCalledWith(
        'credentials',
        expect.objectContaining({ callbackUrl: '/dashboard', redirect: false })
      )
      expect(assign).toHaveBeenCalledWith('/dashboard')
    }
  })
})
