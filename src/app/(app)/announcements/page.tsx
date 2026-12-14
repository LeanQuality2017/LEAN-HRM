import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { db } from '@/lib/db'
import { Card, CardContent } from '@/components/ui/card'
import { NewAnnouncementButton } from './new-button'
import { AnnouncementRowActions } from './row-actions'
import { fmtDate } from '@/lib/constants'
import { Megaphone } from 'lucide-react'

export default async function AnnouncementsPage() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect('/login')
  const role = session.user.role
  const employeeId = session.user.employeeId
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const canPost = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'MANAGER'].includes(role)

  const companyScope = isSuperAdmin
    ? null
    : employeeId
      ? (await db.employeeCompanyAssignment.findMany({ where: { employeeId }, select: { companyId: true } })).map((a) => a.companyId)
      : []

  const scopeWhere = isSuperAdmin
    ? {}
    : companyScope
      ? { OR: [{ companyId: null }, { companyId: { in: companyScope } }] }
      : {}

  const announcements = await db.announcement.findMany({
    where: { ...scopeWhere, archivedAt: null },
    orderBy: { createdAt: 'desc' }, take: 50,
    include: { company: { select: { code: true } }, createdBy: { select: { name: true } } },
  })

  const companies = canPost
    ? role === 'SUPER_ADMIN'
      ? await db.company.findMany({ select: { id: true, name: true }, orderBy: { createdAt: 'asc' } })
      : await db.company.findMany({ where: { id: { in: companyScope?.length ? companyScope : [''] } }, select: { id: true, name: true } })
    : []

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Announcements</h1>
          <p className="text-sm text-muted-foreground">Company-wide and group-wide updates</p>
        </div>
        {canPost && companies.length > 0 && <NewAnnouncementButton companies={companies} />}
      </div>

      <Card className="max-w-3xl">
        <CardContent className="p-0">
          <div className="divide-y divide-border">
            {announcements.map((a) => (
              <div key={a.id} className="p-4 hover:bg-muted/30">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-sm">{a.title}</span>
                  {a.company ? (
                    <span className="font-mono text-xs text-muted-foreground">{a.company.code}</span>
                  ) : (
                    <span className="text-xs font-medium text-foreground">All Companies</span>
                  )}
                  <span className="text-xs text-muted-foreground tabular-nums sm:ml-auto">{a.createdBy.name} · {fmtDate(a.createdAt)}</span>
                </div>
                <p className="text-sm mt-2 whitespace-pre-line text-foreground/90">{a.content}</p>
                {isSuperAdmin && (
                  <AnnouncementRowActions
                    announcement={{
                      id: a.id,
                      title: a.title,
                      content: a.content,
                      companyId: a.companyId,
                    }}
                    companies={companies}
                  />
                )}
              </div>
            ))}
            {!announcements.length && (
              <div className="p-10 text-center text-muted-foreground space-y-2">
                <Megaphone className="h-8 w-8 mx-auto opacity-40" />
                <p className="text-sm font-medium text-foreground">No announcements yet</p>
                <p className="text-xs">Company-wide and group-wide updates will appear here.</p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
