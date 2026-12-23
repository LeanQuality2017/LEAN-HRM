# SA-01 · Super Admin Owner Role Audit & Gap Analysis

**Type:** Read-only audit. No application code, schema, migration, permission, demo account or business rule was changed.
**Baseline:** working tree `<REPO_ROOT>` at `f9673d5` (with the pre-existing uncommitted Phase 09D working-tree changes listed in `git status`; none of them were made or reverted by this audit).
**Date:** 2026-12-23
**Owner requirement under review (verbatim):** *SUPER_ADMIN represents the business owner across all companies. The owner is not an employee and should have complete authorized management capabilities without personal employee obligations.*

**Legend**
- `VERIFIED` — the cited file/line was read during this audit and contains the stated code. All findings are **source-level**; no route was executed and no database row was queried.
- `ASSUMPTION` — an inference that depends on runtime/data state not inspected here (e.g. whether a live owner account currently owns an `Employee` row).
- `OWNER DECISION` — a business question this audit deliberately does **not** answer.

---

## 1. Executive summary

The codebase already contains **most of the owner's target state**, but only *accidentally* and *inconsistently*.

1. **The owner is modelled by role, not by business classification.** Every "is this person an employee?" decision in the system is made ad-hoc from `auth.employeeId` (`src/lib/api-auth.ts:60`) or from hardcoded role arrays. There is **no `isEmployee` / `isOwner` predicate anywhere** — verified by exhaustive read of `src/lib/api-auth.ts`, `src/lib/page-auth.ts`, `src/lib/page-guard.ts`, `src/lib/nav.ts`, `src/lib/constants.ts` and every attendance/leave/payroll route. This is the root cause of every gap in this report.
2. **The intended production owner has no `Employee` row.** `src/lib/bootstrap-superadmin.ts:74-84` creates a `User` only. `prisma/seed.ts:77` creates a `User` only. In that state the owner is correctly an administrator and holds **no** personal attendance, leave, payroll or performance obligation.
3. **Three demo/dev seed paths do create an employee-linked owner** — `scripts/seed-role-accounts.ts:167`, `scripts/seed-minimal-dev.ts:78-86`, `scripts/seed-demo.ts:351-367` — with `Employee` row, `EmployeeCompanyAssignment`, `baseSalary 250000`, `StatutoryProfile`, `SalaryStructure`, leave balances and payroll lines. In those environments the owner **is** an employee and silently receives payroll, leave accrual, headcount and notification treatment as one. This is the single largest inconsistency in the system.
4. **Even in the "clean" owner state, one HIGH-severity backend defect remains:** `POST /api/leaves` (`src/app/api/leaves/route.ts:28-42`) files a leave application **in the name of an arbitrary employee** when called by a `SUPER_ADMIN` with `employeeId = null` and no `body.employeeId`. The owner has no personal leave rights yet the API books a stranger's leave.
5. **All owner administrative capability is intact.** Global company scope, approvals, payroll ownership, settlement step-up, audit, account provisioning, institute, finance, reports and the admin dashboard branch are all role-driven and unaffected by the owner's employee status. Every self-approval control that matters is written with a `userId` clause and therefore survives whether or not the owner has an `Employee` row.
6. **The owner-facing onboarding/tutorial layer still sells the owner a personal employee job** (attendance punch mission, "Apply Leave" mission, "submit your daily EOD report" mission, personal SalaryZone mission, profile/documents mission — `src/lib/tutorial/missions/role-missions.ts:13,50,98,144,169`), and five module tours auto-suggest personal duties to the owner (`src/lib/tutorial/definitions/module-tours.ts:119,135,201,416,599`). Several of those steps target controls the owner does not have, so they are unsatisfiable dead ends.
7. **Recommendation (see §6):** adopt **Option C (separate business-owner classification) implemented on top of Option B (retain the technical `Employee` linkage)**. Keep the link so no historical payroll/attendance/leave/audit row is destroyed, add one explicit, additive owner classification as the single exclusion predicate, and enforce it **server-side first**. Do **not** adopt Option A (delete the `Employee` row) — the schema makes it destructive and partially impossible (§5.3).

---

## 2. Current behaviour (verified)

### 2.1 How the owner exists today

| Concern | Evidence | Verdict |
|---|---|---|
| Authorization role | `src/lib/constants.ts:4-9` — `ROLES.SUPER_ADMIN`; role arrays at `:928-932` (`ADMIN_ROLES`, `HR_ROLES`, `MANAGEMENT_ROLES`, `STAFF_ROLES`, `INSTITUTE_ROLES`) | 4 staff roles only; owner is a *role*, not a *person type* |
| Administrative scope | `src/lib/api-auth.ts:144-157` (`getAdministeredCompanyIds` → `null` for SUPER_ADMIN), `:183-199` (`getScopedCompanyIds` → `null`), `:202-207` (`assertCompanyInScope` no-op) | Global, unrestricted — **KEEP** |
| Employment scope | `src/lib/api-auth.ts:169-177` (`getEmployedCompanyIds` → `[]` when `auth.employeeId` is null) | Clean separation preserved |
| "Am I an employee?" | `src/lib/api-auth.ts:57-63` — `employeeId: liveUser.employee?.id ?? null`; server component twin at `src/lib/page-auth.ts:32-37` | Presence of an `Employee` row is the only signal |
| Session/JWT | `src/lib/auth.ts:80,92,105,126` — `employeeId` is copied into the token at sign-in and refreshed on `trigger === 'update'` | Token `employeeId` can go stale vs. the DB. Only consumer today: `src/app/(app)/announcements/page.tsx:18`. Any future employee-personal code must read `auth.employeeId` (live), never `session.user.employeeId` |
| Page/route guards | `src/lib/page-guard.ts:5-150`; `src/proxy.ts:23-59` (SUPER_ADMIN lands on `/companies`, `:29-31`, `:38-40`) | Role-only; no employee-status concept |
| Login | `src/lib/auth.ts:40-86` — credentials provider, `STAFF_ROLES` allow-list at `:68`, JWT strategy, `tokenVersion` revocation | Intact |
| Password/security | `src/app/api/auth/change-password/route.ts` (`tokenVersion` increment), `src/app/api/users/reset-password/route.ts:9` (SUPER_ADMIN only), `src/lib/api-auth.ts:230-297` (`verifySuperadminStepUp`, rate-limited, audited) | Intact — **KEEP** |

### 2.2 Owner link state per environment (VERIFIED)

| Environment / path | Owner `Employee` row? | Evidence |
|---|---|---|
| Production bootstrap | **No** | `src/lib/bootstrap-superadmin.ts:74-84` — `tx.user.create({ role: ROLES.SUPER_ADMIN, mustChangePassword: true })` only |
| `prisma/seed.ts` | **No** | `:77` `mkUser('superadmin1@unihr.com', …, 'SUPER_ADMIN', …)`; `mkEmp` is invoked only for `mgrA/empA1/empA2/mgrB/empB1/sharedU` (`:104-109`); the `staff` array used for attendance/payroll (`:137`) excludes the owner |
| `scripts/seed-role-accounts.ts` | **Yes** | `:167` `{ role:'SUPER_ADMIN', …, baseSalary:250000, isEmployee:true, payslip:true }`; `Employee` `:493-514`, `EmployeeCompanyAssignment` `:517-521`, `StatutoryProfile` `:533-544`, `SalaryStructure` `:546-566`, leave balances `:584-592` |
| `scripts/seed-minimal-dev.ts` | **Yes** | `:78-86` `employeeCode 'EMP-SA-001'`, `baseSalary '250000.00'`; `Employee` `:440-459`, assignment `:462-477`, leave balances `:485-508` |
| `scripts/seed-demo.ts` | **Yes** | `:351-367` `employeeCode 'DEMO-GRP-001'`, `baseSalary '250000.00'`, `joinedYearsAgo: 9`; `Employee` `:989-1048` (statutory profile `:1038-1046`), assignment `:1073-1089`, payroll lines `:1980-2094` |
| Runtime creation path | **Permitted** | `src/app/api/employees/route.ts:228-247` lets a `SUPER_ADMIN` create/register an employee; `src/app/api/users/route.ts:9-80` provisions a login for an existing `Employee` and can set `role` (`:27-28`). Nothing prevents an employee record being linked to a `SUPER_ADMIN` account |

**Consequence:** the same product behaves differently depending on how the owner account was created. There is no invariant, no check, no constraint.

### 2.3 Where SUPER_ADMIN is correctly treated as an administrator — KEEP inventory

All verified; **none of these may regress**.

| Capability | Evidence |
|---|---|
| Global company scope, all modules | `src/lib/api-auth.ts:147-149,186-188`; `src/lib/page-guard.ts:19-150` |
| Company management / configuration | `/companies` (`page-guard.ts:26-32`), leave types SA-only (`:126-130`), payroll settings SA/CA (`:132-136`), other settings (`:138-142`), shifts/holidays/week-off/calendar (`nav.ts:21-25`), Saturday + mixed-policy SA-only (`src/app/api/calendar/saturdays/route.ts:84`, `mixed-policy/route.ts:10`, `overrides/route.ts:51,130`) |
| Employee / HR / Company Admin account management | `/accounts` SA-only (`page-guard.ts:19-24`), `/employees/register` SA-only (`:66-72`), `src/app/api/users/route.ts:9`, `src/app/api/users/reset-password/route.ts:9`, `src/app/api/activation-requests/**`, `src/lib/employees/activation.ts:235-254` (`notifySuperAdmins`) |
| Administrative attendance | `src/app/api/attendance/route.ts:173` (GET, admin branch `:185-192`), `:251` (manual correction), `src/app/api/attendance/late-punches/**` (`:8`, `:24`), `regularisation/[id]/route.ts:67` (approve) |
| Administrative leave + approvals | `src/app/api/leaves/[id]/route.ts:33` (ADMIN_ROLES), `/leaves/approvals` (`page-guard.ts:58-64`), `src/app/api/leave/accrual/route.ts:54,132`, `carry-forward/route.ts:17`, `src/app/api/leave/encashment/[id]/route.ts:31` |
| Payroll ownership | `src/app/api/payroll/route.ts:43,61,76-82` (SA admin branch), `:218-220` (generate, SA/CA), `:862-884` (finalisation guard), `src/lib/payroll/readiness.ts`, `src/app/(app)/payroll/page.tsx:27,36-37` |
| Salary structure approval | `src/app/api/salary-structures/[id]/approve/route.ts:33,57`; self-approval guard `src/lib/payroll/salary-structure-api.ts:248-280` |
| Settlement approve/pay (step-up) | `src/app/api/payroll/settlement/[id]/status/route.ts:24-119`, step-up at `:53` → `src/lib/api-auth.ts:230-297`; amounts SA-only `src/lib/settlement/view.ts:155` |
| Employee lifecycle approvals (probation, resignation, exit, login disable, rejoin, profile correction) | `src/app/api/employees/[id]/lifecycle/probation/[requestId]/route.ts:30,69-75`; `resignations/[requestId]/route.ts:124-133,199-202,299-302`; `exits/route.ts:66-68`; `exits/[exitId]/route.ts:75-77,210-212`; `disable-login/route.ts:17,33-35,41-50`; `rejoin/route.ts:25`; `profile/correct/route.ts:55,86-91` |
| Recruitment, performance, assets, training, institute, finance, reports, audit | `nav.ts:18-19,36-43,47`; `src/app/api/audit/route.ts:16,23-27`; `src/lib/assets/queries.ts:247`; `src/lib/training/queries.ts:232`; `src/lib/institute/scope.ts:21,81` |
| Owner account security | `src/app/api/auth/change-password/route.ts`; `src/app/(app)/profile/profile-forms.tsx:73-180`; `src/app/change-password/page.tsx`; `src/proxy.ts:27-31,49-52` |
| Administrative notifications | `src/lib/employees/activation.ts:242`; `src/lib/employees/lifecycle-service.ts:58-74`; `src/lib/institute/placement-service.ts:372-377`; `src/app/api/profile-change-requests/route.ts:356-397` |
| Owner dashboard branch | `src/app/(app)/dashboard/page.tsx:169,249` returns before the employee branch at `:595` — the personal widget set is unreachable for the owner |
| Owner onboarding content | `src/lib/tutorial/onboarding.ts:137-155`; `src/lib/tutorial/definitions/super-admin-dashboard.ts:9`; `missions/super-admin-fresh-start.ts:17`; `missions/register-first-employee.ts:73` — all administrative |

### 2.4 Where SUPER_ADMIN is treated as an employee — REMOVE / MODIFY inventory

Ordered by severity. "Owner state" = owner has no `Employee` row; "Owner+Emp" = owner has an `Employee` row + active assignment (the demo/minimal-dev/role-seed state).

| ID | Area | Evidence | Owner state | Owner+Emp |
|---|---|---|---|---|
| **E1** | **`POST /api/leaves` books leave for an arbitrary employee** | `src/app/api/leaves/route.ts:28-42` — `HR_ROLES` includes SUPER_ADMIN (`:29`); with no `body.employeeId` and no own `employeeId`, `db.employee.findFirst({ where: administeredIds ? {...} : {} })` (`:34-38`) picks **any** employee; `targetEmployeeId = emp.id` (`:39`) | **FIRES** | own leave |
| **E2** | Leave accrual / backfill / carry-forward auto-enrol the owner | `src/lib/leave/accrual-runner.ts:259-270` (no role filter), `:872-878`; `src/lib/leave/carry-forward-runner.ts:44-51` | n/a | **owner accrues personal leave entitlement + ledger rows** |
| **E3** | Payroll run population includes the owner | `src/app/api/payroll/route.ts:321-343` (`assignments: { some: { companyId } }`, no role filter) → `src/lib/payroll/engine.ts:201-258` computes PF/ESI/PT/TDS; legacy `Payroll` rows `:619-672` | n/a | **owner gets a payslip line and changes company totals** |
| **E4** | Salary-revision job notifies the owner personally | `src/lib/payroll/salary-zone-notifications.ts:37` — `AND u.role IN ('EMPLOYEE','HR','COMPANY_ADMIN','SUPER_ADMIN')`; title/message `:4-7`, link `/salary-zone` | n/a | **owner receives "Your revised salary structure is now effective"** |
| **E5** | Payroll PAID notifications target the owner as a payee | `src/app/api/payroll/route.ts:1494-1501` ("Payslip available"), `:1778-1785` ("Salary paid") | n/a | personal notification |
| **E6** | Personal late-mark / LOP summary served to the owner | `src/app/api/attendance/late-marks/route.ts:20-23` — `targetEmployeeId` defaults to `auth.employeeId` | zeros (fails safe) | **own summary** |
| **E7** | Owner can submit a personal attendance regularisation | `src/app/api/attendance/regularisation/route.ts:82-91` — `STAFF_ROLES` + only `!auth.employeeId` guard | 400 (fails safe) | **personal request** |
| **E8** | Owner can cancel their own leave (self-service cancellation) | `src/app/api/leaves/[id]/cancel/route.ts:46-59` — `isOwner` branch skips the role check | admin-only | **self-service cancellation** |
| **E9** | Own leave balance / encashment self-service | `src/app/api/leaves/balance/route.ts:19-30`; `src/app/api/leave/encashment/route.ts:95-101` | 400 (fails safe) | **own balance / own encashment** |
| **E10** | Personal SalaryZone fully available to an employee-linked owner | `src/lib/payroll/salary-zone.ts:171-208` resolves by `userId`; `src/app/api/salary-zone/payslips/[id]/pdf/route.ts:29`; `src/app/(app)/salary-zone/payslips/[id]/print/page.tsx:27-29` | empty state `salary-zone-client.tsx:358-378` | **own salary + payslips + PDFs** |
| **E11** | Profile page switches to the **employee workspace** for an employee-linked owner | `src/app/(app)/profile/page.tsx:40` — `if (user.employee)` → `EmployeeProfileWorkspace` `:64-92`, profile-completion `:43-55`, Employment tab + Documents tab (`src/components/employees/profile/employee-profile-workspace.tsx:386,461,490,531`) | owner account card (`:95-121`) | **owner silently becomes an employee profile** |
| **E12** | Owner can edit their own `baseSalary` | `src/app/api/employees/route.ts:333-352` — `if (isSelf && auth.role !== 'SUPER_ADMIN')` — SUPER_ADMIN is exempted from the forbidden-self-field list | n/a | **owner edits own salary via admin API** (audited `EMPLOYEE_SALARY_UPDATE`, `:796-806`) |
| **E13** | Settlement case may be created for / approved by the owner as subject | `src/app/api/payroll/settlement/route.ts:82-160` (no subject≠actor check); `src/app/api/payroll/settlement/[id]/status/route.ts:24-119` (no approver≠subject check) | n/a | **owner creates, approves and pays their own F&F** |
| **E14** | Device punch accepts the owner's employee code | `src/app/api/attendance/sync/route.ts:75-78` (lookup by `employeeCode` only, no role/status filter); `:316-319` attributes the sync audit to `findFirst({ role: 'SUPER_ADMIN' })` | n/a | **biometric punches create attendance rows for the owner** |
| **E15** | Shift assignment can target the owner | `src/app/api/shift-assignments/route.ts:57-80`; `src/app/(app)/settings/shifts/page.tsx:38-52` | n/a | owner listed + assignable → drives late/OT/LOP classification |
| **E16** | Owner appears in headcount / attendance statistics / exports | `src/app/(app)/dashboard/page.tsx:270,271,282-286,292,323-324,339-343,349`; `src/lib/employees/directory.ts:204-348,632`; `src/app/api/employees/export/route.ts:57-66`; `src/app/api/export/[type]/route.ts:64-98` (attendance CSV) | n/a | **owner counted as staff, attendance/statistics polluted** |
| **E17** | Payroll / asset / training / manager pickers list the owner | `src/app/(app)/payroll/page.tsx:122-137`; `src/lib/payroll/salary-directory.ts:420-433`; `src/lib/assets/queries.ts:301-305`; `src/lib/training/queries.ts:293-301`; `src/app/api/employees/managers/route.ts:42-46` | n/a | owner selectable as a subject |
| **E18** | Owner misses **company-scoped announcement notifications** | `src/lib/announcements/service.ts:44-52` — company-scoped fan-out requires `employee: { assignments: { some: { companyId, isActive: true } } }` | **owner gets no company announcement notification** (group-wide `:53-56` still reaches them; read access via `/announcements` is unaffected) | owner receives them |
| **E19** | Owner's own leave request would be invisible and unapprovable | `src/app/(app)/leaves/approvals/page.tsx:40,52,77,86` and `src/app/(app)/dashboard/page.tsx:316-320` filter requester roles to `EMPLOYEE/HR/COMPANY_ADMIN`; `src/app/api/leaves/[id]/route.ts:93-99` requires a *different* SUPER_ADMIN for a SUPER_ADMIN-requester's leave; `:68-70` blocks self-approval | n/a | **own leave request is orphaned** |
| **E20** | Personal onboarding missions offered to the owner | `src/lib/tutorial/missions/role-missions.ts:13` ("Daily Attendance Check"), `:50` ("Leave Balances & Applications"), `:98` ("Daily Work Reports (EOD)"), `:144` ("Explore SalaryZone"), `:169` ("Profile, Documents & Password") — all `roles: ALL_STAFF` (`:3`); surfaced by `src/lib/tutorial/missions/registry.ts:39-43` and `src/components/tutorial/learning-hub-dialog.tsx:255-325` | **owner is asked to punch in, apply for leave, submit EOD reports and open personal SalaryZone** — several steps target controls the owner does not have (dead ends) | same |
| **E21** | Personal module tours auto-suggested to the owner | `src/lib/tutorial/definitions/module-tours.ts:119` (attendance-tour: "Record daily punch-in and punch-out"), `:135` (leaves-tour: "apply for leave", "ask your Super Admin"), `:201` (salary-zone-tour: "your own salary summary"), `:416` (work-reports-tour: "Submit your first daily report"), `:599` (profile-tour: "Employment summary, Documents tabs"); auto-suggested by `src/components/tutorial/tutorial-provider.tsx:1071-1117,1233-1262` | **personal duties pushed at the owner** | same |
| **E22** | Dead personal menu entries in the owner nav | `src/lib/nav.ts:33` (`/salary-zone` — purely personal, `page-guard.ts:85-91` allows all staff), `nav.ts:30` (`/leaves` → page title "My Leaves", `src/app/(app)/leaves/page.tsx:206`), `nav.ts:48` (`/profile` — but it doubles as the owner account area) | owner lands on empty/dead-end personal screens | owner gets a *real* personal salary area |
| **E23** | Owner copy defects | `src/app/(app)/profile/profile-forms.tsx:172-174` — "Contact the Super Admin to request an administrative reset" (the owner **is** the Super Admin); `src/lib/tutorial/missions/role-missions.ts:181` and `src/lib/tutorial/definitions/module-tours.ts:605` promise a Documents/Employment tab the owner profile does not have | cosmetic but owner-visible | cosmetic |
| **E24** | No owner security / notification-preference area | `src/app/(app)/profile/page.tsx:95-121` gives only role, member-since, name/phone and change password; no session list/revocation page and no notification-preference page exist (`src/app/**/sessions/**` and any notifications-preferences route are absent) | **gap** | same |

### 2.5 Backend enforcement independent of UI — complete inventory of role-blind calculations

Every aggregate below has **no `user.role` predicate**. If the owner holds an `Employee` row with an active assignment, the owner is inside the set.

| Calculation | File:line | Owner included? |
|---|---|---|
| Payroll run population | `src/app/api/payroll/route.ts:321-343` | yes |
| Legacy payroll upsert | `src/app/api/payroll/route.ts:619-672` | yes |
| Payroll attendance-exception scan | `src/lib/payroll/exceptions.ts:58-67` | yes |
| Late-mark → LOP escalation inside payroll | `src/lib/payroll/inputs.ts:275-295` (pure, but its caller is role-blind) | yes |
| Payroll readiness aggregates | `src/lib/payroll/readiness.ts:714,752-757` | yes |
| Salary directory rows | `src/lib/payroll/salary-directory.ts:420-433` | yes |
| Salary export dataset | `src/lib/payroll/salary-export.ts:225-233,454` | yes |
| Leave accrual (monthly) | `src/lib/leave/accrual-runner.ts:259-270` | yes |
| Leave backfill balances | `src/lib/leave/accrual-runner.ts:872-878` | yes |
| Leave carry-forward | `src/lib/leave/carry-forward-runner.ts:44-51` | yes |
| Leave ledger reconciliation / opening snapshot | `src/lib/leave/accrual-runner.ts:440-609,647-838` | yes (balance rows) |
| Admin leave balance list | `src/app/api/leave/accrual/route.ts:84-111` | yes |
| Dashboard headcount (group + scoped + per company) | `src/app/(app)/dashboard/page.tsx:270,292,323,349` | yes |
| Dashboard present-today + 14-day attendance series | `src/app/(app)/dashboard/page.tsx:271,282-286,339-343` | yes |
| Employee directory + totals | `src/lib/employees/directory.ts:204-348,632` | yes |
| Employee XLSX export | `src/app/api/employees/export/route.ts:57-66` | yes |
| Attendance CSV export | `src/app/api/export/[type]/route.ts:64-98` | yes |
| Asset assignable employees | `src/lib/assets/queries.ts:301-305` | yes |
| Training assignable employees | `src/lib/training/queries.ts:293-301` | yes |
| Manager picker | `src/app/api/employees/managers/route.ts:42-46` | yes |
| Shift assignable employees | `src/app/(app)/settings/shifts/page.tsx:38-52`, `src/app/api/shift-assignments/route.ts:57-80` | yes |
| Biometric punch target resolution | `src/app/api/attendance/sync/route.ts:75-78` | yes (by employeeCode) |

**Scheduled work (VERIFIED):** the only cron-target endpoint is `src/app/api/internal/jobs/salary-effective-notifications/route.ts:8-25` (bearer secret ≥32 chars + `SALARY_NOTIFICATIONS_FROM`; fails closed at `:11-14`; external scheduler documented in `docs/salary-notifications.md:10-11`). There is **no** in-repo scheduler (`vercel.json` absent; no `cron`/`node-cron`/`setInterval` in `src/` or `scripts/`). The bulk runners above are therefore **manually triggered** by an authenticated HR/SC/SA: `POST /api/leave/accrual` (`src/app/api/leave/accrual/route.ts:132`), `POST /api/leave/carry-forward` (`:17`), `POST /api/payroll` (`:218`). Two further runners are documented as **not wired to any scheduler**: `applyDueEmploymentChanges` (`src/lib/employees/employment-service.ts:612-614`) and `applyDueExitChanges` (`src/lib/employees/lifecycle-service.ts:184`).

### 2.6 Notifications — personal vs administrative

Personal (subject-level, keyed on `employee.userId`) — 12 sites, all of which would target an employee-linked owner:
`src/app/api/leaves/[id]/route.ts:490,499` · `src/app/api/leaves/[id]/cancel/route.ts:248,300` · `src/app/api/leave/encashment/[id]/route.ts:115,221` · `src/app/api/work-reports/[id]/route.ts:35` · `src/app/api/reviews/route.ts:85,138` · `src/app/api/payroll/route.ts:1494,1778` · `src/app/api/employees/[id]/profile/correct/route.ts:231` · `src/app/api/profile-change-requests/[id]/route.ts:272,459` · `src/lib/payroll/salary-zone-notifications.ts:58`.

Administrative (owner-facing) — **all intact**, they target `User.role = SUPER_ADMIN` and therefore work with or without an employee row:
`src/lib/employees/activation.ts:235-254` · `src/app/api/activate/route.ts:335` · `src/app/api/activation-requests/route.ts:206` · `src/app/api/activation-requests/[id]/route.ts:210,272` · `src/lib/employees/lifecycle-service.ts:24-41,58-74` · `src/app/api/profile-change-requests/route.ts:356-397` · `src/lib/institute/placement-service.ts:364-400`.

Read path is strictly owner-scoped: `src/app/api/notifications/route.ts:15-16,34,37` (`where: { userId: auth.userId }`).

### 2.7 Financial approval controls and self-approval restrictions (must be preserved — all VERIFIED as working with or without an owner `Employee` row)

| Control | Evidence | Behaviour with `employeeId = null` |
|---|---|---|
| Salary proposal self-approval | `src/lib/payroll/salary-structure-api.ts:248-280` — `auth.userId === proposal.employee.userId` **or** `auth.employeeId === proposal.employeeId` | blocked via the `userId` clause ✔ |
| Salary proposal preparer/submitter | same file `:267-279` | blocked ✔ |
| Directory review eligibility | `src/lib/payroll/salary-directory.ts:620-628` | `viewer.userId !== emp.userId` ✔ |
| Payroll run finalisation ≠ own record | `src/app/api/payroll/route.ts:862-874` (with `db.employee.findUnique({ where: { userId } })` fallback `:865-871`) | enforced ✔ |
| Payroll single-record finalisation ≠ own record | `src/app/api/payroll/route.ts:1670-1682` | enforced ✔ |
| Sole-Super-Admin payroll escape hatch | `src/app/api/payroll/route.ts:876-886`, audit flag `:1528` | only when a single active SUPER_ADMIN exists ✔ **preserve** |
| Leave approval ≠ self | `src/app/api/leaves/[id]/route.ts:67-70` (by `userId`) | blocked ✔ |
| Leave encashment ≠ self | `src/app/api/leave/encashment/[id]/route.ts:51-53,95-97` | blocked ✔ |
| Probation ≠ self | `src/app/api/employees/[id]/lifecycle/probation/[requestId]/route.ts:69-75` | blocked ✔ |
| Resignation ≠ self | `src/app/api/employees/[id]/lifecycle/resignations/[requestId]/route.ts:124-133,199-202` | blocked ✔ |
| Exit ≠ self | `src/app/api/employees/[id]/lifecycle/exits/route.ts:66-68` | blocked ✔ |
| Login disable ≠ self + last-Super-Admin guard | `src/app/api/employees/[id]/lifecycle/disable-login/route.ts:33-35,41-50` | blocked ✔ |
| Profile correction ≠ self | `src/app/api/employees/[id]/profile/correct/route.ts:86-91` | blocked ✔ |
| Regularisation self-approval escalation | `src/app/api/attendance/regularisation/[id]/route.ts:111-118` | only SUPER_ADMIN may self-approve — **this is the one control that is *designed* for an employee-admin** |
| Settlement PAY step-up | `src/app/api/payroll/settlement/[id]/status/route.ts:39-60` → `src/lib/api-auth.ts:230-297` | enforced ✔ |
| Audit trail integrity | `src/lib/audit.ts:7-57` (actor attribution), `src/lib/constants.ts:648-864` (`AUDIT_ACTIONS` — nothing removed or narrowed), `src/app/api/audit/route.ts:16,23-27` | intact ✔ |

---

## 3. Recommended behaviour (target state)

**One sentence:** the owner is a `User` with the `SUPER_ADMIN` authorization role and an explicit *business-owner* classification; the classification, not the absence of a link, is what excludes the owner from employee operations.

Target rules:

1. **Owner = `SUPER_ADMIN` role + owner classification.** The owner keeps global administrative scope and every approval, configuration, finance, audit and account capability in §2.3.
2. **Owner is never a subject of employee operations.** The owner must not hold, and must never be auto-enrolled into: personal attendance rows, personal punch/shift/late-mark/regularisation, personal leave balances/accrual/carry-forward/encashment requests, personal salary structures or payroll lines, personal payslips, personal KPI/reviews, personal EOD work reports, personal asset assignments, personal training assignments, personal documents.
3. **Owner is never counted as staff.** Headcount, attendance statistics, salary totals, operational reports and exports exclude the owner — while preserving the owner's own historical rows (see §5.3).
4. **Owner keeps an account area** — identity (name, phone, email), password management, session/token security, administrative notifications, and audit visibility. This is the "owner profile" surface and it must not look like an employee profile.
5. **Owner receives only administrative notifications** — approvals pending, escalations, activation/account requests, security events, system alerts — never personal employee notifications.
6. **Existing financial approval controls, self-approval restrictions, step-up verification, rate limiting, tenant scoping and the audit trail are preserved unchanged.**
7. **Owner onboarding teaches administration only.** No mission or tour may instruct the owner to punch in, apply for leave, submit an EOD report, or open a personal salary view.
8. **The system must behave identically regardless of how the owner account was seeded or created.**

---

## 4. Module-wise KEEP / REMOVE / MODIFY / OWNER DECISION matrix

`KEEP` = unchanged. `REMOVE` = the personal surface must not exist for the owner. `MODIFY` = the surface stays but must exclude / re-scope the owner. `OWNER DECISION` = business rule required from the owner before any change.

| # | Module / surface | Current owner behaviour | Verdict | Notes / evidence |
|---|---|---|---|---|
| 1 | Global company scope & company management | Global, all companies | **KEEP** | `api-auth.ts:147-149`; `/companies` |
| 2 | Employee, HR & Company Admin account management (`/accounts`, `/employees/register`, activation, password reset) | SA-only | **KEEP** | `page-guard.ts:19-24,66-72`; `api/users/route.ts:9` |
| 3 | Administrative attendance (register, manual correction, late-punch queue, regularisation approval) | Admin, all companies | **KEEP** | `api/attendance/route.ts:173,251`; `late-punches/**`; `regularisation/[id]/route.ts:67` |
| 4 | Administrative leave (approvals, accrual config, encashment decisions, carry-forward) | Admin, all companies | **KEEP** | `api/leaves/[id]/route.ts:33`; `leave/accrual/route.ts:132`; `leave/encashment/[id]/route.ts:31` |
| 5 | Payroll run generation, lock, process, pay, exceptions, readiness, export | Admin, all companies | **KEEP** | `api/payroll/route.ts:218,862-887` |
| 6 | Salary structure proposals / templates / revisions / comparison / approval | Admin + SA-only approval | **KEEP** | `api/salary-structures/[id]/approve/route.ts:33,57`; `salary-structure-api.ts:248-280` |
| 7 | Full & Final settlement (prepare, approve, pay with step-up) | SA-only for approve/pay | **KEEP** | `api/payroll/settlement/[id]/status/route.ts:24-119` |
| 8 | Recruitment, performance administration, assets, training, institute, finance, audit, announcements, company mail | Admin | **KEEP** | `nav.ts:18-19,36-43,45-47` |
| 9 | Owner account area (name/phone, password, token security, admin notifications) | Minimal — no sessions/preferences surface | **MODIFY (add)** | `profile/page.tsx:95-121`; gap E24 |
| 10 | Owner profile must not become an employee profile | Switches to employee workspace if an `Employee` row exists | **MODIFY** (branch on owner classification, not `user.employee`) | `profile/page.tsx:40-92`; E11 |
| 11 | Personal punch-in / attendance widget | Already hidden + API 403 | **KEEP** (already correct) | `attendance/page.tsx:294`; `api/attendance/route.ts:15` |
| 12 | Personal late-mark / LOP panel & `GET /api/attendance/late-marks` default target | Owner gets own summary when linked | **MODIFY** | E6; `late-marks/route.ts:20-23` |
| 13 | Personal regularisation request (submit) | Owner may submit when linked | **MODIFY** (restrict to `EMPLOYEE`) | E7; `regularisation/route.ts:82-91` |
| 14 | Biometric punch acceptance for the owner's employee code | Accepted by `employeeCode` only | **MODIFY** (exclude owner) | E14; `attendance/sync/route.ts:75-78` |
| 15 | Shift assignment target set | Owner listable/assignable | **MODIFY** | E15; `settings/shifts/page.tsx:38-52` |
| 16 | Personal leave application (own) | Own leave possible when linked | **REMOVE** for the owner | E9; `leaves/page.tsx:200-244` |
| 17 | `POST /api/leaves` arbitrary-employee fallback | Books leave for a stranger | **MODIFY** (remove fallback for the owner; require explicit target) | **E1**; `api/leaves/route.ts:28-42` |
| 18 | Leave balances / accrual / carry-forward / backfill | Owner auto-enrolled | **MODIFY** (exclude owner from the population) | **E2**; `accrual-runner.ts:259-270,872-878`; `carry-forward-runner.ts:44-51` |
| 19 | Personal leave cancellation | Owner cancels own leave | **MODIFY** | E8; `leaves/[id]/cancel/route.ts:46-59` |
| 20 | Own leave request visibility | Own request invisible + unapprovable | **REMOVE** (owner never files leave) | E19; `leaves/approvals/page.tsx:40,52,77,86` |
| 21 | Personal leave encashment | Own encashment possible | **REMOVE** for the owner | E9; `leave/encashment/route.ts:95-101` |
| 22 | Payroll inclusion / payslip line | Owner is a payroll line | **MODIFY** (exclude owner from the population) | **E3**; `api/payroll/route.ts:321-343` |
| 23 | Personal SalaryZone (own structure, payslips, PDFs, revision history) | Full personal salary area when linked; dead-end empty state otherwise | **REMOVE** from the owner nav & routes | E10, E22; `salary-zone.ts:171-208`; `page-guard.ts:85-91` |
| 24 | Personal salary-revision notification | Owner notified personally | **MODIFY** (drop `SUPER_ADMIN` from the allow-list) | E4; `salary-zone-notifications.ts:37` |
| 25 | Personal payslip/salary-paid notification | Owner notified as payee | **MODIFY** (follows #22) | E5; `api/payroll/route.ts:1494,1778` |
| 26 | Owner self-edit of `baseSalary` via admin employees API | SUPER_ADMIN exempted from the self-field lock | **MODIFY** (remove the exemption for `baseSalary` at least) | E12; `api/employees/route.ts:333-352` |
| 27 | Settlement case subject = owner | No subject≠actor check | **MODIFY** (add the guard) | E13; `settlement/route.ts:82-160`; `settlement/[id]/status/route.ts:24-119` |
| 28 | Personal KPIs / performance reviews / EOD work reports | Owner gets group-wide views; self surfaces hidden when unlinked | **KEEP** (self surfaces already hidden) | `performance/page.tsx:65-74`; `work-reports/page.tsx:90,93`; `api/work-reports/route.ts:14` |
| 29 | Personal asset assignments / training | No self surface exists; owner cannot be a target only by accident of the seed | **MODIFY** (explicitly exclude owner from assignable lists) | E17; `assets/queries.ts:301-305`; `training/queries.ts:293-301` |
| 30 | Employee documents / profile-completion requirement | Owner has no obligation today | **KEEP** (no obligation) | `lib/employees/profile-completion.ts:84` — computed only, never enforced as a gate |
| 31 | Headcount / attendance statistics / salary totals / operational reports / exports | Owner counted when linked | **MODIFY** (exclude owner) | E16; `dashboard/page.tsx:270,271,292,323,349`; `directory.ts:632`; `export/[type]/route.ts:64-98` |
| 32 | Company-scoped announcement notifications | Owner misses them when unlinked | **MODIFY** (administrative recipients must include the owner) | E18; `announcements/service.ts:44-52` |
| 33 | Owner onboarding missions (5 personal missions) | Offered to the owner | **REMOVE** from the owner | E20; `tutorial/missions/role-missions.ts:13,50,98,144,169` |
| 34 | Owner module tours (5 personal tours) | Auto-suggested to the owner | **MODIFY** (admin wording for the owner) | E21; `tutorial/definitions/module-tours.ts:119,135,201,416,599` |
| 35 | Owner copy defects ("Contact the Super Admin", "Documents tab") | Wrong for the owner | **MODIFY** | E23; `profile/profile-forms.tsx:172-174`; `module-tours.ts:605` |
| 36 | Demo/dev seeds creating an employee-linked owner | Three seed paths create the link | **MODIFY** (align the seeds with the intended owner model) | §2.2; **not** a change to live demo accounts without approval |
| 37 | Owner **remuneration** (may the owner receive a salary?) | Owner has `baseSalary 250000` in three seeds and is a payroll line | **OWNER DECISION** | §8, D5 |
| 38 | Whether HR / Company Admin should also be excluded from employee operations | Today they *are* employees (and are paid) | **OWNER DECISION** | §8, D3 |
| 39 | Whether "active headcount" excludes the owner | Today the owner is counted when linked | **OWNER DECISION** | §8, D4 |
| 40 | Sole-Super-Admin payroll self-finalisation escape hatch | Permitted for a single active SUPER_ADMIN | **OWNER DECISION** (keep or tighten) | `api/payroll/route.ts:876-886`; §8, D7 |
| 41 | Multiple owners / co-founders with `SUPER_ADMIN` | Supported (`findActiveSuperAdminUserIds`, `lifecycle-service.ts:58-74`) | **OWNER DECISION** (classification must be per-user, not global) | §8, D6 |
| 42 | Owner self-approval of own **attendance regularisation** | Only a SUPER_ADMIN may self-approve | **OWNER DECISION** | `regularisation/[id]/route.ts:111-118`; §8, D8 |

---

## 5. Affected files and database dependencies

### 5.1 Exact file list (grouped by the change that would be required — not implemented here)

**A. Identity / classification (new)**
`src/lib/api-auth.ts` (`getAuth`, `AuthContext`) · `src/lib/page-auth.ts` (`PageAuthContext`) · `src/lib/constants.ts` (new classification constant) · `src/lib/auth.ts` (token field if the classification must be in the JWT) · `src/lib/page-guard.ts` · `src/lib/nav.ts`.

**B. Backend exclusion points (the enforcement layer)**
`src/app/api/leaves/route.ts:28-42` · `src/app/api/leaves/balance/route.ts:19-30` · `src/app/api/leaves/[id]/cancel/route.ts:46-59` · `src/app/api/leaves/preview/route.ts:20-29` · `src/app/api/leave/encashment/route.ts:92-101` · `src/app/api/attendance/late-marks/route.ts:20-23` · `src/app/api/attendance/regularisation/route.ts:82-91` · `src/app/api/attendance/sync/route.ts:75-78,316-319` · `src/app/api/shift-assignments/route.ts:57-80` · `src/app/api/payroll/route.ts:321-343,862-887,1494,1778` · `src/app/api/salary-zone/**` · `src/app/api/employees/route.ts:333-352` · `src/app/api/payroll/settlement/route.ts:82-160` · `src/app/api/payroll/settlement/[id]/status/route.ts:24-119` · `src/lib/leave/accrual-runner.ts:259-270,872-878` · `src/lib/leave/carry-forward-runner.ts:44-51` · `src/lib/payroll/exceptions.ts:58-67` · `src/lib/payroll/readiness.ts:714,752-757` · `src/lib/payroll/salary-directory.ts:420-433` · `src/lib/payroll/salary-export.ts:225-233` · `src/lib/payroll/salary-zone-notifications.ts:37` · `src/lib/payroll/salary-zone.ts:171-208` · `src/lib/employees/directory.ts:204-348,632` · `src/lib/assets/queries.ts:301-305` · `src/lib/training/queries.ts:293-301` · `src/lib/announcements/service.ts:44-52` · `src/app/api/employees/managers/route.ts:42-46` · `src/app/api/export/[type]/route.ts:64-98` · `src/app/api/employees/export/route.ts:57-66`.

**C. UI (visibility, not enforcement)**
`src/app/(app)/attendance/page.tsx:236-262,294,350-357` · `src/app/(app)/attendance/regularisation-panel.tsx:242-322` · `src/app/(app)/leaves/page.tsx:44-110,200-244` · `src/app/(app)/salary-zone/page.tsx` · `src/app/(app)/profile/page.tsx:40-121` · `src/app/(app)/profile/profile-forms.tsx:172-174` · `src/app/(app)/dashboard/page.tsx` · `src/app/(app)/work-reports/page.tsx` · `src/app/(app)/performance/page.tsx` · `src/components/app-shell.tsx:149-173,479-523` (desktop + mobile drawer) · `src/lib/nav.ts:13-49`.

**D. Onboarding / tutorials**
`src/lib/tutorial/missions/role-missions.ts:3,13,50,98,144,169` · `src/lib/tutorial/definitions/module-tours.ts:3,119,135,201,416,599` · `src/lib/tutorial/missions/registry.ts:39-43` · `src/lib/tutorial/definitions/registry.ts` · `src/components/tutorial/learning-hub-dialog.tsx:255-325` · `src/components/tutorial/tutorial-provider.tsx:1071-1117,1233-1262` · `src/lib/tutorial/onboarding.ts:137-155`.

**E. Seeds / fixtures (dev environments only)**
`scripts/seed-role-accounts.ts:167,493-592` · `scripts/seed-minimal-dev.ts:78-86,440-508` · `scripts/seed-demo.ts:351-367,989-1089,1980-2094` · `prisma/seed.ts:77` (already owner-without-employee — no change) · `src/lib/bootstrap-superadmin.ts` (already correct — no change).

**F. Tests that encode current owner behaviour and would need updating** (audit of the test suite is out of scope for this report; listed for completeness): `tests/lib/tutorial/*`, `tests/lib/authz-matrix-manifest.data.ts`, `tests/integration/salary-*.test.ts`, `tests/lib/payroll/*`, `tests/lib/settlement/*`, `tests/lib/employees/*`, `e2e/superadmin-account-control.spec.ts`, `e2e/tut06-onboarding.spec.ts`, `e2e/tut07-dual-modes.spec.ts`, `e2e/salary-zone.spec.ts`.

### 5.2 Schema relationships that matter (`prisma/schema.prisma`)

| Relation | Definition | Implication |
|---|---|---|
| `User.employee` | `:177` `employee Employee?` — **optional** | A `User` without an `Employee` row is fully supported by the schema. **No migration is required for an owner without an employee record.** |
| `Employee.user` | `:273` `userId String @unique`, `:312` `user User @relation(fields:[userId], references:[id])` (no `onDelete` → default restrict) | One `User` ⇒ **at most one** `Employee` row. A user cannot hold two employment records (relevant to D5: an owner who is *also* salaried cannot be modelled as a second record). Deleting a `User` that still has an `Employee` row is blocked — a useful safety net. |
| `EmployeeCompanyAssignment` | `:496-530`, `@@unique([employeeId, companyId])`, `isActive`, `isPrimary` | This is the **employment** link; every population query keys on it (see §2.5). `isActive=false` (`:510`) removes the row from `assignments: { some: { ... } }` filters that do **not** check `isActive` — note the payroll/accrual queries filter only on `companyId`, not `isActive`. |
| `UserCompanyScope` | `:722-733` (`userId`, `companyId`, unique pair) | This is the **administrative** link. Owner = no scope rows + `SUPER_ADMIN` ⇒ global scope via `getAdministeredCompanyIds → null`. Untouched by this audit. |
| Attendance / leave / payroll history | `Attendance.employee` `:757` **Cascade** · `LeaveBalance.employee` **Cascade** · `LeaveRequest.employee` **Cascade** · `Payroll.employee` **Cascade** · `PayrollLine.employee` **Cascade** · `AttendanceSummary.employee` **Cascade** · `SalaryStructure.employee` **Cascade** · `StatutoryProfile.employee` **Cascade** · `EmployeeShiftAssignment.employee` **Cascade** · `AttendanceRegularisation.employee` **Cascade** · `LatePunchQueue.employee` **Cascade** · `PayrollAdjustment.employee` **Cascade** | **Deleting the owner's `Employee` row would cascade-delete their attendance, leave balances, leave requests, payroll, payslip lines, attendance summaries, salary structures and statutory profile** — i.e. destroy financial and attendance history. |
| Restrict relations | `LeaveAccrualLedger.employee` **Restrict** · `FullAndFinalCase.employee` **Restrict** · `AssetAssignment.employee` **Restrict** · `EmployeeTraining.employee` **Restrict** | Deleting the owner's `Employee` row **fails** (FK restrict) once any accrual-ledger, settlement, asset or training row exists — i.e. the deletion is not merely destructive, it is *not cleanly executable* on existing data. |
| `Notification.user` | `User.notifications` `:178` | Owner notifications are keyed on `User`, not `Employee` — administrative notifications survive an owner without an employee record (and are the reason the announcement fan-out gap E18 matters). |
| `AuditLog` | `User.auditLogs` `:192` | Audit attribution is on `User`; no owner-specific change needed. |

### 5.3 What the schema implies for the architecture choice

1. The schema **already supports** an owner with no `Employee` row (`User.employee` optional). Removing the link from a *fresh* environment needs no migration.
2. The schema **actively resists** removing the link from an environment that already has employee-linked owner history: cascade would destroy payroll/attendance/leave history, and restrict relations would abort the delete outright.
3. Because `Employee.userId` is unique, an owner who is *also* an employee can only ever be **one** employee record — so "owner who separately receives a salary" must be modelled inside that single record (and then explicitly excluded from employee operations) or as a separate remunerated arrangement. This is decision **D5**.

---

## 6. Architecture options

### Option A — Independent owner `User` account without `Employee` linkage

*Remove the `Employee` row (and `EmployeeCompanyAssignment`) for the owner.*

**Pros**
- Conceptually the cleanest match to "the owner is not an employee".
- Makes every role-blind population query correct **by construction** — the owner is simply not in the `Employee` table, so accrual, payroll, headcount, exports and pickers all exclude the owner with no query changes.
- Requires **no** schema migration for a fresh environment (`User.employee` is optional).

**Cons (decisive)**
- **Destructive on existing data**: `Employee` deletion cascades away attendance, leave balances, leave requests, payroll, payslip lines, salary structures and statutory profiles (§5.2).
- **Not cleanly executable**: `LeaveAccrualLedger`, `FullAndFinalCase`, `AssetAssignment` and `EmployeeTraining` use `onDelete: Restrict` → the delete aborts with a foreign-key error once any such row exists, leaving a partially deleted state.
- Guardrail conflict: AGENTS.md rule 12/21 forbids destructive column/relation changes on existing data without an explicit owner-approved 3-step plan; rule 16/17 forbid destroying derived financial history.
- **Blocks a future salaried owner**: `Employee.userId` is unique, so once the owner record is gone there is no way to reinstate an employee record for that same user without re-creating it (with a new employee code and no history).
- Requires data surgery on three seeded environments plus any live demo database — exactly what this task is forbidden to do.

**Verdict: REJECT.** Correct in principle for a green-field deployment, unacceptable as a migration on the current system.

### Option B — Retain the technical `Employee` linkage, explicitly exclude the owner from employee operations

*Keep the link; add exclusion logic everywhere the owner would be treated as an employee.*

**Pros**
- No destructive data change; payroll/attendance/leave/audit history is preserved.
- Smallest migration footprint; no schema change required at all if the exclusion is expressed as `employee.user.role !== 'SUPER_ADMIN'` inside the existing queries.

**Cons**
- The exclusion must be re-implemented in **~25 separate query sites** (§5.1B). Every future query added later can silently re-admit the owner — a recurring maintenance tax and a silent-drift risk.
- The owner's `Employee` row remains a trap: any code that keys on `Employee` (there are many) will treat the owner as staff unless the author remembers the exclusion.
- It hard-codes a business fact ("SUPER_ADMIN is not an employee") into ~25 places instead of one place.
- It also does not solve the "owner who may separately receive a salary" case: the owner's role would permanently exclude them from payroll even if a salary is later approved for them.

**Verdict: NECESSARY BUT NOT SUFFICIENT.** It is the right *content* but the wrong *shape*.

### Option C — Separate business-owner classification from authorization roles

*Keep `SUPER_ADMIN` as the authorization role; add one explicit, additive business classification (e.g. `User.accountType` / `User.isBusinessOwner`, or an owner marker on the owner-facing service) as the single source of truth for "this account is not an employee".*

**Pros**
- **One** authoritative predicate replaces ~25 scattered ad-hoc exclusions; new code has exactly one question to ask and one helper to call.
- Supports the owner's future cases explicitly: multiple owners (per-`User` classification, not a global flag) and an owner who later receives remuneration (the classification and the salary decision can coexist and be re-decided per account without a schema surgery).
- Preserves all history: the `Employee` row may stay for audit continuity while every employee-operation query filters on the classification.
- Backward compatible: additive and nullable/defaulted; existing rows keep working; the classification can default to "staff" and be set explicitly for owner accounts.
- Fixes the **seed inconsistency** problem at the root: the classification becomes the invariant, so a linked or unlinked owner behaves the same.

**Cons**
- Requires one additive migration (`prisma/migrations/<name>/migration.sql`, additive column with default — permitted by the project rules) and a deliberate data backfill for the owner accounts.
- Requires touching the ~25 query sites anyway (once), but with a single shared helper instead of a repeated literal.
- Needs an explicit policy for *other* roles (HR / Company Admin are employees today and are paid) — see decision **D3**.

**Verdict: RECOMMENDED.**

### Recommendation — **Option C implemented on top of Option B**

Adopt **C** as the architecture, and apply it in the spirit of **B** (keep the `Employee` linkage where it already exists so that no history is destroyed):

1. Introduce one additive, owner-approved classification on `User` — e.g. `accountType String @default("STAFF")` with values `STAFF | BUSINESS_OWNER` — applied via a new file in `prisma/migrations/` (additive only; no column dropped, renamed or re-typed).
2. Expose one helper (e.g. `isBusinessOwner(user)` / `isEmployeeSubject(auth)`) in `src/lib/api-auth.ts` and use it as the **single** exclusion predicate in every population, aggregate, picker and self-service surface listed in §2.5 and §5.1B.
3. Keep the existing `Employee` row for the owner **only where it already exists and carries history**; mark the owner as excluded from employee operations regardless of whether the link exists. **Do not delete any owner `Employee` row** as part of this work — that is a separate, owner-approved data decision (decision **D9**).
4. Keep `SUPER_ADMIN` as the authorization role unchanged — no role semantics change, no `requireAuth` weakening, no `page-guard` loosening.
5. Fix the three demo/dev seeds to create the owner **without** employee obligations, so all environments behave identically (no live demo account is touched without explicit approval).

**Why not a hybrid C+B?** Because B is what C contains: C is a superset of B's intent expressed once instead of 25 times. The only part of B worth keeping verbatim is the *decision not to delete existing owner employee rows*, which the recommendation above adopts.

---

## 7. Risks and backward compatibility

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | Payroll totals, statutory liabilities and payslip history change for a company because the owner's line disappears | High if the owner was in a seeded payroll run | Finance reconciliation impact | The owner's historical payroll rows remain in the DB; exclude the owner only from **future** run population and label prior runs as historical. Reconcile before the first run after the change (decision D9) |
| R2 | Leave balances / accrual ledger for the owner become orphaned rows | Medium | Balance reconciliation noise | Exclude the owner from accrual/carry-forward **forward** only; keep existing ledger rows and reconcile them (no deletion) |
| R3 | Headcount KPI changes for a company where the owner was counted | High in demo seeds | Reported metric drift | Announce the rule change; decide explicitly (D4); label the metric "employees (excluding business owner)" |
| R4 | Removing `/salary-zone` from the owner nav removes a legitimate admin view | Low | Owner loses a convenience view | The owner retains the admin salary directory (`/settings/payroll/salary-structures`) and payroll workspace — see §2.3 |
| R5 | Tutorial/test churn — the authz matrix and tutorial coverage tests encode the current role lists | High | Test-suite failures during implementation | Update the manifest (`tests/lib/authz-matrix-manifest.data.ts`) and tutorial coverage tests in the same phase; `tests/lib/tutorial/coverage.test.ts:43-55` asserts every role/route pair passes `checkPageAccess` — keep that invariant green |
| R6 | A single-owner deployment loses the sole-Super-Admin payroll self-finalisation escape hatch in an edge case | Low | Payroll finalisation blocked | Only remove the escape hatch if the owner is genuinely absent from payroll lines; otherwise leave `api/payroll/route.ts:876-886` untouched (decision D7) |
| R7 | E1 (`POST /api/leaves` arbitrary-employee fallback) is relied upon by some admin workflow | Medium | Admin "apply on behalf" without an explicit target breaks | The explicit `body.employeeId` path already exists and is the correct intent; announce the change |
| R8 | Company-scoped announcement notification fix (E18) changes recipient sets | Low | More notifications to owners | Deliberate and desirable — owners are administrative recipients |
| R9 | An owner account created through the UI can still acquire an `Employee` row | Medium | New owner-as-employee drift | The classification (Option C) makes the exclusion independent of the link, so drift is harmless; additionally, a creation-time guard can warn (no hard block without D8) |
| R10 | Session token carries a stale `employeeId` | Low today | Future code may branch on stale data | Use the live `auth.employeeId` / classification only; never `session.user.employeeId` for employee-personal branching |
| R11 | Migration touches a live database | Per project rules | Gate violation | Additive column only, applied via `prisma/migrations/` + `prisma migrate dev` in an isolated dev DB with owner approval; `prisma db push` is forbidden |
| R12 | Owner loses the ability to view their own payslip if they ever have one | Low | Personal loss | Deliberate; the owner retains the admin directory. Revisit only if D5 grants remuneration |

**Backward compatibility summary:** no API response shape changes (`{ ok, data, page, pageSize, total }` / `{ error }` preserved), no role semantics change, no `requireAuth`/`checkPageAccess` weakening, no audit action removed, no financial control weakened. The observable changes are: the owner stops appearing in employee populations and aggregates, the owner stops receiving personal notifications, the owner's personal nav/tutorial entries disappear, and the owner gains an explicit account/security area.

---

## 8. Required owner decisions

These are **business** questions. This audit does not answer them, and no implementation should proceed on an assumed answer.

| ID | Decision | Why it is needed | Impact if unanswered |
|---|---|---|---|
| **D1** | Confirm the owner account model: is the owner **always** non-employee, or is "SUPER_ADMIN" a role that *some* holders may also be employees of a company? | Determines whether the exclusion is a property of the role or of the account | Blocks the classification design |
| **D2** | Does the owner keep a `User` record with no `Employee` row in production (current bootstrap behaviour), and should the demo/dev seeds be aligned to it? | Three seeds currently create an employee-linked owner | Blocks seed alignment |
| **D3** | Should **HR** and **Company Admin** also be excluded from employee operations (attendance/leave/payroll self-service, personal balances), or do they remain employees who are paid? | Today HR and Company Admin are employees and appear in payroll. The exclusion rule must not accidentally sweep them out | Blocks the exclusion predicate |
| **D4** | Does "active headcount" exclude the owner? (Current: counted when linked.) Same question for attendance statistics and salary totals. | Owner is currently counted in `dashboard/page.tsx:270,292,323,349` | Blocks aggregate changes |
| **D5** | May the owner receive remuneration (salary / director fee / consultancy)? If yes, through which vehicle — payroll line (requires the owner to be an employee record, which conflicts with D1), a Full & Final–style settlement, or an external arrangement? | `Employee.userId` is unique and the exclusion removes the owner from payroll populations | Blocks the data model for a salaried owner |
| **D6** | Will there be **multiple** business owners (co-founders / directors)? If yes, each needs its own classification and the approval controls must be reviewed for "two owners approving each other" | `findActiveSuperAdminUserIds` already supports multiple SAs; the sole-owner payroll escape hatch (`api/payroll/route.ts:876-886`) is single-owner specific | Blocks the approval-control design |
| **D7** | Keep the "sole Super Admin may finalise a payroll run" escape hatch as-is, or tighten it now that the owner will not be in payroll lines? | `api/payroll/route.ts:876-886` | Blocks the payroll phase |
| **D8** | May an owner account ever be linked to an `Employee` record at all (e.g. for documents/KYC) — and if so, should that be blocked at creation time with a hard invariant? | `src/app/api/employees/route.ts:228-247` + `src/app/api/users/route.ts:27-28` currently permit it | Blocks the creation-time guard |
| **D9** | For any existing employee-linked owner rows (demo databases): **exclude forward only** (recommended — preserves history) or **retire the record** (destructive, requires the 3-step add→backfill→drop plan and explicit approval)? | Cascade/Restrict behaviour in §5.2 | Blocks the data-alignment step |
| **D10** | Should the owner be added to **company-scoped announcement** recipient sets (currently missed when unlinked — E18)? | `src/lib/announcements/service.ts:44-52` | Small, but it is an owner-facing administrative notification |
| **D11** | Should the owner keep an **own-salary view** of any kind (e.g. read-only payslip history without the personal SalaryZone self-service framing)? | Current proposal removes `/salary-zone` from the owner | Blocks the nav change |
| **D12** | Should the owner retain the ability to **self-approve an attendance regularisation** (currently SUPER_ADMIN-only escalation, `regularisation/[id]/route.ts:111-118`)? | Only meaningful if the owner ever has attendance records | Blocks the regularisation change |

---

## 9. Phased implementation and verification plan

> **Execution rules for every phase:** one concern per phase; `npx tsc --noEmit`, `npx eslint .`, `npx next build`, `npx prisma validate` must all pass with zero errors; additive schema changes only via a new file in `prisma/migrations/` (never `prisma db push`); verify the affected routes as the real roles before reporting done; report as WHAT CHANGED / FILES TOUCHED / HOW VERIFIED / ISSUES.

**Phase 0 — Decision gate (no code)**
Obtain answers to D1–D12. Record them in `docs/ROADMAP.md` and, if they change business rules, in `src/lib/constants.ts`. *Exit:* every open decision closed or explicitly deferred with a named owner.

**Phase 1 — Foundation: owner classification**
1. Add the additive classification to `User` via `prisma/migrations/<timestamp>_owner_classification/migration.sql` (default `"STAFF"`, nullable-safe; no drop/rename/re-type).
2. Add the classification + a single helper to `src/lib/api-auth.ts` (e.g. `isBusinessOwner`, `isEmployeeSubject`) and mirror it in `src/lib/page-auth.ts`.
3. Backfill the existing owner accounts (data-only, owner-approved).
4. Do **not** change role semantics, `requireAuth`, `page-guard`, or any audit action.
*Verification:* `prisma validate`; unit test that the helper returns the expected value for a `SUPER_ADMIN` staff-classified account vs. an owner-classified account; `tsc`, `eslint`, `build`; confirm existing owner login + all admin routes still work.

**Phase 2 — Backend enforcement (highest value, no UI dependency)**
Apply the exclusion predicate to every site in §5.1B, in this order: payroll population → leave accrual/carry-forward → personal self-service endpoints (E1, E6, E7, E8, E9) → aggregates/exports (E16) → pickers (E15, E17) → notifications (E4, E5, E18) → biometric sync (E14).
*Verification:* for each site, a test asserting the owner is excluded **and** that an ordinary employee is unaffected; for payroll and leave, a full-run test proving the owner's absence changes totals only by the owner's own line; confirm no `Employee` row was deleted or mutated.

**Phase 3 — Financial controls hardening (independent of the classification)**
Close **E12** (`api/employees/route.ts:333-352` SUPER_ADMIN self-field exemption for `baseSalary`) and **E13** (settlement subject ≠ actor, `settlement/route.ts:82-160` + `settlement/[id]/status/route.ts:24-119`), mirroring the existing `userId`-based guards used by leave/encashment.
*Verification:* negative tests — owner cannot self-edit `baseSalary`; owner cannot create/approve/pay a settlement for their own record; **and** the existing financial-approval tests still pass unchanged (no control weakened).

**Phase 4 — UI: navigation, dashboard, profile, account area**
Remove personal entries for the owner (`nav.ts:30,33`), add the owner account/security area (sessions/token visibility, notification preferences — or an explicit decision that these are out of scope, D-cover), fix the owner profile branch to key on the classification rather than `user.employee` (`profile/page.tsx:40-92`), fix owner copy (`profile-forms.tsx:172-174`), and re-verify the dashboard branch (`dashboard/page.tsx:249`).
*Verification:* real browser walkthrough at **1440 px and 390 px** for the owner: no personal widget, no dead-end personal page, no horizontal overflow, no console errors; confirm the admin workspace is unchanged.

**Phase 5 — Onboarding / tutorials**
Remove the 5 personal missions from the owner (`tutorial/missions/role-missions.ts:13,50,98,144,169`) and re-word the 5 personal module tours for the owner (`definitions/module-tours.ts:119,135,201,416,599`); keep `super-admin-dashboard`, `super-admin-fresh-start` and `register-first-employee` unchanged.
*Verification:* `tests/lib/tutorial/coverage.test.ts:43-55` (every role/route pair passes `checkPageAccess`) stays green; `tests/lib/tutorial/*.test.ts` updated; a real owner walkthrough of the Learning Center showing only administrative missions.

**Phase 6 — Seed and data alignment**
Align `scripts/seed-role-accounts.ts`, `scripts/seed-minimal-dev.ts` and `scripts/seed-demo.ts` with the intended owner model (owner without employee obligations). **No live demo account, no existing database record and no production credential is touched without explicit owner instruction.** Apply the forward-only data policy from D9.
*Verification:* re-seed a disposable dev database and confirm the owner appears in no payroll run, leave balance, accrual ledger, headcount total or export, while every other role's data is byte-identical to the previous seed.

**Phase 7 — Regression and release gate**
Full `npm run preflight` (unit + integration on `unihr_test`), `npx prisma validate`, `npx next build`, and the Playwright E2E suite; explicit owner-role E2E for: no personal surface, all admin surfaces intact, financial approvals intact.
*Verification:* record file/test counts, all four gates green, and the full report in the WHAT CHANGED / FILES TOUCHED / HOW VERIFIED / ISSUES format.

---

## 10. Verification performed, and what was not verified

**Performed during this audit (read-only)**
- Source inspection of `prisma/schema.prisma`, `src/lib/api-auth.ts`, `src/lib/page-auth.ts`, `src/lib/page-guard.ts`, `src/lib/nav.ts`, `src/lib/constants.ts`, `src/lib/auth.ts`, `src/lib/bootstrap-superadmin.ts`, `src/proxy.ts`, `src/lib/feature-gates.ts`, and the attendance / leave / payroll / salary / settlement / announcement / tutorial / profile / dashboard / nav / seed files cited throughout this report.
- Schema relation and `onDelete` mapping for every `Employee`-keyed table (used for the database-dependency analysis in §5.2).
- `npx prisma validate` → *"The schema at prisma\schema.prisma is valid"* and `npx tsc --noEmit` → exit 0 (baseline confirmation that the working tree compiles before any future change; both were run on the **unmodified** tree).
- Grep sweeps for `SUPER_ADMIN`, `role === 'SUPER_ADMIN'`, `employee.findMany`, `assignments: { some:` and `notification.create` to guarantee the population and notification inventories are complete rather than sampled.

**Not performed (and therefore explicitly unverified)**
- No route was executed; no HTTP request was made against a running app.
- No database was queried, seeded, migrated or written; the live state of any owner account (whether it holds an `Employee` row) is therefore **ASSUMPTION**.
- No test suite was run (the suites require the isolated `unihr_test` database); current regression coverage for these paths is **not** verified here.
- `ENABLE_PAYROLL` / `ENABLE_INSTITUTE` / `ENABLE_COMPANY_MAIL` values in the active environment are unknown, so module visibility claims are conditional.
- An external platform-side scheduler (outside this repository) would not be visible; the claim "no cron in-repo" is based on greps across `src/`, `scripts/`, `.github/`, `deploy/` and the absence of `vercel.json`.
- **No application code, schema, migration, permission, business rule, demo account or database record was changed by this audit.** The only artefact produced is this document.
