export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { db } from '@/lib/db'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PageHeader } from '@/components/page-header'
import { EmployeeProfileWorkspace } from '@/components/employees/profile/employee-profile-workspace'
import { ProfileForms, ChangePasswordForm } from './profile-forms'
import { MfaSettingsCard } from '@/components/security/mfa-settings-card'
import { ActiveDevicesCard } from '@/components/security/active-devices-card'
import {
  EMPLOYEE_PROFILE_SELECT,
  serializeEmployeeProfile,
} from '@/lib/employees/profile-policy'
import { calculateEmployeeProfileCompletion } from '@/lib/employees/profile-completion'
import { isOwnerRole } from '@/lib/employees/owner-eligibility'
import { PROFILE_CHANGE_REQUEST_STATUS, ROLE_LABELS, ROLES, fmtDate } from '@/lib/constants'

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
        select: EMPLOYEE_PROFILE_SELECT,
      },
    },
  })

  if (!user) redirect('/login')

  // Employee self-service profile experience (E02D shared workspace) — never for SUPER_ADMIN owners
  if (user.employee && !isOwnerRole(user.role)) {
    const profile = serializeEmployeeProfile(user.employee, null, { isSelf: true })
    if (profile) {
      const completion = calculateEmployeeProfileCompletion({
        employeeCode: profile.employeeCode,
        firstName: profile.firstName,
        lastName: profile.lastName,
        dateOfBirth: profile.dateOfBirth,
        gender: profile.gender,
        officialEmail: profile.officialEmail,
        primaryMobile: profile.primaryMobile,
        permanentAddress: profile.permanentAddress,
        currentAddress: profile.currentAddress,
        sameAsPermanent: profile.sameAsPermanent,
        emergencyContacts: profile.emergencyContacts,
      })

      const pendingCount = await db.employeeProfileChangeRequest.count({
        where: {
          employeeId: profile.id,
          status: PROFILE_CHANGE_REQUEST_STATUS.PENDING,
        },
      })

      return (
        <div className="space-y-6">
          <PageHeader
            title="My Profile"
            description="Self-service portal: manage contact details and request profile updates."
          />

          <EmployeeProfileWorkspace
            initialProfile={profile}
            initialCompletion={completion}
            initialPendingCount={pendingCount}
            currentUserId={user.id}
            isSelf={true}
            canViewHistory={false}
            canEditSelfFields={true}
            canRequestChanges={true}
            canReviewRequests={false}
            canDirectCorrect={false}
            documentsReadOnly={false}
            passwordSlot={
              <div className="space-y-6">
                <div className="max-w-md space-y-3">
                  <h3 className="text-sm font-semibold text-foreground">Password</h3>
                  <ChangePasswordForm isSuperAdmin={user.role === ROLES.SUPER_ADMIN} />
                </div>
                <ActiveDevicesCard />
              </div>
            }
          />
        </div>
      )
    }
  }

  // Non-employee staff profile preserved intact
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
            <div className="px-4 py-2.5 flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs text-muted-foreground">Member Since</span>
              <span className="text-xs text-muted-foreground tabular-nums">{fmtDate(user.createdAt)}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      <ProfileForms name={user.name} phone={user.phone ?? ''} email={user.email} isSuperAdmin={user.role === ROLES.SUPER_ADMIN} />
      <ActiveDevicesCard />
      {user.role === ROLES.SUPER_ADMIN && <MfaSettingsCard />}
    </div>
  )
}
