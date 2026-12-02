'use client'

import { Suspense, useState } from 'react'
import { signIn, getSession } from 'next-auth/react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { Loader2, AlertCircle } from 'lucide-react'

function LoginForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const initialError = searchParams?.get('error')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(
    initialError?.includes('Too many attempts') ? 'Too many attempts, try again later' : null
  )

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setErrorMessage(null)
    const res = await signIn('credentials', { email, password, redirect: false })
    setLoading(false)
    if (res?.error) {
      if (res.error === 'Too many attempts, try again later' || res.error.includes('Too many attempts')) {
        setErrorMessage('Too many attempts, try again later')
        toast({ title: 'Too many attempts, try again later', description: 'Account locked due to multiple failed attempts.', variant: 'destructive' })
      } else {
        setErrorMessage('Invalid email or password.')
        toast({ title: 'Login failed', description: 'Invalid email or password.', variant: 'destructive' })
      }
    } else {
      const session = await getSession()
      const destination = session?.user?.role === 'SUPER_ADMIN' ? '/companies' : '/dashboard'
      router.push(destination)
      router.refresh()
    }
  }

  return (
    <div className="grid min-h-dvh grid-cols-1 md:grid-cols-[55fr_45fr]">
      {/* ── Brand panel ──────────────────────────────────────────── */}
      <div
        className="login-brand-anim relative flex flex-col justify-center overflow-hidden
                   px-16 py-20 max-md:flex-row max-md:items-center max-md:px-6 max-md:py-5"
        style={{ backgroundColor: '#0d2d2d', color: '#f0faf9' }}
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
          className="relative z-10 font-sans font-bold tracking-[0.1em] text-sm uppercase
                     mb-6 max-md:mb-0 max-md:mr-5"
          style={{ color: '#f0faf9' }}
        >
          UniHR
        </span>

        {/* Display headline */}
        <h1
          className="relative z-10 font-sans font-normal leading-tight max-md:hidden"
          style={{
            fontSize: 'clamp(2rem, 4.5vw, 3.25rem)',
            letterSpacing: '-0.02em',
            textWrap: 'balance',
            color: '#f0faf9',
          }}
        >
          Work,<br />simplified.
        </h1>
        {/* Mobile headline — shorter, inline with wordmark */}
        <span
          className="relative z-10 font-sans font-normal leading-tight md:hidden"
          style={{ fontSize: 'clamp(1.1rem, 4vw, 1.4rem)', letterSpacing: '-0.01em', color: 'rgba(240,250,249,0.75)' }}
        >
          Work, simplified.
        </span>
      </div>

      {/* ── Form panel ───────────────────────────────────────────── */}
      <div
        className="flex flex-col justify-center min-h-full px-10 py-16
                   max-md:px-6 max-md:py-8"
        style={{ backgroundColor: '#f8faf9' }}
      >
        <div className="w-full max-w-sm mx-auto">
          {/* Form heading */}
          <h2
            className="login-form-anim font-sans font-semibold mb-6"
            style={{ fontSize: '1.25rem', color: '#0d1c1a' }}
          >
            Sign in
          </h2>

          <form onSubmit={onSubmit} noValidate className="space-y-5">
            {/* Error alert */}
            {errorMessage && (
              <div
                className="flex items-center gap-2 p-3 rounded-lg border text-sm"
                role="alert"
                style={{ backgroundColor: '#fef2f2', borderColor: '#fecaca', color: '#b91c1c' }}
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Email field */}
            <div className="login-field-email space-y-1.5">
              <Label
                htmlFor="email"
                className="font-sans font-medium text-[0.8125rem] uppercase tracking-[0.08em]"
                style={{ color: '#5a6e6c' }}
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
                className="min-h-11 text-base [font-size:max(1rem,1em)]
                           border-[#cbd5d4] focus-visible:ring-[#0f766e]
                           focus-visible:ring-2 focus-visible:ring-offset-1
                           [@media(pointer:coarse)]:min-h-12"
                style={{ backgroundColor: '#ffffff' }}
              />
            </div>

            {/* Password field */}
            <div className="login-field-password space-y-1.5">
              <div className="flex items-center justify-between">
                <Label
                  htmlFor="password"
                  className="font-sans font-medium text-[0.8125rem] uppercase tracking-[0.08em]"
                  style={{ color: '#5a6e6c' }}
                >
                  Password
                </Label>
                <Link
                  href="/forgot-password"
                  className="text-[0.8125rem] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0f766e] rounded"
                  style={{ color: '#5a6e6c' }}
                  onMouseEnter={(e) => ((e.currentTarget as HTMLAnchorElement).style.color = '#0f766e')}
                  onMouseLeave={(e) => ((e.currentTarget as HTMLAnchorElement).style.color = '#5a6e6c')}
                >
                  Forgot password?
                </Link>
              </div>
              <Input
                id="password"
                type="password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                enterKeyHint="done"
                className="min-h-11 text-base [font-size:max(1rem,1em)]
                           border-[#cbd5d4] focus-visible:ring-[#0f766e]
                           focus-visible:ring-2 focus-visible:ring-offset-1
                           [@media(pointer:coarse)]:min-h-12"
                style={{ backgroundColor: '#ffffff' }}
              />
            </div>

            {/* Submit button */}
            <div className="login-field-submit pt-1">
              <Button
                type="submit"
                disabled={loading}
                className="w-full rounded-full min-h-11 text-[0.9375rem] font-medium
                           tracking-[0.02em] text-white
                           hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[#0f766e]
                           focus-visible:ring-offset-2
                           [@media(pointer:coarse)]:min-h-12"
                style={{ backgroundColor: '#0f766e' }}
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                Sign in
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
          className="min-h-dvh grid grid-cols-1 md:grid-cols-[55fr_45fr]"
          aria-hidden="true"
        >
          <div style={{ backgroundColor: '#0d2d2d' }} />
          <div style={{ backgroundColor: '#f8faf9' }} />
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  )
}

