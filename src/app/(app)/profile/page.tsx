import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { db } from '@/lib/db'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ProfileForms } from './profile-forms'
import { EmployeeDocumentsPanel } from '@/components/employee-documents'
import { ROLE_LABELS, fmtDate } from '@/lib/constants'

export default async function ProfilePage() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect('/login')

  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      createdAt: true,
      employee: {
        select: {
          id: true,
          employeeCode: true,
          designation: true,
          joinedAt: true,
          assignments: { select: { id: true, isPrimary: true, company: { select: { name: true, code: true } } }, orderBy: { isPrimary: 'desc' } },
          manager: { select: { user: { select: { name: true } } } },
        },
      },
      student: { select: { code: true, status: true, enrollments: { select: { id: true, status: true, batch: { select: { name: true, course: { select: { name: true } } } } } } } },
    },
  })

  if (!user) redirect('/login')

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">My Profile</h1>
        <p className="text-sm text-muted-foreground">Self-service portal: keep your details up to date</p>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Account</CardTitle></CardHeader>
        <CardContent className="p-0">
          <div className="divide-y divide-border text-sm">
            <div className="px-4 py-2.5 flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs text-muted-foreground">Role</span>
              <span className="font-medium text-foreground">{ROLE_LABELS[user.role]}</span>
            </div>
            {user.employee && (
              <div className="px-4 py-2.5 flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs text-muted-foreground">Employee Code</span>
                <span className="font-mono text-xs font-medium">{user.employee.employeeCode}</span>
              </div>
            )}
            {user.employee && user.employee.assignments.length > 0 && (
              <div className="px-4 py-2.5 flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs text-muted-foreground">Companies</span>
                <span className="text-xs space-x-2">
                  {user.employee.assignments.map((a) => (
                    <span key={a.id} className={a.isPrimary ? 'font-mono font-medium text-foreground' : 'font-mono text-muted-foreground'}>
                      {a.company.code}{a.isPrimary ? ' (primary)' : ''}
                    </span>
                  ))}
                </span>
              </div>
            )}
            {user.student && (
              <div className="px-4 py-2.5 flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs text-muted-foreground">Student Code</span>
                <span className="font-mono text-xs font-medium">{user.student.code}</span>
              </div>
            )}
            <div className="px-4 py-2.5 flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs text-muted-foreground">Member Since</span>
              <span className="text-xs text-muted-foreground tabular-nums">{fmtDate(user.createdAt)}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {user.employee && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Employment Details</CardTitle></CardHeader>
          <CardContent className="grid gap-3 text-sm sm:grid-cols-3">
            <div><span className="text-muted-foreground text-xs block">Designation</span>{user.employee.designation}</div>
            <div><span className="text-muted-foreground text-xs block">Joined</span><span className="tabular-nums">{fmtDate(user.employee.joinedAt)}</span></div>
            <div><span className="text-muted-foreground text-xs block">Reporting Manager</span>{user.employee.manager?.user.name ?? '-'}</div>
          </CardContent>
        </Card>
      )}

      {user.student && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Training Details</CardTitle></CardHeader>
          <CardContent className="text-sm space-y-1.5">
            <div><span className="text-muted-foreground text-xs mr-2">Status</span><span className="font-medium">{user.student.status}</span></div>
            {user.student.enrollments.map((en) => (
              <div key={en.id}><span className="text-muted-foreground text-xs mr-2">Batch</span>{en.batch.name} ({en.batch.course.name}) · {en.status}</div>
            ))}
          </CardContent>
        </Card>
      )}

      <ProfileForms name={user.name} phone={user.phone ?? ''} email={user.email} />

      {user.employee && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">My Documents</CardTitle></CardHeader>
          <CardContent>
            <EmployeeDocumentsPanel
              employeeId={user.employee.id}
              employeeName={user.name}
              employeeCode={user.employee.employeeCode}
            />
          </CardContent>
        </Card>
      )}
    </div>
  )
}
