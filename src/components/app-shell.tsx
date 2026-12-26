'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { signOut } from 'next-auth/react'
import { cn } from '@/lib/utils'
import { ROLE_LABELS } from '@/lib/constants'
import {
  LayoutDashboard, Building2, Users, Package, BookMarked, CalendarCheck, CalendarX, FileText, Wallet, IndianRupee,
  Briefcase, Target, GraduationCap, BookOpen, ReceiptIndianRupee, ClipboardCheck,
  Handshake, Megaphone, Mail, UserCircle, LogOut, Menu, Bell, X, ShieldCheck, Clock, CalendarOff, KeyRound, FileCheck2, Circle, Settings, Search, ChevronRight, type LucideIcon,
} from 'lucide-react'
import { getVisibleNavItems, type EnabledModules } from '@/lib/nav'
import { LearningHubButton } from '@/components/tutorial/learning-hub-button'
import { clearOnboardingSnoozeKeys } from '@/lib/tutorial/onboarding'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogTrigger } from '@/components/ui/dialog'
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
  SidebarTrigger, useSidebar,
} from '@/components/ui/sidebar'

export interface ShellUser {
  id: string; name: string; displayName?: string; email: string; role: string; employeeCode: string | null
}
export interface ShellCompany { id: string; name: string; code: string; type: string; timezone?: string }

const NAV_ICONS: Record<string, LucideIcon> = {
  '/dashboard': LayoutDashboard,
  '/companies': Building2,
  '/employees': Users,
  '/employees/lifecycle': FileCheck2,
  '/assets': Package,
  '/training': BookMarked,
  '/accounts': KeyRound,
  '/settings/employment': Building2,
  '/settings/shifts': Clock,
  '/settings/week-off': CalendarOff,
  '/settings/leave-types': CalendarX,
  '/settings/leave-accrual': CalendarCheck,
  '/settings/payroll': Wallet,
  '/calendar': CalendarCheck,
  '/attendance': CalendarCheck,
  '/leaves': CalendarX,
  '/leaves/approvals': ClipboardCheck,
  '/settings/holidays': CalendarOff,
  '/work-reports': FileText,
  '/salary-zone': IndianRupee,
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

function tourTargetForNavLabel(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return `nav-${slug}`
}

export function buildBreadcrumbs(
  pathname: string | null,
  items: ReturnType<typeof getVisibleNavItems>
): Array<{ href: string; label: string; isLink: boolean }> {
  const labelByHref = new Map<string, string>()
  for (const item of items) {
    if (item.href) labelByHref.set(item.href, item.label)
  }

  const segments = (pathname ?? '/').split('/').filter(Boolean)
  const isStudentDraftEditPath =
    segments.length >= 4 &&
    segments[0] === 'institute' &&
    segments[1] === 'students' &&
    segments[2] === 'drafts'
  const isStudentProfilePath =
    segments.length === 3 &&
    segments[0] === 'institute' &&
    segments[1] === 'students' &&
    segments[2] !== 'new' &&
    segments[2] !== 'drafts'
  const canLinkStudents = labelByHref.has('/institute/students')

  return segments.map((segment, index) => {
    if (isStudentDraftEditPath && index === 2) {
      return {
        href: '/institute/students?view=drafts',
        label: 'Drafts',
        isLink: canLinkStudents,
      }
    }
    if (isStudentDraftEditPath && index === 3) {
      return {
        href: '/' + segments.slice(0, index + 1).join('/'),
        label: 'Edit Draft',
        isLink: false,
      }
    }
    if (isStudentProfilePath && index === 2) {
      return {
        href: '/' + segments.slice(0, index + 1).join('/'),
        label: 'Student Profile',
        isLink: false,
      }
    }

    const href = '/' + segments.slice(0, index + 1).join('/')
    const knownLabel = labelByHref.get(href)
    return {
      href,
      label: knownLabel ?? formatSegmentLabel(segment),
      isLink: Boolean(knownLabel) && index < segments.length - 1,
    }
  })
}

const sections = [
  { label: 'Dashboard', Icon: LayoutDashboard, paths: ['/dashboard'] },
  { label: 'Companies', Icon: Building2, paths: ['/companies'] },
  { label: 'Employees', Icon: Users, paths: ['/employees', '/employees/lifecycle'] },
  { label: 'Attendance', Icon: CalendarCheck, paths: ['/attendance', '/calendar'] },
  { label: 'Leaves', Icon: CalendarX, paths: ['/leaves', '/leaves/approvals'] },
  { label: 'SalaryZone', Icon: IndianRupee, paths: ['/salary-zone'] },
  { label: 'Payroll', Icon: Wallet, paths: ['/payroll', '/payroll/settlement'] },
  { label: 'Recruitment', Icon: Briefcase, paths: ['/recruitment'] },
  { label: 'Performance', Icon: Target, paths: ['/performance'] },
  { label: 'Work Reports', Icon: FileText, paths: ['/work-reports'] },
  { label: 'Resources', Icon: Package, paths: ['/assets', '/training'] },
  { label: 'Institute', Icon: GraduationCap, paths: ['/institute/students', '/institute/courses', '/institute/fees', '/institute/assessments', '/institute/placements'] },
  { label: 'Communication', Icon: Mail, paths: ['/announcements', '/company-mail'] },
  { label: 'Settings', Icon: Settings, paths: ['/accounts', '/settings/employment', '/settings/shifts', '/settings/holidays', '/settings/week-off', '/settings/leave-types', '/settings/leave-accrual', '/settings/payroll', '/audit'] },
]

function visiblePages(role: string, modules?: EnabledModules) {
  const pages = getVisibleNavItems(role, modules)
  return pages.flatMap(({ href, label }) => {
    if (!href) return []
    const group = sections.find(section => section.paths.includes(href))?.label ?? 'Account'
    return [{ href, label, group, Icon: NAV_ICONS[href] ?? Circle }]
  })
}

function PageSearch({ pages }: { pages: ReturnType<typeof visiblePages> }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const matches = pages.filter(page =>
    query.trim().toLowerCase().split(/\s+/).every(term =>
      [page.label, page.group, page.href].join(' ').toLowerCase().includes(term)
    )
  )
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('[role="dialog"]')) {
        e.preventDefault()
        setOpen(true)
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  function close() {
    setOpen(false)
    setQuery('')
  }
  return (
    <Dialog open={open} onOpenChange={value => value ? setOpen(true) : close()}>
      <DialogTrigger asChild>
        <button aria-label="Search pages" className="flex h-11 min-w-11 items-center justify-center gap-2 rounded-lg text-sm text-muted-foreground hover:text-foreground lg:w-64 lg:justify-start lg:border lg:bg-[#faf9f6] dark:lg:bg-muted lg:px-3">
          <Search size={17} /><span className="hidden lg:inline">Search pages</span>
          <kbd className="ml-auto hidden text-xs lg:inline">Ctrl K</kbd>
        </button>
      </DialogTrigger>
      <DialogContent className="gap-0 overflow-hidden p-0" onKeyDown={e => {
        const links = Array.from(results.current?.querySelectorAll('a') ?? [])
        const index = links.findIndex(link => link === document.activeElement)
        if (e.key === 'Enter' && e.target === input.current) links[0]?.click()
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          const next = index + (e.key === 'ArrowDown' ? 1 : -1)
          if (next === -1) input.current?.focus()
          else links[next < 0 ? links.length - 1 : next]?.focus()
        }
      }}>
        <DialogTitle className="sr-only">Search pages</DialogTitle>
        <DialogDescription className="sr-only">Use the arrow keys and Enter to open a page.</DialogDescription>
        <div className="flex items-center gap-3 border-b py-4 pl-5 pr-12">
          <Search size={18} />
          <input ref={input} aria-label="Page name" className="w-full bg-transparent outline-none" placeholder="Search by page or section" value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        <div ref={results} className="max-h-[55dvh] overflow-auto p-2">
          {matches.map(({ href, label, Icon, group }) => (
            <Link key={href} href={href} onClick={close} className="flex min-h-11 items-center gap-3 rounded-md px-3 text-sm hover:bg-muted focus:bg-muted">
              <Icon size={17} />{label}<span className="ml-auto text-xs text-muted-foreground">{group}</span>
            </Link>
          ))}
          {!matches.length && <p className="p-4 text-sm text-muted-foreground">No matching pages</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}

type VisiblePage = ReturnType<typeof visiblePages>[number]

function ShellNavLinks({ pages, onNavigate, forceExpanded = false }: {
  pages: VisiblePage[]
  onNavigate?: () => void
  forceExpanded?: boolean
}) {
  const pathname = usePathname()
  const { state, isMobile, expandOnInteract } = useSidebar()
  const compact = !forceExpanded && !isMobile && state === 'collapsed'
  const active = pages.filter(p => pathname === p.href || pathname.startsWith(p.href + '/'))
    .sort((a, b) => b.href.length - a.href.length)[0]
  const activeGroup = active?.group
  const [expanded, setExpanded] = useState<string | undefined>(activeGroup)

  useEffect(() => {
    setExpanded(activeGroup)
  }, [activeGroup])

  // Allow the tutorial system to expand the exact sidebar group and scroll a target into view.
  useEffect(() => {
    const handleReveal = (event: Event) => {
      const detail = (event as CustomEvent<{ href?: string; target?: string }>).detail
      if (!detail) return
      const matched = detail.href
        ? pages.find((page) => page.href === detail.href)
        : detail.target
          ? pages.find((page) => tourTargetForNavLabel(page.label) === detail.target)
          : undefined
      if (!matched) return
      if (compact) expandOnInteract()
      setExpanded(matched.group)
      const scrollTarget = detail.target ?? tourTargetForNavLabel(matched.label)
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const el = document.querySelector<HTMLElement>(
            `[data-tour="sidebar-nav"] [data-tour="${CSS.escape(scrollTarget)}"]`
          )
          el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
        })
      })
    }
    window.addEventListener('unihr:tutorial-reveal-nav', handleReveal)
    return () => window.removeEventListener('unihr:tutorial-reveal-nav', handleReveal)
  }, [compact, expandOnInteract, pages])
  return (
    <nav aria-label="Main navigation" data-tour="sidebar-nav" className="flex-1 overflow-y-auto overflow-x-hidden px-2 py-3 [scrollbar-width:thin]">
      {sections.map(section => {
        const links = pages.filter(page => page.group === section.label)
        if (!links.length) return null
        const grouped = links.length > 1
        const { Icon, label } = grouped ? section : links[0]
        const selected = activeGroup === section.label
        const open = expanded === section.label
        const style = cn(
          'group relative my-0.5 flex min-h-11 w-full items-center gap-3 overflow-hidden rounded-xl px-[14px] text-sm transition-colors duration-150 ease-out motion-reduce:transition-none motion-reduce:duration-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-zinc-700',
          selected
            ? 'font-semibold text-[#966100]'
            : 'font-normal text-[#52525b] hover:font-medium hover:text-[#27272a]'
        )
        const content = (
          <>
            <Icon
              size={20}
              strokeWidth={selected ? 2.2 : 1.6}
              className={cn(
                'shrink-0 transition-[color,stroke-width] duration-150 ease-out motion-reduce:transition-none motion-reduce:duration-0',
                selected
                  ? 'text-[#b77900] [stroke-width:2.2]'
                  : 'text-[#71717a] [stroke-width:1.6] group-hover:text-[#27272a] group-hover:[stroke-width:1.8]'
              )}
              aria-hidden="true"
            />
            <span
              className={cn(
                'flex min-w-0 flex-1 items-center gap-2 overflow-hidden transition-opacity duration-150 motion-reduce:transition-none motion-reduce:duration-0',
                compact ? 'pointer-events-none opacity-0' : 'opacity-100'
              )}
            >
              <span className="truncate whitespace-nowrap">{label}</span>
              {grouped && (
                <ChevronRight
                  size={16}
                  aria-hidden="true"
                  className={cn(
                    'ml-auto shrink-0 transition-[color,transform] duration-150 ease-out motion-reduce:transition-none motion-reduce:duration-0',
                    selected ? 'text-[#966100]' : 'text-[#71717a] group-hover:text-[#27272a]',
                    open && 'rotate-90'
                  )}
                />
              )}
            </span>
          </>
        )
        if (!grouped) return (
          <Link key={label} href={links[0].href} data-tour={tourTargetForNavLabel(label)} className={style} title={compact ? label : undefined}
            aria-current={selected ? 'page' : undefined} onClick={onNavigate}>{content}</Link>
        )
        return (
          <div key={label}>
            <button
              type="button"
              data-tour={tourTargetForNavLabel(label)}
              className={style}
              title={compact ? label : undefined}
              aria-expanded={!compact && open}
              onClick={() => {
                if (compact) {
                  expandOnInteract()
                  setExpanded(label)
                  return
                }
                setExpanded(open ? undefined : label)
              }}
            >
              {content}
            </button>
            {!compact && open && (
              <div className="space-y-0.5 py-1 pl-9">
                {links.map(page => (
                  <Link
                    key={page.href}
                    href={page.href}
                    data-tour={tourTargetForNavLabel(page.label)}
                    onClick={onNavigate}
                    aria-current={page === active ? 'page' : undefined}
                    className="flex min-h-11 items-center rounded-lg px-2.5 text-sm font-normal whitespace-nowrap text-[#52525b] transition-colors duration-150 ease-out motion-reduce:transition-none motion-reduce:duration-0 hover:font-medium hover:text-[#27272a] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-zinc-700 aria-[current=page]:font-semibold aria-[current=page]:text-[#966100] aria-[current=page]:hover:font-semibold aria-[current=page]:hover:text-[#966100]"
                  >
                    {page.label}
                  </Link>
                ))}
              </div>
            )}
          </div>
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
  const accountDisplayName = user.displayName?.trim() || user.name || 'User'
  const accountInitials =
    accountDisplayName
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => Array.from(w)[0] ?? '')
      .slice(0, 2)
      .join('')
      .toUpperCase() || 'U'
  const [mobileOpen, setMobileOpen] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement | null>(null)
  const drawerRef = useRef<HTMLElement | null>(null)
  const lastTriggerRef = useRef<HTMLElement | null>(null)

  // Close the mobile drawer on Escape and return focus to the menu trigger.
  useEffect(() => {
    if (!mobileOpen) return
    drawerRef.current?.querySelector('button')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        const controls = Array.from(drawerRef.current?.querySelectorAll<HTMLElement>('button, a, summary') ?? [])
          .filter(el => el.getClientRects().length)
        const first = controls[0], last = controls[controls.length - 1]
        if (document.activeElement === (e.shiftKey ? first : last)) {
          e.preventDefault()
          ;(e.shiftKey ? last : first)?.focus()
        }
      }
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
  const visibleItems = useMemo(
    () => getVisibleNavItems(user.role, enabledModules),
    [user.role, enabledModules]
  )
  const navPages = useMemo(
    () => visiblePages(user.role, enabledModules),
    [user.role, enabledModules]
  )
  const breadcrumbs = useMemo(
    () => buildBreadcrumbs(pathname, visibleItems),
    [pathname, visibleItems]
  )

  return (
    <SidebarProvider defaultOpen={false} style={{ "--sidebar-width-icon": "4rem", "--sidebar-width": "15.5rem" } as React.CSSProperties}>
      <Sidebar collapsible="icon">
        <aside aria-label="Sidebar navigation" className="flex flex-1 flex-col min-h-0 overflow-hidden bg-white text-zinc-900">
          <SidebarHeader className="h-16 shrink-0 flex-row items-center overflow-hidden px-4">
            <Link
              href={user.role === 'SUPER_ADMIN' ? '/companies' : '/dashboard'}
              className="flex items-center gap-2.5 font-semibold text-zinc-900 min-w-0"
            >
              <Image
                src="/icons/lean-logo.png"
                alt="LEAN"
                width={32}
                height={40}
                sizes="32px"
                loading="eager"
                className="h-10 w-8 rounded bg-white object-contain shrink-0"
              />
              <span className="text-base tracking-[0.14em] whitespace-nowrap transition-opacity duration-150 motion-reduce:transition-none motion-reduce:duration-0 group-data-[collapsible=icon]:pointer-events-none group-data-[collapsible=icon]:opacity-0">
                LEAN CUBE
              </span>
            </Link>
          </SidebarHeader>

          <SidebarContent>
            <ShellNavLinks pages={navPages} />
          </SidebarContent>

          <SidebarFooter className="p-3 empty:hidden group-data-[collapsible=icon]:hidden">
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
            className="absolute left-0 top-0 bottom-0 w-72 max-w-[90vw] bg-white text-zinc-900 flex flex-col animate-in slide-in-from-left duration-200"
          >
            <div className="flex h-16 items-center justify-between px-4">
              <span className="flex items-center gap-2.5 font-semibold text-zinc-900">
                <Image
                  src="/icons/lean-logo.png"
                  alt="LEAN"
                  width={32}
                  height={40}
                  sizes="32px"
                  className="h-10 w-8 rounded bg-white object-contain shrink-0"
                />
                <span className="text-sm tracking-widest whitespace-nowrap">LEAN CUBE</span>
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="min-h-11 min-w-11 text-zinc-900 hover:bg-zinc-100"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation menu"
              >
                <X className="h-5 w-5" />
              </Button>
            </div>
            <ShellNavLinks
              forceExpanded
              pages={navPages}
              onNavigate={() => setMobileOpen(false)}
            />
            <div className="px-2 pb-2 mt-auto pt-2 empty:hidden">
              <PwaRegister />
            </div>
          </aside>
        </div>
      )}

      <SidebarInset className="min-w-0 bg-background">
        <header className="sticky top-0 z-40 flex h-16 shrink-0 items-center gap-0 md:gap-2 border-b border-border bg-card px-3 sm:px-4">
          <Button
            ref={menuButtonRef}
            variant="ghost"
            size="icon"
            data-tour="mobile-menu"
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
            className="flex md:hidden min-h-11 min-w-11 mr-auto items-center gap-1 font-bold text-foreground [&>span]:truncate"
          >
            <Image
              src="/icons/lean-logo.png"
              alt="LEAN"
              width={32}
              height={40}
              sizes="32px"
              className="h-10 w-8 rounded bg-white object-contain shrink-0"
            />
            <span className="text-sm tracking-widest whitespace-nowrap">LEAN CUBE</span>
          </Link>

          <PageSearch pages={navPages} />
          {breadcrumbs.length > 0 && (
            <nav
              aria-label="Breadcrumb"
              className="hidden lg:flex items-center gap-1.5 border-l border-border pl-3 text-xs text-muted-foreground min-w-0"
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

          <div className="md:ml-auto flex shrink-0 items-center gap-0 sm:gap-1">
            <div aria-label="Accessible companies" title={companies.map(c => c.code + ' / ' + c.name).join(', ')}
              className="mr-3 hidden max-w-52 truncate text-xs text-muted-foreground xl:block">
              Companies: {companies.map(c => c.code).join(' / ') || ledgerSummary}
            </div>

            <LearningHubButton />

            <Button
              asChild
              variant="ghost"
              size="icon"
              className="relative min-h-11 min-w-11"
            >
              <Link
                href="/dashboard#notifications"
                data-tour="notifications-bell"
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
              </Link>
            </Button>

            <div className="sm:pl-2 border-l border-zinc-200 dark:border-zinc-800">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="gap-2 px-2 min-h-11">
                    {/* Preserved bg-teal-100 selector for phase1-ledger-shell.spec.ts */}
                    <span className="w-7 h-7 rounded-full bg-teal-100 text-primary text-xs font-bold flex items-center justify-center">
                      {accountInitials}
                    </span>
                    <span className="hidden md:block text-right text-sm leading-tight"><span className="block max-w-[112px] truncate" title={accountDisplayName}>{accountDisplayName}</span><span className="block text-xs font-normal text-muted-foreground">{ROLE_LABELS[user.role]}</span></span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel>
                    <div className="text-sm font-semibold">{accountDisplayName}</div>
                    <div className="text-xs text-muted-foreground">{user.email}</div>
                    <div className="mt-1 flex gap-1.5">
                      <Badge className="text-[10px]">{ROLE_LABELS[user.role]}</Badge>
                      {user.employeeCode && <Badge variant="outline" className="text-[10px]">{user.employeeCode}</Badge>}
                    </div>
                  </DropdownMenuLabel>
                  <div className="px-2 pb-2 text-xs text-muted-foreground">Companies: {companies.map(c => c.code).join(' / ') || ledgerSummary}</div>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => router.push('/profile')}>My Profile</DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      clearOnboardingSnoozeKeys(typeof window !== 'undefined' ? window.sessionStorage : null)
                      signOut({ callbackUrl: '/login' })
                    }}
                    className="text-destructive"
                  >
                    <LogOut className="h-4 w-4 mr-2" /> Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </header>

        <div data-tour="main-content" className="cube-canvas flex-1 min-w-0 p-4 sm:p-6">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  )
}
