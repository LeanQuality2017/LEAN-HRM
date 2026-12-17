'use client'

import { useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { signOut } from 'next-auth/react'
import { cn } from '@/lib/utils'
import { ROLE_LABELS } from '@/lib/constants'
import {
  LayoutDashboard, Building2, Users, Package, BookMarked, CalendarCheck, CalendarX, FileText, Wallet,
  Briefcase, Target, GraduationCap, BookOpen, ReceiptIndianRupee, ClipboardCheck,
  Handshake, Megaphone, Mail, UserCircle, LogOut, Menu, Bell, X, ShieldCheck, Clock, CalendarOff, KeyRound, FileCheck2, Circle, ChevronRight, type LucideIcon,
} from 'lucide-react'
import { getVisibleNavItems, type EnabledModules } from '@/lib/nav'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { PwaRegister } from '@/components/pwa-register'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar'

export interface ShellUser {
  id: string; name: string; email: string; role: string; employeeCode: string | null
}
export interface ShellCompany { id: string; name: string; code: string; type: string }

const NAV_ICONS: Record<string, LucideIcon> = {
  '/dashboard': LayoutDashboard,
  '/companies': Building2,
  '/employees': Users,
  '/assets': Package,
  '/training': BookMarked,
  '/accounts': KeyRound,
  '/settings/shifts': Clock,
  '/settings/week-off': CalendarOff,
  '/settings/leave-accrual': CalendarCheck,
  '/attendance': CalendarCheck,
  '/leaves': CalendarX,
  '/work-reports': FileText,
  '/payroll': Wallet,
  '/payroll/settlement': FileCheck2,
  '/recruitment': Briefcase,
  '/performance': Target,
  '/institute/students': GraduationCap,
  '/institute/courses': BookOpen,
  '/institute/fees': ReceiptIndianRupee,
  '/institute/assessments': ClipboardCheck,
  '/institute/placements': Handshake,
  '/announcements': Megaphone,
  '/company-mail': Mail,
  '/audit': ShieldCheck,
  '/profile': UserCircle,
}

function formatSegmentLabel(segment: string): string {
  return segment
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

function buildBreadcrumbs(
  pathname: string | null,
  items: ReturnType<typeof getVisibleNavItems>
): Array<{ href: string; label: string; isLink: boolean }> {
  const labelByHref = new Map<string, string>()
  for (const item of items) {
    if (item.href) labelByHref.set(item.href, item.label)
  }

  const segments = (pathname ?? '/').split('/').filter(Boolean)
  return segments.map((segment, index) => {
    const href = '/' + segments.slice(0, index + 1).join('/')
    const knownLabel = labelByHref.get(href)
    return {
      href,
      label: knownLabel ?? formatSegmentLabel(segment),
      isLink: Boolean(knownLabel) && index < segments.length - 1,
    }
  })
}

function ShellNavLinks({
  user,
  enabledModules,
  onNavigate,
}: {
  user: ShellUser
  enabledModules?: EnabledModules
  onNavigate?: () => void
}) {
  const pathname = usePathname()
  const items = getVisibleNavItems(user.role, enabledModules)

  // Highlight the deepest matching route so /payroll does not stay active while
  // the viewer is inside /payroll/settlement.
  const activeHref = items.reduce<string | null>((best, candidate) => {
    if (!candidate.href) return best
    const matches =
      pathname === candidate.href || Boolean(pathname?.startsWith(candidate.href + '/'))
    if (!matches) return best
    if (!best || candidate.href.length > best.length) return candidate.href
    return best
  }, null)

  return (
    <nav className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5">
      {items.map((item, i) => {
        if (!item.href) {
          return (
            <div
              key={`sep-${i}-${item.label}`}
              className="px-2.5 pt-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground group-data-[collapsible=icon]:hidden"
            >
              {item.label}
            </div>
          )
        }
        const Icon = NAV_ICONS[item.href] ?? Circle
        const isActive = item.href === activeHref
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={isActive ? 'page' : undefined}
            title={item.label}
            className={cn(
              'flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors',
              'min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card',
              'group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-2',
              isActive
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="truncate group-data-[collapsible=icon]:hidden">{item.label}</span>
          </Link>
        )
      })}
    </nav>
  )
}

export function AppShell({
  user, companies, unreadCount, enabledModules, children,
}: {
  user: ShellUser
  companies: ShellCompany[]
  unreadCount: number
  enabledModules?: EnabledModules
  children: React.ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()
  const [mobileOpen, setMobileOpen] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement | null>(null)
  const drawerRef = useRef<HTMLElement | null>(null)
  const lastTriggerRef = useRef<HTMLElement | null>(null)

  // Close the mobile drawer on Escape and return focus to the menu trigger.
  useEffect(() => {
    if (!mobileOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setMobileOpen(false)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [mobileOpen])

  // Remember the trigger that opened the drawer so focus returns on close.
  useEffect(() => {
    if (mobileOpen) {
      lastTriggerRef.current =
        (menuButtonRef.current as HTMLElement | null) ??
        (document.activeElement as HTMLElement | null)
    } else if (lastTriggerRef.current) {
      lastTriggerRef.current.focus()
      lastTriggerRef.current = null
    }
  }, [mobileOpen])

  const ledgerSummary =
    companies.length === 1
      ? `${companies[0].code} · ${companies[0].type === 'INSTITUTE' ? 'T&P' : 'Normal'}`
      : `${companies.length} companies`
  const breadcrumbs = buildBreadcrumbs(pathname, getVisibleNavItems(user.role, enabledModules))

  return (
    <SidebarProvider>
      <Sidebar collapsible="icon">
        <aside aria-label="Sidebar navigation" className="flex flex-1 flex-col min-h-0 bg-card text-card-foreground border-r border-border">
          <SidebarHeader className="h-14 flex-row items-center gap-2 border-b border-border bg-card px-3">
            <Link
              href={user.role === 'SUPER_ADMIN' ? '/companies' : '/dashboard'}
              className="flex items-center gap-2.5 font-bold text-card-foreground min-w-0"
            >
              <Image
                src="/icons/lean-logo.png"
                alt="LEAN"
                width={28}
                height={28}
                loading="eager"
                className="h-7 w-7 rounded-lg object-contain shrink-0"
              />
              <span className="font-display text-lg tracking-wide truncate group-data-[collapsible=icon]:hidden">
                UniHR
              </span>
            </Link>
          </SidebarHeader>

          <SidebarContent className="bg-card">
            <ShellNavLinks user={user} enabledModules={enabledModules} />
          </SidebarContent>

          <SidebarFooter className="border-t border-zinc-200 dark:border-zinc-800 bg-card p-2 group-data-[collapsible=icon]:hidden">
            <PwaRegister />
          </SidebarFooter>
        </aside>
      </Sidebar>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-foreground/45" onClick={() => setMobileOpen(false)} />
          <aside
            ref={drawerRef}
            id="app-shell-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            className="absolute left-0 top-0 bottom-0 w-64 bg-card text-card-foreground flex flex-col border-r border-border animate-in slide-in-from-left duration-200"
          >
            <div className="flex h-14 items-center justify-between px-4 border-b border-border">
              <span className="flex items-center gap-2.5 font-bold text-card-foreground">
                <Image
                  src="/icons/lean-logo.png"
                  alt="LEAN"
                  width={28}
                  height={28}
                  className="h-7 w-7 rounded-lg object-contain shrink-0"
                />
                <span className="font-display text-lg tracking-wide">UniHR</span>
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="min-h-11 min-w-11 text-card-foreground hover:bg-accent hover:text-accent-foreground"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation menu"
              >
                <X className="h-5 w-5" />
              </Button>
            </div>
            <ShellNavLinks
              user={user}
              enabledModules={enabledModules}
              onNavigate={() => setMobileOpen(false)}
            />
            <div className="px-2 pb-2 mt-auto border-t border-zinc-200 dark:border-zinc-800 pt-2">
              <PwaRegister />
            </div>
          </aside>
        </div>
      )}

      <SidebarInset className="min-w-0 bg-background">
        <header className="sticky top-0 z-40 flex h-14 shrink-0 items-center gap-3 border-b border-border bg-card px-3 sm:px-4">
          <Button
            ref={menuButtonRef}
            variant="ghost"
            size="icon"
            className="md:hidden min-h-11 min-w-11"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={mobileOpen}
            aria-controls="app-shell-drawer"
          >
            <Menu className="h-5 w-5" />
          </Button>

          <SidebarTrigger className="hidden md:inline-flex min-h-11 min-w-11" />

          <Link
            href={user.role === 'SUPER_ADMIN' ? '/companies' : '/dashboard'}
            className="flex md:hidden items-center gap-2 font-bold text-foreground"
          >
            <Image
              src="/icons/lean-logo.png"
              alt="LEAN"
              width={28}
              height={28}
              loading="eager"
              className="h-7 w-7 rounded-lg object-contain shrink-0"
            />
            <span className="font-display text-lg tracking-wide">UniHR</span>
          </Link>

          {/* Ledger-style company context: code + type on a single tabular line. */}
          <div
            className="hidden md:flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
            aria-label="Accessible companies"
          >
            <span className="text-foreground font-semibold tracking-wide uppercase">Companies:</span>
            {companies.map((c, i) => (
              <span key={c.id} className="flex items-center gap-1.5">
                {i > 0 && <span aria-hidden="true">·</span>}
                <span>{c.code}</span>
                <span className="text-muted-foreground">{c.type === 'INSTITUTE' ? 'T&P' : 'Normal'}</span>
              </span>
            ))}
          </div>

          {/* Compact single-line ledger summary on mobile (< md): code + type. */}
          <div
            className="md:hidden ml-1 text-xs text-muted-foreground tabular-nums truncate"
            aria-label="Accessible companies"
          >
            <span className="text-foreground font-semibold uppercase">Companies:</span>{' '}
            <span>{ledgerSummary}</span>
          </div>

          {breadcrumbs.length > 0 && (
            <nav
              aria-label="Breadcrumb"
              className="hidden md:flex items-center gap-1.5 border-l border-border pl-3 text-xs text-muted-foreground min-w-0"
            >
              {breadcrumbs.map((crumb, i) => (
                <span key={crumb.href} className="flex items-center gap-1.5 min-w-0">
                  {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" aria-hidden="true" />}
                  {crumb.isLink ? (
                    <Link
                      href={crumb.href}
                      className="truncate hover:text-foreground transition-colors"
                    >
                      {crumb.label}
                    </Link>
                  ) : (
                    <span
                      className={cn(
                        'truncate',
                        i === breadcrumbs.length - 1 && 'font-medium text-foreground'
                      )}
                    >
                      {crumb.label}
                    </span>
                  )}
                </span>
              ))}
            </nav>
          )}

          <div className="ml-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="relative min-h-11 min-w-11"
              onClick={() => router.push('/dashboard#notifications')}
              aria-label={
                unreadCount > 0
                  ? `Notifications, ${unreadCount} unread`
                  : 'Notifications'
              }
            >
              <Bell className="h-5 w-5" />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 h-4 min-w-4 rounded-full bg-brand-gold text-brand-gold-foreground text-[10px] font-semibold flex items-center justify-center px-1 tabular-nums">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </Button>

            <div className="pl-2 border-l border-zinc-200 dark:border-zinc-800">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="gap-2 px-2 min-h-11">
                    {/* Preserved bg-teal-100 selector for phase1-ledger-shell.spec.ts */}
                    <span className="w-7 h-7 rounded-full bg-teal-100 text-primary text-xs font-bold flex items-center justify-center">
                      {user.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
                    </span>
                    <span className="hidden sm:block text-sm max-w-[140px] truncate">{user.name}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel>
                    <div className="text-sm font-semibold">{user.name}</div>
                    <div className="text-xs text-muted-foreground">{user.email}</div>
                    <div className="mt-1 flex gap-1.5">
                      <Badge className="text-[10px]">{ROLE_LABELS[user.role]}</Badge>
                      {user.employeeCode && <Badge variant="outline" className="text-[10px]">{user.employeeCode}</Badge>}
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => router.push('/profile')}>My Profile</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => signOut({ callbackUrl: '/login' })} className="text-destructive">
                    <LogOut className="h-4 w-4 mr-2" /> Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </header>

        <div className="flex-1 min-w-0 p-4 sm:p-6 bg-background">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  )
}
