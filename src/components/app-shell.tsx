'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { signOut } from 'next-auth/react'
import { cn } from '@/lib/utils'
import { ROLE_LABELS } from '@/lib/constants'
import {
  LayoutDashboard, Building2, Users, Package, BookMarked, CalendarCheck, CalendarX, FileText, Wallet,
  Briefcase, Target, GraduationCap, BookOpen, ReceiptIndianRupee, ClipboardCheck,
  Handshake, Megaphone, Mail, UserCircle, LogOut, Menu, Bell, X, ShieldCheck, Clock, CalendarOff, KeyRound, FileCheck2, Circle, type LucideIcon,
} from 'lucide-react'
import { getVisibleNavItems, type EnabledModules } from '@/lib/nav'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { PwaRegister } from '@/components/pwa-register'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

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

export function AppShell({
  user, companies, unreadCount, enabledModules, children,
}: {
  user: ShellUser
  companies: ShellCompany[]
  unreadCount: number
  enabledModules?: EnabledModules
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement | null>(null)
  const drawerRef = useRef<HTMLDivElement | null>(null)
  const lastTriggerRef = useRef<HTMLElement | null>(null)

  // Close the mobile drawer on Escape and return focus to the menu trigger.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  // Remember the trigger that opened the drawer so focus returns on close.
  useEffect(() => {
    if (open) {
      lastTriggerRef.current =
        (menuButtonRef.current as HTMLElement | null) ??
        (document.activeElement as HTMLElement | null)
    } else if (lastTriggerRef.current) {
      lastTriggerRef.current.focus()
      lastTriggerRef.current = null
    }
  }, [open])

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

  const nav = (
    <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-0.5">
      {items.map((item, i) => {
        if (!item.href) {
          return (
            <div key={`sep-${i}-${item.label}`} className="px-3 pt-4 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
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
            onClick={() => setOpen(false)}
            aria-current={isActive ? 'page' : undefined}
            className={cn(
              'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
              'min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
              isActive
                ? 'bg-teal-700 text-white'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            {item.label}
          </Link>
        )
      })}
    </nav>
  )

  const ledgerSummary =
    companies.length === 1
      ? `${companies[0].code} · ${companies[0].type === 'INSTITUTE' ? 'T&P' : 'Normal'}`
      : `${companies.length} companies`

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top bar */}
      <header className="sticky top-0 z-40 border-b bg-background">
        <div className="flex h-14 items-center gap-3 px-3 sm:px-4">
          <Button
            ref={menuButtonRef}
            variant="ghost"
            size="icon"
            className="lg:hidden min-h-11 min-w-11"
            onClick={() => setOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={open}
            aria-controls="app-shell-drawer"
          >
            <Menu className="h-5 w-5" />
          </Button>
          <Link href={user.role === 'SUPER_ADMIN' ? '/companies' : '/dashboard'} className="flex items-center gap-2 font-bold text-teal-800">
            <span className="w-7 h-7 rounded-lg bg-teal-700 text-white flex items-center justify-center text-sm">U</span>
            UniHR
          </Link>
          {/* Ledger-style company context: code + type on a single tabular line. */}
          <div
            className="hidden md:flex items-center gap-1.5 ml-2 text-xs text-muted-foreground tabular-nums"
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
            className="md:hidden ml-1 text-xs text-muted-foreground tabular-nums"
            aria-label="Accessible companies"
          >
            <span className="text-foreground font-semibold uppercase">Companies:</span>{' '}
            <span>{ledgerSummary}</span>
          </div>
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
                <span className="absolute top-1 right-1 h-4 min-w-4 rounded-full bg-red-500 text-white text-[10px] flex items-center justify-center px-1">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="gap-2 px-2 min-h-11">
                  <span className="w-7 h-7 rounded-full bg-teal-100 text-teal-800 text-xs font-bold flex items-center justify-center">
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
                    <Badge className="bg-teal-700 text-[10px]">{ROLE_LABELS[user.role]}</Badge>
                    {user.employeeCode && <Badge variant="outline" className="text-[10px]">{user.employeeCode}</Badge>}
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => router.push('/profile')}>My Profile</DropdownMenuItem>
                <DropdownMenuItem onClick={() => signOut({ callbackUrl: '/login' })} className="text-red-600">
                  <LogOut className="h-4 w-4 mr-2" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        {/* Desktop sidebar */}
        <aside className="hidden lg:flex lg:flex-col w-56 shrink-0 border-r bg-card sticky top-14 h-[calc(100vh-3.5rem)]">
          {nav}
          <div className="px-2 pb-2 mt-auto">
            <PwaRegister />
          </div>
        </aside>

        {/* Mobile drawer */}
        {open && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
            <aside
              ref={drawerRef}
              id="app-shell-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Navigation menu"
              className="absolute left-0 top-0 bottom-0 w-64 bg-card flex flex-col border-r"
            >
              <div className="flex h-14 items-center justify-between px-4 border-b">
                <span className="font-bold text-teal-800">UniHR</span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="min-h-11 min-w-11"
                  onClick={() => setOpen(false)}
                  aria-label="Close navigation menu"
                >
                  <X className="h-5 w-5" />
                </Button>
              </div>
              {nav}
              <div className="px-2 pb-2 mt-auto">
                <PwaRegister />
              </div>
            </aside>
          </div>
        )}

        {/* Main */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 bg-background">{children}</main>
      </div>
    </div>
  )
}
