# TUT-05 Read-Only Cleanup Plan (Option A — Management Fresh Start)

**Status:** **TUT-05B + TUT-05C EXECUTED & VERIFIED (Management Fresh Start — Option A Live).**
**Pre-cleanup backups preserved:**
- DB dump: `local-backup/unihr_demo_pre_tut05b_20261223-154358.dump` (`504,271` bytes, SHA-256 `CD3986867923A6731A044770553403B385BD56CAAB84F18BEC473D6FBE029B9C`, `854` TOC lines, `RESTORE_EXIT=0` verified in disposable DB).
- Pre-cleanup PDF archive: `local-backup/mock-storage-pre-tut05b-20261223-154358` (`16` synthetic PDFs, `7,005` bytes).
- Earlier TUT-05A backup also retained: `local-backup/unihr_demo_pre_tut05a_20261223-153915.dump` (`504,271` bytes, SHA-256 `AE280EFD932F1EE3007420E82A65F973A71EDE91597E2684E28FA2DF8B114BD1`).

**Final Post-Cleanup Verified State (`unihr_demo:5434`):**
- `Company=3` (`LQS`, `LKE`, `YBW`), `User=1` (`superadmin@demo.unihr.local`), `Employee=1` (`DEMO-GRP-001`), `EmployeeCompanyAssignment=1` (`LQS` primary active), `UserCompanyScope=0`.
- `Department=18`, `Designation=35`, `OfficeLocation=3`, `Shift=3`, `Holiday=81`, `CalendarOverride=3`, `LeaveType=12`, `LeaveAccrualRule=9`, `CompanyPayRule=3`, `CompanyPayRuleVersion=6` (100% original creator attribution intact), `SalaryTemplate=3`, `DocumentSequence=2`, `AuditLog=4` (`DemoEnvironmentSeed` + 3× `PAYROLL_POLICY_SCHEDULE`), `_prisma_migrations=54`.
- All sample business tables `= 0` (`Attendance`, `LeaveRequest`, `PayrollRun`, `Student`, `Course`, `Announcement`, `Notification`, `Document`, etc.). Active `local-backup/mock-storage` PDFs removed (`16` → `0`).
- **Owner-confirmed Option A:** Preserve `LQS`, `LKE`, and `YBW` companies, approved business configurations, essential system settings/role definitions, `DocumentSequence` counters, original payroll policy creator attribution, and **one active `SUPER_ADMIN` login** (`superadmin@demo.unihr.local`, `cmxzotpwr003jnfr8ccg6vzob`, linked `Employee` `DEMO-GRP-001` `cmxzotq24009cnfr8b7idfx7r`, primary active `EmployeeCompanyAssignment` → `LQS`).

### TUT-05A Verified Backup & Recovery Evidence
- **Container & DB:** `/unihr-demo-db` (`com.leancube.demo=true`, `127.0.0.1:5434->5432`, DB/user `unihr_demo`).
- **Backup file:** `local-backup/unihr_demo_pre_tut05a_20261223-153915.dump`
- **Size:** `504,271` bytes
- **SHA-256:** `AE280EFD932F1EE3007420E82A65F973A71EDE91597E2684E28FA2DF8B114BD1`
- **Archive TOC (`pg_restore --list`):** `854` lines
- **Isolated recovery test (`unihr_demo_restore_check`, immediately dropped):** `RESTORE_EXIT=0` (`Company=3`, `User=36`, `Employee=36`, `Attendance=1575`, `PayrollRun=6`, `Student=24`, `AuditLog=8`, `_prisma_migrations=54`).
- **Mock storage inventory:** `local-backup/mock-storage` — `16` synthetic PDF resumes (`7,005` bytes).
- **Creator attribution verified:** All **6** `CompanyPayRuleVersion` rows and all **8** `AuditLog` rows already reference `superadmin@demo.unihr.local` (`cmxzotpwr003jnfr8ccg6vzob`). **Zero historical reassignment required.**
- **Dry-run rollback proof (`BEGIN; ... DELETE ... ROLLBACK;`, `ON_ERROR_STOP=1`, zero `TRUNCATE CASCADE`):**
  - Before: `Company=3`, `User=36`, `Employee=36`, `Attendance=1575`, `LeaveRequest=18`, `PayrollRun=6`, `Student=24`, `Course=5`, `Announcement=7`, `Notification=85`, `AuditLog=8`.
  - In-transaction retained: `Company=3`, `User=1`, `Employee=1`, `EmployeeCompanyAssignment=1`, `Department=18`, `Designation=35`, `OfficeLocation=3`, `Shift=3`, `Holiday=81`, `CalendarOverride=3`, `LeaveType=12`, `LeaveAccrualRule=9`, `CompanyPayRule=3`, `CompanyPayRuleVersion=6`, `SalaryTemplate=3`, `DocumentSequence=2`, `AuditLog=4` (`DemoEnvironmentSeed` + 3× `PAYROLL_POLICY_SCHEDULE`), all sample tables `= 0`.
  - After `ROLLBACK`: exact original counts restored unchanged (`Company=3`, `User=36`, `Employee=36`, `Attendance=1575`, `LeaveRequest=18`, `PayrollRun=6`, `Student=24`, `Course=5`, `Announcement=7`, `Notification=85`, `AuditLog=8`).
- **Ordering refinement noted:** Delete `PlacementFollowUp` *before* `PlacementOffer`/`PlacementReferral`/`Placement` in the actual TUT-05 script (in the dry run, `PlacementFollowUp` returned `DELETE 0` because parent deletes cascaded into it).
- **Owner/test artifact identified:** `Announcement` row `cmxzpssoa0001nfoopo21wbi5` (`"Demo note: manual changes persist across restarts"`, created `2026-12-23 05:51:17.287`) is a DEMO-01 manual persistence test artifact (not real business data).

---

## 1. Records to Preserve (Allowlist)

| Category | Prisma Model(s) | Exact Preservation Rule |
| --- | --- | --- |
| Companies | `Company` | Preserve `LQS`, `LKE`, and `YBW` rows (exact IDs, codes, types, timezone, active status). |
| Employment Masters | `Department`, `Designation`, `OfficeLocation` | Preserve approved rows for `LQS`, `LKE`, `YBW`. |
| Shifts & Calendar | `Shift`, `Holiday`, `CalendarOverride` | Preserve approved default/working shifts, week-off settings, and declared holidays. |
| Leave Policy | `LeaveType`, `LeaveAccrualRule` | Preserve approved leave type definitions and accrual rules per company. |
| Payroll Policy | `CompanyPayRule`, `CompanyPayRuleVersion`, `SalaryTemplate` | Preserve approved future-effective pay rules (`2027-01-01` versions) and reusable templates (zero employee-specific amounts). |
| Sequences | `DocumentSequence` | Review whether counters reset or remain monotonic per owner/CA decision. |
| Single Super Admin Login | `User` (+ linked `Employee` if required, `UserCompanyScope` if any) | Preserve **exactly one** active `SUPER_ADMIN` account (`isActive: true`, `role: 'SUPER_ADMIN'`). Confirm whether this user keeps a linked `Employee` record or becomes login-only. |
| Auto-Reseed Guard Marker | `AuditLog` | **CRITICAL:** Preserve the single row where `entity = 'DemoEnvironmentSeed'`, `entityId = 'demo-seed-v1'`, `action = 'SEED_COMPLETED'` so `scripts/demo/start-demo.ps1` / `scripts/seed-demo.ts` **never** auto-reseed the cleared database. |

---

## 2. Records to Remove (Sample Business Data & Extra Accounts)

Delete strictly in child → parent FK order (or verified `TRUNCATE ...` only on non-preserved tables inside a single transaction after backup — never touch `_prisma_migrations` or preserved tables).

### Group A — YBW Institute Sample Data
- `PlacementOffer`, `PlacementInterview`, `PlacementReferral`, `PlacementFollowUp`, `Placement`, `ExternalCandidate`, `Recruiter`, `HiringCompany`
- `AssessmentResult`, `Assessment`
- `StudentFeeReminder`, `FeePayment`, `StudentFeeInstallment`, `StudentFeeCharge`, `StudentFeeAccount`
- `StudentBatchAttendance`, `StudentEnrollment`, `Batch`, `Course`
- `StudentCertification`, `StudentSkill`, `StudentCareerPreference`, `StudentEducation`, `StudentDraft`, `Student`

### Group B — Payroll, Settlement & Salary Sample Data
- `FullAndFinalLineItem`, `FullAndFinalCase`
- `PayrollAdjustment`, `PayrollLine`, `PayrollRun`, `Payroll`
- `SalaryNotificationDelivery`, `SalaryProposalComponent`, `SalaryStructureProposal`, `SalaryComponent`, `SalaryStructure`, `EmployeeSalaryRevision`, `StatutoryProfile`

### Group C — Attendance, Leave, Work Reports, Performance & Ops Sample Data
- `AttendanceRegularisation`, `LatePunchQueue`, `AttendanceSummary`, `Attendance`
- `WorkReportComment`, `DailyWorkReport`
- `LeaveEncashmentRequest`, `LeaveRequest`, `LeaveAccrualLedger`, `LeaveAccrualRun`, `LeaveBalance`
- `PerformanceReview`, `KPI`
- `JobApplication`, `JobOpening`
- `AssetAssignment`, `Asset`
- `EmployeeTraining`
- `Announcement`, `Notification`, `Document` (also remove synthetic mock-storage files under `MOCK_STORAGE_DIR` if owner approves)
- `CompanyMailMessage`, `CompanyMailOAuthState`, `CompanyMailAccount`
- `PasswordResetToken`, `EmailLog`, `LoginRateLimit`

### Group D — Non-Preserved Employees & Accounts
- `EmployeeExitRecord`, `EmployeeResignationRequest`, `ProbationActionRequest`
- `EmployeeWorkExperience`, `EmployeeEducation`, `EmployeeProbationHistory`, `EmploymentChangeRecord`
- `EmployeeProfileCorrection`, `EmployeeProfileChangeRequest`
- `EmployeeActivationInvitation`, `EmployeeActivationRequest`, `EmployeeRegistrationDraft`
- `EmployeeShiftAssignment`, `EmployeeCompanyAssignment`
- `UserCompanyScope` (except any belonging to the preserved `SUPER_ADMIN` user)
- `Employee` (all rows except optional preserved `SUPER_ADMIN` employee row)
- `User` (all rows **except** the single preserved active `SUPER_ADMIN` user ID)
- `AuditLog` (all rows **except** the single `DemoEnvironmentSeed/demo-seed-v1/SEED_COMPLETED` marker row)

---

## 3. Super Admin Login & Foreign-Key Dependencies

Before deleting any `User` row other than the preserved `SUPER_ADMIN`:
- `User` is referenced by `AuditLog`, `Notification`, `Announcement`, `PerformanceReview`, `WorkReportComment`, `Payroll`, `LeaveRequest`, `LeaveEncashmentRequest`, `FeePayment`, `EmployeeSalaryRevision`, `PayrollRun`, `CompanyPayRuleVersion`, `Document`, `AttendanceRegularisation`, `LatePunchQueue`, `FullAndFinalCase`, `FullAndFinalLineItem`, `AssetAssignment`, `EmployeeTraining`, `LeaveAccrualRun`, `LeaveAccrualLedger`, `Student`, `StudentBatchAttendance`, `ExternalCandidate`, `HiringCompany`, `Recruiter`, `PlacementFollowUp`, `PlacementReferral`, `PlacementInterview`, `PlacementOffer`, `CompanyMailAccount`, `CompanyMailOAuthState`, `PasswordResetToken`.
- **Important:** `CompanyPayRuleVersion.createdById` (preserved payroll policy rows!) may reference a demo `User.id`. Reassign `createdById` on preserved `CompanyPayRuleVersion` rows to the preserved `SUPER_ADMIN.id` **before** deleting demo users, or verify FK constraint behavior in a dry-run transaction first!
- Bump `tokenVersion` on any rotated account and verify `isActive = true` and `mustChangePassword` policy on the preserved `SUPER_ADMIN` login.

---

## 4. Backup & Recovery Strategy

1. Create a timestamped `pg_dump -Fc` backup **immediately before** TUT-05 cleanup:
   - `local-backup/unihr_demo_pre_tut05_<timestamp>.dump`
2. Verify archive integrity with `pg_restore --list`.
3. Rehearse the exact cleanup SQL inside a transaction (`BEGIN; ... -- row-count checks ... ROLLBACK;`) first on a clone or `unihr_test:5433` — never run untested deletes directly on `unihr_demo:5434`.
4. After TUT-05 execution, verify post-cleanup counts (`Company = 3`, active `SUPER_ADMIN User = 1`, `AuditLog` seed marker `= 1`, all sample tables `= 0`), login as the preserved `SUPER_ADMIN`, and verify `/dashboard`, `/companies`, and the Option A Fresh Start mission work cleanly.
5. Rollback path: restore `pg_restore --clean --if-exists -d unihr_demo <dump>` if any check fails.

---

## 5. Prevention of Automatic Reseeding

- `scripts/seed-demo.ts` skips seeding whenever `AuditLog` contains `entity = 'DemoEnvironmentSeed'`, `entityId = 'demo-seed-v1'`, `action = 'SEED_COMPLETED'`.
- Preserving that row guarantees `start-demo.ps1` and accidental reruns of `scripts/seed-demo.ts` (without `--refresh --confirm-refresh-demo-data`) remain strict no-ops.
- Never run `prisma db push` or `prisma/seed.ts` against `unihr_demo`.

---

## 6. Tutorial Progress Reset Requirements

Tutorial progress is stored **client-side in browser `localStorage` only** (zero DB tables):
- Spotlight tour v2 keys: `unihr:tutorial:v2:<userId>:<role>:<companyKey>:tour:<tutorialId>`
- Legacy spotlight v1 keys: `unihr:tutorial:v1:<role>:<tutorialId>`
- Mission progress keys: `unihr:tutorial:v2:<userId>:<role>:<companyKey>:<missionId>`
- Onboarding state key: `unihr:onboarding:v1:<userId>:<role>:<companyKey>`

On management handover (fresh browser profile or cleared site storage), all keys start fresh. If reusing an existing browser profile after TUT-05 cleanup, clear all `localStorage` keys starting with `unihr:tutorial:` and `unihr:onboarding:`.

---

## 7. Preconditions Before Executing TUT-05

- [ ] Explicit owner sign-off on exact preserved `SUPER_ADMIN` email and whether its `Employee` row stays linked.
- [ ] Decision on `DocumentSequence` counter reset vs. preserve.
- [ ] Decision on whether approved `CompanyPayRuleVersion.createdById` should be reassigned to the preserved `SUPER_ADMIN.id`.
- [ ] Verified `pg_dump` backup + `pg_restore --list`.
- [ ] Verified dry-run row counts inside `BEGIN ... ROLLBACK`.
