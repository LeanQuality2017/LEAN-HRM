'use client'

import { SessionProvider } from 'next-auth/react'
import { ThemeProvider } from 'next-themes'

export function Providers({
  children,
  nonce,
  disableSessionProvider = false,
}: {
  children: React.ReactNode
  nonce?: string
  disableSessionProvider?: boolean
}) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      enableSystem
      disableTransitionOnChange
      nonce={nonce}
    >
      {disableSessionProvider ? (
        children
      ) : (
        <SessionProvider refetchOnWindowFocus={false} refetchInterval={0}>
          {children}
        </SessionProvider>
      )}
    </ThemeProvider>
  )
}
