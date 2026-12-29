'use client'

import { Suspense, useRef, useState, useSyncExternalStore } from 'react'
import { signIn, type SignInResponse } from 'next-auth/react'
import { useSearchParams } from 'next/navigation'
import Image from 'next/image'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { Loader2, AlertCircle } from 'lucide-react'
import { clearOnboardingSnoozeKeys } from '@/lib/tutorial/onboarding'

const DEFAULT_CALLBACK_PATH = '/dashboard'
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/
const emptySubscribe = () => () => {}
const getHydratedSnapshot = () => true
const getServerHydratedSnapshot = () => false

function resolveSafeCallbackPath(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return DEFAULT_CALLBACK_PATH
  const candidate = raw.trim()
  if (!candidate.startsWith('/') || candidate.startsWith('//')) return DEFAULT_CALLBACK_PATH
  if (candidate.includes('\\') || CONTROL_CHAR_RE.test(candidate)) return DEFAULT_CALLBACK_PATH
  try {
    const decoded = decodeURIComponent(candidate)
    if (decoded.startsWith('//') || decoded.includes('\\') || CONTROL_CHAR_RE.test(decoded)) {
      return DEFAULT_CALLBACK_PATH
    }
    const parsed = new URL(candidate, 'http://localhost')
    if (parsed.origin !== 'http://localhost' || !parsed.pathname.startsWith('/')) {
      return DEFAULT_CALLBACK_PATH
    }
    if (
      parsed.pathname === '/' ||
      parsed.pathname === '/login' ||
      parsed.pathname.startsWith('/login/') ||
      parsed.pathname === '/api' ||
      parsed.pathname.startsWith('/api/')
    ) {
      return DEFAULT_CALLBACK_PATH
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return DEFAULT_CALLBACK_PATH
  }
}

function isCsrfFailureUrl(url: string | null | undefined): boolean {
  if (!url) return false
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost'
    const parsed = new URL(url, base)
    return parsed.searchParams.get('csrf') === 'true'
  } catch {
    return url.includes('csrf=true')
  }
}

function LoginForm() {
  const searchParams = useSearchParams()
  const initialError = searchParams?.get('error')
  const callbackTarget = resolveSafeCallbackPath(searchParams?.get('callbackUrl'))
  const hydrated = useSyncExternalStore(
    emptySubscribe,
    getHydratedSnapshot,
    getServerHydratedSnapshot
  )
  const submittingRef = useRef(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [mfaRequired, setMfaRequired] = useState(false)
  const [useRecoveryCode, setUseRecoveryCode] = useState(false)
  const [totpCode, setTotpCode] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(
    initialError?.includes('Too many attempts')
      ? 'Too many attempts, try again later'
      : initialError === 'NetworkRestricted'
        ? 'Access is restricted from this network. Please connect from an authorized office network.'
        : initialError === 'SessionExpired'
          ? 'Your session has expired. Please sign in again.'
          : initialError === 'SessionRevoked'
            ? 'Your session was signed out. Please sign in again.'
            : null
  )

  function failSubmit(message: string, toastTitle = 'Login failed', toastDescription = message) {
    submittingRef.current = false
    setLoading(false)
    setErrorMessage(message)
    toast({ title: toastTitle, description: toastDescription, variant: 'destructive' })
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!hydrated || submittingRef.current) return
    submittingRef.current = true
    setLoading(true)
    setErrorMessage(null)

    let res: SignInResponse | undefined
    try {
      res = await signIn('credentials', {
        email,
        password,
        ...(mfaRequired
          ? useRecoveryCode
            ? { recoveryCode }
            : { totpCode }
          : {}),
        callbackUrl: callbackTarget,
        redirect: false,
      })
    } catch {
      failSubmit('Unable to sign in right now. Please try again.')
      return
    }

    if (!res) {
      failSubmit('Unable to sign in right now. Please try again.')
      return
    }

    if (isCsrfFailureUrl(res.url)) {
      failSubmit('Your sign-in request expired or could not be verified. Please try again.')
      return
    }

    if (res.error) {
      if (res.error === 'MFA_REQUIRED' || res.error.includes('MFA_REQUIRED')) {
        submittingRef.current = false
        setLoading(false)
        setMfaRequired(true)
        setErrorMessage('Enter the 6-digit code from your authenticator app to continue.')
        return
      }
      if (res.error === 'MFA_INVALID' || res.error.includes('MFA_INVALID')) {
        submittingRef.current = false
        setLoading(false)
        setMfaRequired(true)
        setErrorMessage('Invalid or expired verification code. Try again.')
        return
      }
      if (res.error === 'Too many attempts, try again later' || res.error.includes('Too many attempts')) {
        failSubmit(
          'Too many attempts, try again later',
          'Too many attempts, try again later',
          'Account locked due to multiple failed attempts.'
        )
        return
      }
      failSubmit('Invalid email or password, or sign-in is not permitted from this network.')
      return
    }

    if (!res.ok || (typeof res.status === 'number' && res.status >= 400)) {
      if (res.status === 503) {
        failSubmit('Unable to sign in right now. Please try again.')
        return
      }
      failSubmit('Invalid email or password, or sign-in is not permitted from this network.')
      return
    }

    try {
      clearOnboardingSnoozeKeys(typeof window !== 'undefined' ? window.sessionStorage : null)
      window.location.assign(callbackTarget)
    } catch {
      failSubmit('Unable to complete sign-in navigation. Please try again.')
    }
  }

  return (
    <div className="grid min-h-dvh grid-cols-1 md:grid-cols-[55fr_45fr]">
      {/* ── Brand panel ──────────────────────────────────────────── */}
      <div
        className="login-brand-anim relative flex flex-col justify-center overflow-hidden bg-primary text-primary-foreground
                   px-16 py-20 max-md:flex-row max-md:items-center max-md:px-6 max-md:py-5"
      >
        {/* SVG grain overlay */}
        <svg
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            pointerEvents: 'none',
            userSelect: 'none',
          }}
        >
          <filter id="login-grain">
            <feTurbulence type="fractalNoise" baseFrequency="0.65" numOctaves="3" stitchTiles="stitch" />
            <feColorMatrix type="saturate" values="0" />
          </filter>
          <rect width="100%" height="100%" filter="url(#login-grain)" opacity="0.07" />
        </svg>

        {/* Wordmark */}
        <span
          className="relative z-10 inline-flex items-center gap-3 font-display tracking-[0.12em] text-lg uppercase text-primary-foreground
                     mb-6 max-md:mb-0 max-md:mr-5"
        >
          <Image
            src="/icons/lean-logo.png"
            alt="LEAN"
            width={32}
            height={32}
            sizes="32px"
            loading="eager"
            className="h-8 w-8 rounded-lg object-contain shrink-0"
          />
          <span>UniHR</span>
        </span>

        {/* Display headline */}
        <h1
          className="relative z-10 font-sans font-semibold leading-tight text-primary-foreground max-md:hidden"
          style={{
            fontSize: 'clamp(2rem, 4.5vw, 3.25rem)',
            letterSpacing: '-0.02em',
            textWrap: 'balance',
          }}
        >
          Work,<br />simplified.
        </h1>
        {/* Mobile headline — shorter, inline with wordmark */}
        <span
          className="relative z-10 font-sans font-semibold leading-tight text-primary-foreground/80 md:hidden"
          style={{ fontSize: 'clamp(1.1rem, 4vw, 1.4rem)', letterSpacing: '-0.01em' }}
        >
          Work, simplified.
        </span>
      </div>

      {/* ── Form panel ───────────────────────────────────────────── */}
      <div className="flex flex-col justify-center min-h-full px-10 py-16 max-md:px-6 max-md:py-8 bg-card">
        <div className="w-full max-w-sm mx-auto">
          {/* Form heading */}
          <h2 className="login-form-anim font-sans font-semibold mb-6 text-foreground text-[1.25rem]">
            Sign in
          </h2>

          <form onSubmit={onSubmit} noValidate className="space-y-5">
            {/* Error alert */}
            {errorMessage && (
              <div
                className="flex items-center gap-2 p-3 rounded-lg border border-destructive bg-destructive/10 text-destructive text-sm"
                role="alert"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Email field */}
            <div className="login-field-email space-y-1.5">
              <Label
                htmlFor="email"
                className="font-sans font-medium text-sm text-foreground"
              >
                Work email
              </Label>
              <Input
                id="email"
                type="email"
                placeholder="you@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="username"
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="none"
                enterKeyHint="next"
                aria-invalid={errorMessage ? true : undefined}
                className="min-h-11 text-base [font-size:max(1rem,1em)] border-input
                           focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-offset-2
                           [@media(pointer:coarse)]:min-h-12"
              />
            </div>

            {/* Password field */}
            <div className="login-field-password space-y-1.5">
              <Label
                htmlFor="password"
                className="font-sans font-medium text-sm text-foreground"
              >
                Password
              </Label>
              <Input
                id="password"
                type="password"
                placeholder="Enter password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                enterKeyHint="done"
                className="min-h-11 text-base [font-size:max(1rem,1em)] border-input
                           focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-offset-2
                           [@media(pointer:coarse)]:min-h-12"
              />
            </div>

            {/* MFA challenge field (shown only after primary password check succeeds for MFA-enabled Owner) */}
            {mfaRequired && (
              <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
                <div className="flex items-center justify-between gap-2">
                  <Label
                    htmlFor={useRecoveryCode ? 'recoveryCode' : 'totpCode'}
                    className="font-sans font-medium text-sm text-foreground"
                  >
                    {useRecoveryCode ? 'Recovery code' : 'Authenticator code'}
                  </Label>
                  <button
                    type="button"
                    onClick={() => {
                      setUseRecoveryCode((prev) => !prev)
                      setTotpCode('')
                      setRecoveryCode('')
                      setErrorMessage(null)
                    }}
                    className="text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                  >
                    {useRecoveryCode ? 'Use authenticator app' : 'Use recovery code'}
                  </button>
                </div>
                {useRecoveryCode ? (
                  <Input
                    id="recoveryCode"
                    type="text"
                    placeholder="XXXX-XXXX-XXXX"
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                    required
                    autoComplete="one-time-code"
                    spellCheck={false}
                    className="min-h-11 font-mono text-base tracking-wider border-input"
                  />
                ) : (
                  <Input
                    id="totpCode"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    placeholder="000000"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    required
                    autoComplete="one-time-code"
                    className="min-h-11 font-mono text-base tracking-[0.25em] border-input"
                  />
                )}
              </div>
            )}

            {/* Submit button */}
            <div className="login-field-submit pt-1">
              <Button
                type="submit"
                disabled={!hydrated || loading}
                className="w-full rounded-lg min-h-11 text-[0.9375rem] font-medium
                           bg-primary text-primary-foreground hover:bg-primary/90
                           focus-visible:ring-2 focus-visible:ring-ring
                           focus-visible:ring-offset-2
                           [@media(pointer:coarse)]:min-h-12"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                {mfaRequired ? 'Verify and sign in' : 'Sign in'}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div
          className="min-h-dvh grid grid-cols-1 md:grid-cols-[55fr_45fr] bg-cover"
          style={{ backgroundColor: '#0d2d2d' }}
          aria-hidden="true"
        >
          <div className="hidden md:block" />
          <div className="bg-card" />
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  )
}

