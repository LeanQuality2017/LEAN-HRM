import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { Providers } from "@/components/providers";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "LEAN CUBE",
  description: "Unified multi-company HRMS: attendance, payroll, recruitment, performance, training & placement.",
  manifest: "/manifest.json",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "UniHR" },
  icons: {
    icon: "/icons/lean-logo.png",
    apple: "/icons/icon-192.png",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAF9F6" },
    { media: "(prefers-color-scheme: dark)", color: "#09090B" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const requestHeaders = await headers();
  const nonce = requestHeaders.get("x-nonce") ?? undefined;
  const pathname = requestHeaders.get("x-pathname") ?? "";
  // Skip mounting NextAuth SessionProvider on /login so React StrictMode dev double-effects
  // cannot fire an unauthenticated mount GET /api/auth/session request that races with sign-in.
  const disableSessionProvider = pathname === "/login";
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preload" as="font" type="font/woff2" href="/fonts/outfit.woff2" crossOrigin="anonymous" />
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
      </head>
      <body
        className="antialiased bg-background text-foreground"
      >
        <Providers nonce={nonce} disableSessionProvider={disableSessionProvider}>
          {children}
          <Toaster />
        </Providers>
      </body>
    </html>
  );
}
