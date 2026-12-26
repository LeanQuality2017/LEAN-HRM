# SA-02 · Company Mail `employeeId` Dependency Review & `DEMO-GRP-001` Transition Plan

**Status:** Documentation only. No schema migration was implemented and no demo/development account was modified.
**Branch:** `feat/super-admin-owner` (branched from PR #57 `chore/demo-tooling-and-docs` at `2d294762d2dc7d5aa3d5ae0751f77d9965629dc1`).

---

## 1. Company Mail `employeeId` Dependency Review (Prerequisites for SA-05)

### Verified Current Schema (`prisma/schema.prisma`)

All three Company Mail models currently require a **non-nullable** `employeeId` foreign key referencing `Employee`:

| Model | Lines | Current Constraint | Impact on Independent `SUPER_ADMIN` (`employeeId = null`) |
| --- | --- | --- | --- |
| `CompanyMailOAuthState` | `2468–2486` | `employeeId String` + `employee Employee @relation(fields: [employeeId], references: [id], onDelete: Cascade)` | Cannot initiate OAuth connect for an owner without an `Employee` row |
| `CompanyMailAccount` | `2488–2519` | `employeeId String` + `employee Employee @relation(fields: [employeeId], references: [id], onDelete: Cascade)` + unique constraint `@@unique([employeeId, companyId])` | Cannot store a connected mailbox for an owner without an `Employee` row |
| `CompanyMailMessage` | `2521–2546` | `employeeId String` + `employee Employee @relation(fields: [employeeId], references: [id], onDelete: Cascade)` + `@@index([employeeId, messageDate])` | Cannot persist synced/sent messages for an owner mailbox without an `Employee` row |

### Verified Application Call Sites Requiring Updates in SA-05

1. `src/lib/company-mail/authz.ts`
   - `requireActiveEmployeeId` (`:30-45`) — throws `403` when `auth.employeeId` is null.
   - `assertEmployeeAssignedToCompany` (`:47-67`) — checks `employeeCompanyAssignment` (owners have no assignment).
   - `canAccessMailMessage` (`:85-115`) — message & `mailAccount` types declare `employeeId: string`; owner branch checks `getAdministeredCompanyIds(auth)` and works without `employeeId`, while personal mailbox checks require `userId` fallback for owners.
2. `src/app/api/company-mail/connect/route.ts` (`:27,33,45,57`) — calls `requireActiveEmployeeId` and `assertEmployeeAssignedToCompany`.
3. `src/app/api/company-mail/callback/route.ts` (`:17,44,74,90,100,107,144`) — matches `state.employeeId` and upserts by `employeeId_companyId`.
4. `src/app/api/company-mail/disconnect/route.ts` (`:18,29,39,68`) — verifies `account.employeeId === employeeId`.
5. `src/app/api/company-mail/messages/route.ts` (`:38-53`) — non-`SUPER_ADMIN` branch queries by `employeeId`.
6. `src/lib/company-mail/sync.ts` (`:116,167`) — copies `account.employeeId` onto `CompanyMailMessage`.

### Required Additive Migration Plan for SA-05 (Not Implemented Here)

To support independent `SUPER_ADMIN` mailboxes in SA-05 **without breaking existing employee mailboxes**:

1. **Additive schema change** (single new file under `prisma/migrations/`, owner-approved before running):
   - Make `employeeId String?` nullable on `CompanyMailOAuthState`, `CompanyMailAccount`, and `CompanyMailMessage`.
   - Keep existing `employee` relation with `onDelete: SetNull` (or keep `Cascade` for non-null rows; review retention policy before SA-05).
   - Add partial/composite uniqueness: retain existing `employeeId_companyId` uniqueness for non-null employee rows and add a unique constraint/index for `(userId, companyId)` (or partial unique index on `WHERE "employeeId" IS NULL`).
2. **Code updates in SA-05**:
   - Introduce `resolveCompanyMailActor(auth)` allowing `SUPER_ADMIN` to connect/sync/send/disconnect using `userId` (`employeeId: null`) while continuing to require an active `Employee` + active company assignment for `EMPLOYEE`, `HR`, and `COMPANY_ADMIN`.
   - Update OAuth state matching, account upsert, disconnect ownership check, message listing, and sync propagation to match by `(userId, companyId)` when `employeeId` is null.
   - Preserve `COMPANY_MAIL_DISCLOSURE_TEXT`, token encryption, and `SUPER_ADMIN` read-audit logs.

---

## 2. Non-Destructive Transition Plan for Existing `DEMO-GRP-001`

**Important:** The current demo owner account (`superadmin@demo.unihr.local`, linked `Employee` `DEMO-GRP-001` on `unihr_demo:5434`) was **NOT** modified, unlinked, or deleted during SA-02.

### Why Deletion / Unlinking Is Rejected

Per `docs/SUPER-ADMIN-OWNER-AUDIT.md` §5.2:
- Deleting an `Employee` row triggers **Cascade** deletion on `Attendance`, `LeaveBalance`, `LeaveRequest`, `Payroll`, `PayrollLine`, `AttendanceSummary`, `SalaryStructure`, `StatutoryProfile`, `EmployeeShiftAssignment`, `AttendanceRegularisation`, `LatePunchQueue`, and `PayrollAdjustment`.
- Deleting an `Employee` row fails with **Restrict** foreign-key constraints once any `LeaveAccrualLedger`, `FullAndFinalCase`, `AssetAssignment`, or `EmployeeTraining` row exists.
- All historical `CompanyPayRuleVersion` and `AuditLog` attribution belongs to the `User` row (`superadmin@demo.unihr.local`).

### Recommended Non-Destructive Transition Sequence

1. **Keep `superadmin@demo.unihr.local` + `DEMO-GRP-001` intact during SA-02/SA-03.**
   - Legacy employee-linked `SUPER_ADMIN` accounts remain fully functional for sign-in, session validation, global management, approvals, and account controls.
2. **SA-03 (Personal Employment Exclusions):**
   - Exclude `SUPER_ADMIN` accounts from future payroll runs, leave accrual/carry-forward, headcount, attendance statistics, exports, and personal self-service endpoints regardless of whether an `Employee` row exists.
   - Historical rows tied to `DEMO-GRP-001` remain preserved read-only for audit continuity.
3. **Optional clean owner cutover (only when explicitly approved by Owner):**
   - Sign in as `superadmin@demo.unihr.local`.
   - Use **Accounts → Add Super Admin** (`POST /api/users/super-admins`) to create a new independent `User`-only owner account (with `mustChangePassword: true`).
   - Sign in as the new independent owner, complete mandatory password change, and verify full global administrative access.
   - Optionally disable (never delete) the legacy `superadmin@demo.unihr.local` login via **Accounts → Disable** (`PATCH /api/users/[id]/status`) once transition checks pass. The `User` row, `DEMO-GRP-001`, and every historical audit/policy row remain intact.
   - Never run `DELETE` or `TRUNCATE` on `Employee` or `User`.

---

## 3. Compatibility with SA-03 & SA-04

- **SA-03 (Personal Employment Exclusions):** Independent owners created via `POST /api/users/super-admins` have `employeeId = null` by construction. Legacy linked owners remain supported without deletion. `POST /api/leaves` no longer substitutes an arbitrary employee when `employeeId` is null.
- **SA-04 (Owner Dashboard):** Not implemented in SA-02. Existing dashboard and navigation continue to work for both independent (`employeeId = null`) and legacy linked `SUPER_ADMIN` accounts.
