export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { notFound } from 'next/navigation'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { fmtDate } from '@/lib/constants'
import { startOfZonedDay } from '@/lib/attendance'
import { formatWeeklyOffDays } from '@/lib/calendar/week-off'
import { CompanyActionButtons, AssignmentRowActions } from './drilldown-client'
import { CalendarOverridesSection } from './calendar-overrides-section'
import {
  Building2,
  Users,
  CheckCircle2,
  Clock,
  XCircle,
  CalendarOff,
  ArrowLeft,
  Mail,
  Phone,
  MapPin,
  GraduationCap,
} from 'lucide-react'

export default async function CompanyDrillDownPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'])
  const { role, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const isCompanyAdmin = role === 'COMPANY_ADMIN'
  const isHr = role === 'HR'
  const isAdmin = isSuperAdmin || isCompanyAdmin

  const { id } = await params

  // Access control: SUPER_ADMIN any; COMPANY_ADMIN/HR only scoped; others 404
  if (!isSuperAdmin) {
    if (!administeredCompanyIds || !administeredCompanyIds.includes(id)) {
      notFound()
    }
  }

  const loadCandidateEmployees = (): Promise<{ id: string; employeeCode: string; designation: string; user: { name: string } }[]> => {
    if (isSuperAdmin) {
      return db.employee.findMany({
        where: { status: 'ACTIVE' },
        select: {
          id: true,
          employeeCode: true,
          designation: true,
          user: { select: { name: true } },
        },
        orderBy: { employeeCode: 'asc' },
      })
    }
    if (isAdmin && administeredCompanyIds && administeredCompanyIds.length > 0) {
      return db.employee.findMany({
        where: {
          status: 'ACTIVE',
          assignments: {
            some: {
              companyId: { in: administeredCompanyIds },
            },
          },
        },
        select: {
          id: true,
          employeeCode: true,
          designation: true,
          user: { select: { name: true } },
        },
        orderBy: { employeeCode: 'asc' },
      })
    }
    return Promise.resolve([])
  }

  const now = new Date()
  const [company, pendingLeaves, calendarOverrides, candidateEmployees] = await Promise.all([
    db.company.findUnique({
      where: { id },
      include: {
        assignments: {
          include: {
            employee: {
              select: {
                id: true,
                employeeCode: true,
                designation: true,
                status: true,
                user: {
                  select: {
                    id: true,
                    name: true,
                    email: true,
                    role: true,
                    isActive: true,
                  },
                },
              },
            },
          },
          orderBy: [{ isPrimary: 'desc' }, { employee: { employeeCode: 'asc' } }],
        },
      },
    }),
    db.leaveRequest.count({
      where: {
        status: 'PENDING',
        employee: {
          assignments: {
            some: { companyId: id },
          },
        },
      },
    }),
    db.calendarOverride.findMany({
      where: { companyId: id },
      orderBy: { date: 'asc' },
    }),
    loadCandidateEmployees(),
  ])

  if (!company) notFound()

  // Headcount & Attendance stats
  const headcount = company.assignments.length
  const tz = company.timezone || 'Asia/Kolkata'
  const today = startOfZonedDay(now, tz)
  const tomorrow = new Date(today.getTime() + 86400000)
  const isInstitute = company.type === 'INSTITUTE'

  const [attendanceGroups, students] = await Promise.all([
    db.attendance.groupBy({
      by: ['status'],
      where: {
        companyId: id,
        date: { gte: today, lt: tomorrow },
      },
      _count: {
        status: true,
      },
    }),
    isInstitute
      ? db.student.findMany({
          where: { companyId: id },
          orderBy: { code: 'asc' },
          select: {
            id: true,
            code: true,
            name: true,
            email: true,
            status: true,
            createdAt: true,
            enrollments: {
              take: 1,
              orderBy: { enrolledAt: 'desc' },
              select: {
                batch: {
                  select: {
                    name: true,
                    course: { select: { name: true } },
                  },
                },
              },
            },
          },
        })
      : Promise.resolve([]),
  ])

  const statusMap = Object.fromEntries(attendanceGroups.map((g) => [g.status, g._count.status]))
  const presentCount = statusMap['PRESENT'] ?? 0
  const lateCount = statusMap['LATE'] ?? 0
  const absentCount = statusMap['ABSENT'] ?? 0
  const onLeaveCount = statusMap['LEAVE'] ?? 0

  const allEmployees = candidateEmployees.map((e) => ({
    id: e.id,
    employeeCode: e.employeeCode,
    designation: e.designation,
    user: {
      name: e.user.name,
      email: '',
    },
  }))

  return (
    <div className="space-y-4">
      {/* Navigation / Header */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-3">
          <Button asChild variant="ghost" size="sm" className="min-h-11 px-2 text-muted-foreground">
            <Link href="/companies">
              <ArrowLeft className="h-4 w-4 mr-1" />
              Companies
            </Link>
          </Button>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold flex items-center gap-2">
                <Building2 className="h-5 w-5 text-foreground" />
                {company.name}
              </h1>
              <span className={`text-xs font-medium ${isInstitute ? 'text-foreground' : 'text-muted-foreground'}`}>
                {isInstitute ? 'Training & Placement' : 'Company'}
              </span>
              {!company.isActive && (
                <span className="text-xs font-medium text-destructive">DISABLED</span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
              Code: <span className="font-mono">{company.code}</span> · Joined {fmtDate(company.createdAt)} · Weekly off: {formatWeeklyOffDays(company.weeklyOffDays)}
            </p>
          </div>
        </div>

        {isAdmin && (
          <CompanyActionButtons
            companyId={company.id}
            companyCode={company.code}
            isSuperAdmin={isSuperAdmin}
            availableEmployees={allEmployees}
          />
        )}
      </div>

      {/* Meta details if available */}
      {(company.address || company.email || company.phone) && (
        <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground bg-muted/40 p-2.5 rounded-lg border">
          {company.address && (
            <div className="flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5" />
              {company.address}
            </div>
          )}
          {company.email && (
            <div className="flex items-center gap-1">
              <Mail className="h-3.5 w-3.5" />
              {company.email}
            </div>
          )}
          {company.phone && (
            <div className="flex items-center gap-1">
              <Phone className="h-3.5 w-3.5" />
              {company.phone}
            </div>
          )}
        </div>
      )}

      {/* Stat Row */}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
        <Card className="p-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-foreground" />
            <div className="text-xs text-muted-foreground">Headcount</div>
          </div>
          <div className="text-xl font-bold mt-1 tabular-nums">{headcount}</div>
        </Card>

        <Card className="p-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-foreground" />
            <div className="text-xs text-muted-foreground">Present</div>
          </div>
          <div className="text-xl font-bold mt-1 text-foreground tabular-nums">{presentCount}</div>
        </Card>

        <Card className="p-3">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-amber-600" />
            <div className="text-xs text-muted-foreground">Late</div>
          </div>
          <div className="text-xl font-bold mt-1 text-amber-700 tabular-nums">{lateCount}</div>
        </Card>

        <Card className="p-3">
          <div className="flex items-center gap-2">
            <XCircle className="h-4 w-4 text-destructive" />
            <div className="text-xs text-muted-foreground">Absent</div>
          </div>
          <div className="text-xl font-bold mt-1 text-destructive tabular-nums">{absentCount}</div>
        </Card>

        <Card className="p-3">
          <div className="flex items-center gap-2">
            <CalendarOff className="h-4 w-4 text-muted-foreground" />
            <div className="text-xs text-muted-foreground">On Leave</div>
          </div>
          <div className="text-xl font-bold mt-1 text-foreground tabular-nums">{onLeaveCount}</div>
        </Card>

        <Card className="p-3">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-amber-600" />
            <div className="text-xs text-muted-foreground">Pending Leaves</div>
          </div>
          <div className="text-xl font-bold mt-1 text-amber-700 tabular-nums">{pendingLeaves}</div>
        </Card>
      </div>

      {/* Main Content Tabs (Employees + conditional Students) */}
      <Tabs defaultValue="employees" className="w-full">
        <TabsList>
          <TabsTrigger value="employees" className="text-xs">
            Assigned Employees ({company.assignments.length})
          </TabsTrigger>
          {isInstitute && (
            <TabsTrigger value="students" className="text-xs">
              Students ({students.length})
            </TabsTrigger>
          )}
          <TabsTrigger value="calendar-overrides" className="text-xs">
            Calendar Overrides ({calendarOverrides.length})
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Employees Table */}
        <TabsContent value="employees" className="mt-3">
          <Card>
            <CardHeader className="py-3 px-4 border-b">
              <CardTitle className="text-sm font-semibold flex items-center justify-between">
                <span>Assigned Staff</span>
                <span className="text-xs font-normal text-muted-foreground">
                  {company.assignments.length} total assignments
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                    <tr className="border-b border-border text-muted-foreground">
                      <th scope="col" className="py-2.5 px-3 font-medium">Code</th>
                      <th scope="col" className="py-2.5 px-3 font-medium">Name</th>
                      <th scope="col" className="py-2.5 px-3 font-medium">Designation</th>
                      <th scope="col" className="py-2.5 px-3 font-medium">Type</th>
                      <th scope="col" className="py-2.5 px-3 font-medium">Status</th>
                      {isAdmin && <th scope="col" className="py-2.5 px-3 font-medium text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {company.assignments.length === 0 ? (
                      <tr>
                        <td
                          colSpan={isAdmin ? 6 : 5}
                          className="py-8 text-center text-muted-foreground"
                        >
                          No employees assigned to this company.
                        </td>
                      </tr>
                    ) : (
                      company.assignments.map((a) => (
                        <tr key={a.id} className="border-t border-border hover:bg-muted/20">
                          <td className="py-2 px-3 font-mono text-[11px] font-semibold text-foreground">
                            {a.employee.employeeCode}
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-medium text-foreground">
                              {a.employee.user.name}
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              {a.employee.user.email}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-muted-foreground">
                            {a.designation}
                          </td>
                          <td className="py-2 px-3">
                            <span className={a.isPrimary ? 'text-foreground font-medium' : 'text-muted-foreground'}>
                              {a.isPrimary ? 'Primary' : 'Secondary'}
                            </span>
                          </td>
                          <td className="py-2 px-3">
                            <span className={a.employee.status === 'ACTIVE' ? 'text-success font-medium' : 'text-muted-foreground'}>
                              {a.employee.status}
                            </span>
                          </td>
                          {isAdmin && (
                            <td className="py-2 px-3 text-right">
                              <AssignmentRowActions
                                companyId={company.id}
                                assignment={{
                                  assignmentId: a.id,
                                  employeeId: a.employee.id,
                                  employeeCode: a.employee.employeeCode,
                                  name: a.employee.user.name,
                                  email: a.employee.user.email,
                                  designation: a.designation || a.employee.designation,
                                  isPrimary: a.isPrimary,
                                  status: a.employee.status,
                                }}
                              />
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 2: Students Table (Institute only) */}
        {isInstitute && (
          <TabsContent value="students" className="mt-3">
            <Card>
              <CardHeader className="py-3 px-4 border-b">
                <CardTitle className="text-sm font-semibold flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <GraduationCap className="h-4 w-4 text-violet-700" />
                    Institute Students
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {students.length} total students
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                      <tr className="border-b border-border text-muted-foreground">
                        <th scope="col" className="py-2.5 px-3 font-medium">Student Code</th>
                        <th scope="col" className="py-2.5 px-3 font-medium">Name</th>
                        <th scope="col" className="py-2.5 px-3 font-medium">Course / Batch</th>
                        <th scope="col" className="py-2.5 px-3 font-medium">Status</th>
                        <th scope="col" className="py-2.5 px-3 font-medium">Joined</th>
                      </tr>
                    </thead>
                    <tbody>
                      {students.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-muted-foreground">
                            No students registered.
                          </td>
                        </tr>
                      ) : (
                        students.map((stu) => {
                          const primaryEnroll = stu.enrollments[0]
                          const courseBatch = primaryEnroll
                            ? `${primaryEnroll.batch.course.name} (${primaryEnroll.batch.name})`
                            : 'Not enrolled'
                          return (
                            <tr
                              key={stu.id}
                              className="border-t border-border hover:bg-muted/20"
                            >
                              <td className="py-2 px-3 font-mono text-[11px] font-semibold text-foreground">
                                {stu.code}
                              </td>
                              <td className="py-2 px-3">
                                <div className="font-medium text-foreground">{stu.name}</div>
                                {stu.email && (
                                  <div className="text-[10px] text-muted-foreground">
                                    {stu.email}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-3 text-muted-foreground">
                                {courseBatch}
                              </td>
                              <td className="py-2 px-3">
                                <span
                                  className={
                                    stu.status === 'PLACED'
                                      ? 'text-success font-medium'
                                      : stu.status === 'ENROLLED'
                                        ? 'text-foreground font-medium'
                                        : 'text-muted-foreground'
                                  }
                                >
                                  {stu.status}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-muted-foreground tabular-nums">
                                {fmtDate(stu.createdAt)}
                              </td>
                            </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        )}

        <TabsContent value="calendar-overrides" className="mt-3">
          <CalendarOverridesSection
            companyId={company.id}
            initialOverrides={calendarOverrides.map((o) => ({
              id: o.id,
              companyId: o.companyId,
              date: o.date.toISOString(),
              type: o.type,
              description: o.description,
              createdAt: o.createdAt.toISOString(),
            }))}
            isSuperAdmin={isSuperAdmin}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
