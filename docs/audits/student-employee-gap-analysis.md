# UniHR — Student & Employee Requirements Gap Analysis

**Audit Mode:** Strictly Read-Only (No schema, API, form, or permission changes made)  
**Source Folder:** `hrms students sample/` (5 Excel `.xlsx` workbooks)  
**Verified Codebase Baseline:** repository root (`prisma/schema.prisma`, `src/app/`, `src/lib/`)

---

## 1. Source Document Inventory

All 5 Excel workbooks under `hrms students sample/` were inspected structurally (worksheets, hidden sheets, merged/multi-row headers, data validations, formulas, and column data profiles). No macros were executed and no real personal records are reproduced.

| # | File Path (relative to `hrms students sample/`) | Sheets (Total / Visible / Hidden) | Header Structure & Layout Notes | Data Validations & Formulas | Target Domain |
|---|---|---|---|---|---|
| 1 | `Candidate Placement Recod.xlsx` | 18 total (18 visible: `DashBoard`, 15 candidate-named interview tabs, 2 empty tabs `Sheet16`/`Sheet17`; 0 hidden) | `DashBoard`: merged layout (`E7:S10`, `H12:J12`, `H14:J14`, `H16:J16`, `H18:I18`, `H20:J25`, `L14:M14`, `L16:M16`, `O12:P12`, `O14:Q14`, `O16:P16`). Candidate tabs: merged title `B2:D3`/`B2:E3`, column headers on Row 4. Two schema variants: 9-col (`Job Profile`, `Experience`, `Company Name`, `Call Date`, `interview date`, `Type`, `Time`, `status P/F`, `Reason`) vs 6-col (`Job Profile`, `Experience`, `Company Name`, `interview date`, `status P/F`, `Reason`). | `DashBoard!H12:J12`: inline list validation of 15 candidate names. No lookup formulas on `DashBoard` cells examined; `Type` values `Exam`/`Interview`, `status P/F` values `P`/`F`. | Students / Placements (`YBW`) |
| 2 | `Interview Candidates/Hyderabad.xlsx` | 1 (`Sheet1`, visible) | **Missing header row:** Row 1 contains first data record directly (17 rows total). Columns A–F, I–K populated (G, H blank): Name, Role, Date (`mm-dd-yy`), Time, Mode (`Vertiual`), Interested (`Y`/`N`/`-`), Round (`0`), Mobile (stored as `int`), Email. | None. Spelling variant `Vertiual`. | Students / Interviews (`YBW`) |
| 3 | `Interview Candidates/Imarticus Students.xlsx` | 1 (`Sheet1`, visible) | Row 1 header (8 cols): `Name`, `Position`, `Date`, `Time`, `Mode`, `Mobile Number`, `EmailID`, `Remark`. 17 data rows. | None. `Mode` cell format polluted with `h:mm AM/PM` on text values (`Face`, `Vertiual`, `-`). | Students / Interviews (`YBW`) |
| 4 | `Interview Candidates/Intervew Student List LQ.xlsx` | 1 (`Sheet1`, visible) | Multi-row header: Row 1 merged title `D1:K3` (`Interview Student List`), Row 5 sub-header `F5` (`Intrested`), Row 6 column headers (12 cols): `Name`, `Role`, `Date`, `Time`, `Mode`, `Y/N`, `Interview Done`, `offer Y/N`, `Round`, `Mobile No`, `Email ID`, `Remark`. Footer rows 118–119 contain merged meet URL + coordinator email. | None. `Mode`, `Y/N`, `Interview Done`, `offer Y/N` carry `h:mm AM/PM` number format on text; `Mobile No` mixes `int`, `text`, and 11-digit leading-zero string. | Students / Interviews (`YBW`) |
| 5 | `LeanQuality_HRMS_Employee_Dashboard.xlsx` | 11 total (10 visible: `Start Here`, `Dashboard`, `Employee Master`, `Attendance`, `Leave Tracker`, `Payroll`, `Recruitment`, `Assets`, `Training`, `Exit Tracker`; **1 hidden:** `Lists`) | Each data sheet uses 3-row header: Row 1 merged banner `A1:F1`, Row 2 privacy/usage guidance `A2:F2`, Row 3 table column headers. `Employee Master` has 53 cols; `Payroll` 24; `Recruitment` 22; `Exit Tracker` 19; `Attendance`, `Leave Tracker`, `Assets`, `Training` 16 each. `Employee Master` has 1 template/sample row; operational sheets have 300–1000 preformatted rows. | Defined name `EmployeeIDs`. Hidden `Lists` defines 14 dropdowns (`Employment Status`, `Employment Type`, `Gender`, `Marital Status`, `Attendance Status`, `Leave Type`, `Approval Status`, `Yes / No / N.A.`, `Candidate Stage`, `Asset Status`, `Training Status`, `Exit Status`, `Department`, `Work Mode`) wired via OOXML `x14:dataValidation`. `Dashboard` uses `COUNTA`, `COUNTIF`, `SUM`, `INDEX/MATCH`; `Employee Master!G` computes Age via `DATEDIF`; `Attendance!J,K` compute Working/OT hours; `Leave Tracker!H,O` compute Days/Year; `Payroll!K,Q,R` compute Gross/Deductions/Net. | Employees (`LQS`, `LKE`, `YBW`) |

**Unreadable Files:** None. All 5 workbooks opened and parsed cleanly.

---

## 2. Requirements Summary & Reconciliation

### Totals (Sample-Backed Requirements)

| Category | Total | Complete (`✅`) | Partial (`🟡`) | Missing (`🔴`) | Incorrect (`🟠`) | Clarification (`⚪`) |
|---|---:|---:|---:|---:|---:|---:|
| **Students** | **22** | 1 | 4 | 13 | 3 | 1 |
| **Employees** | **45** | 8 | 12 | 23 | 2 | 0 |
| **Combined** | **67** | **9** | **16** | **36** | **5** | **1** |

> Counts reconcile 1-for-1 with the rows in Section 3 (22 Student rows) and Section 4 (45 Employee rows). Features present in UniHR but absent from the sample files (`🔵 EXISTING EXTRA`) are catalogued separately below.

### Existing Extra Features (`🔵 EXISTING EXTRA` — in UniHR, absent from sample files)

**Student / Institute Extra Capabilities:**
- `Student.code` auto-sequence (`STU-0001`), `Student.qualification` field (`prisma/schema.prisma:658,662`).
- Structured `Course` (duration, decimal `fee`), `Batch` (capacity, dates, status), and `StudentEnrollment` (`src/app/(app)/institute/courses/`).
- `FeePayment` ledger & `DocumentSequence` receipts (payments, refunds, cheque clear/bounce, void with mandatory reason, CSV export at `src/app/api/export/[type]/route.ts`).
- `Assessment` & `AssessmentResult` scoring per batch (`src/app/(app)/institute/assessments/`).
- `Placement.salary` (`Decimal(12,2)`) CTC tracking & placement rate KPIs (`src/app/(app)/institute/placements/page.tsx`).
- `Document` API support for `ownerType='STUDENT'` (`src/app/api/documents/route.ts:69-85`), though no Student Document upload UI exists on `/institute/students`.
- `GET /api/export/students` CSV export (`src/app/api/export/[type]/route.ts:148-207`).

**Employee / HRMS Extra Capabilities:**
- Multi-company tenancy (`EmployeeCompanyAssignment` vs `UserCompanyScope`) & cross-company shared employee model (`src/app/api/employees/route.ts`).
- `DailyWorkReport` & `WorkReportComment` (EOD work monitoring & manager review).
- `PerformanceReview` & `KPI` tracking (`/performance`).
- `CompanyMailAccount` & `CompanyMailMessage` Zoho OAuth metadata sync (`/company-mail`).
- `SalaryStructure` / `SalaryComponent` / `EmployeeSalaryRevision` / `PayrollAdjustment` / `LatePunchQueue` / `AttendanceRegularisation` / `Holiday` / `CalendarOverride` / `LeaveAccrualRun` & `LeaveAccrualLedger`.
- `FullAndFinalCase` & `FullAndFinalLineItem` financial settlement calculator (`src/lib/settlement/`).
- `AuditLog` append-only event auditing & `EmployeeQuickProfile` dialog (`src/app/api/employees/[id]/quick-profile/route.ts`).

---

## 3. Student Requirements Comparison Matrix

*(22 confirmed requirements from `Candidate Placement Recod.xlsx`, `Hyderabad.xlsx`, `Imarticus Students.xlsx`, `Intervew Student List LQ.xlsx`, and Business Rule B2)*

| Field | Source | Existing Location | Status | Expected Format | Missing Layer | Priority |
|---|---|---|---|---|---|---|
| Student Full Name | All 4 student sheets (`Name` / Tab title / `DashBoard!H12`) | `Student.name` (`prisma/schema.prisma:659`); `AddStudentButton`/`EditStudentButton` (`src/app/(app)/institute/students/actions.tsx`); `GET/POST/PATCH /api/students` | ✅ COMPLETE | Text (required, 1–120 chars) | None | P1 |
| Student Mobile / Phone | `Candidate Placement Recod!DashBoard!F14`, `Hyderabad!J`, `Imarticus!F`, `LQ!J` | `Student.phone` (`String?`), `AddStudentButton`/`EditStudentButton`, `studentCreateSchema`/`studentUpdateSchema` (`shortString.nullish()`) | 🟡 PARTIAL | Text preserving leading zeros / `+91` | Strict phone format/leading-zero validation; Excel stored numeric ints | P1 |
| Student Contact Email | `Hyderabad!K`, `Imarticus!G`, `LQ!K` | `Student.email` (`String?`), `AddStudentButton`, `POST/PATCH /api/students`, CSV export | 🟡 PARTIAL | Text (email format) | `EditStudentButton` (`src/app/(app)/institute/students/actions.tsx:140-239`) omits email input so UI cannot edit email after creation | P1 |
| Target Role / Job Profile | `Candidate Placement Recod!A`, `DashBoard!F16`, `Hyderabad!B`, `Imarticus!B`, `LQ!B` | `Placement.role` (`prisma/schema.prisma:823`) only | 🟡 PARTIAL | Text (1–120 chars) | Stored only on final `Placement`; missing on student preference & pre-placement interview records | P1 |
| Candidate Prior Experience | `Candidate Placement Recod!B` (`Experience`: `'3.2+'`, `'4+'`, `'5'`) | None | 🔴 MISSING | Decimal / Text (years or structured range) | Prisma schema, validation, API, UI | P2 |
| Target / Client Company Name | `Candidate Placement Recod!C`, `DashBoard!L14` | `Placement.companyName` (`prisma/schema.prisma:822`) only | 🟡 PARTIAL | Text (1–120 chars) | Stored only after placement; missing on pre-placement interview/referral records | P1 |
| Recruiter Call / Outreach Date | `Candidate Placement Recod` (9-col tabs `D`: `Call Date`) | None | 🔴 MISSING | Date (`YYYY-MM-DD`) | Prisma schema, validation, API, UI | P2 |
| Candidate Interest (`Y/N`) | `Hyderabad!F`, `LQ!R5/F` (`Intrested` / `Y/N`) | None | 🔴 MISSING | Boolean / Enum (`YES`, `NO`, `UNDECIDED`) | Prisma schema, validation, API, UI | P1 |
| Interview Date | `Candidate Placement Recod!D/E`, `DashBoard!L16`, `Hyderabad!C`, `Imarticus!C`, `LQ!C` | None (`Placement.placedAt` is offer/placement date, not interview date) | 🔴 MISSING | Date (`YYYY-MM-DD`) | Prisma schema, validation, API, UI | P1 |
| Interview Time | `Candidate Placement Recod!G`, `Hyderabad!D`, `Imarticus!D`, `LQ!D` | None | 🔴 MISSING | Text / Time (`HH:mm` or timezone-aware DateTime) | Prisma schema, validation, API, UI | P2 |
| Interview Mode | `Hyderabad!E`, `Imarticus!E`, `LQ!E` (`Face`, `Vertiual`) | None | 🔴 MISSING | Enum (`IN_PERSON`, `VIRTUAL`, `PHONE`) | Prisma schema, validation, API, UI | P1 |
| Evaluation Activity Type (`Exam` vs `Interview`) | `Candidate Placement Recod!F` (`Type`: `Exam` / `Interview`) | Internal `Assessment` exists; no external client test vs interview distinction | 🔴 MISSING | Enum (`SCREENING_EXAM`, `INTERVIEW`, `ASSIGNMENT`) | Prisma schema, validation, API, UI | P2 |
| Interview Round Number | `Hyderabad!I`, `LQ!I` (`Round`: `0`, `2`, etc.) | None | 🔴 MISSING | Integer (`>= 1`, normalized from `0`/`1`/`2`) | Prisma schema, validation, API, UI | P1 |
| Interview Attendance / Completion | `LQ!G` (`Interview Done`: `Done` / `Not Attend`) | None | 🔴 MISSING | Enum (`SCHEDULED`, `COMPLETED`, `NO_SHOW`, `RESCHEDULED`, `CANCELLED`) | Prisma schema, validation, API, UI | P1 |
| Interview Pass / Fail Outcome | `Candidate Placement Recod!E/H` (`status P/F`: `P`/`F`), `DashBoard!F18` | None | 🔴 MISSING | Enum (`PENDING`, `PASSED`, `FAILED`, `ON_HOLD`) | Prisma schema, validation, API, UI | P1 |
| Interview / Rejection Reason & Remarks | `Candidate Placement Recod!F/I` (`Reason`), `DashBoard!F20`, `Imarticus!H`, `LQ!L` | None (`Placement` has no notes/reason field) | 🔴 MISSING | Text | Prisma schema, validation, API, UI | P1 |
| Offer Extended / Accepted Flag | `LQ!H` (`offer Y/N`: `Y`/`N`/`-`) | `Placement.status` (`PLACED`, `JOINED`, `WITHDRAWN`) | 🟠 INCORRECT | Enum / Boolean + Offer entity (`OFFERED`, `ACCEPTED`, `DECLINED`, `WITHDRAWN`) | UniHR conflates offer & placement in `Placement`, has no `DECLINED` or `OFFERED` state, and immediately sets `Student.status = 'PLACED'` | P0 |
| 1:Many Interview & Referral History | `Candidate Placement Recod` (up to 7 rows per candidate tab across companies/dates) | `Student.placements` (1:many `Placement` only) | 🔴 MISSING | One-to-many `StudentInterview` / `StudentReferral` child table | No model for multiple client referrals, multiple interview attempts, rounds, or reschedules | P0 |
| Drive Meeting Link / Coordinator Contact | `LQ!A118:B119` (Meet URL + coordinator email) | None | 🔴 MISSING | Text (URL / Email on interview or drive record) | Prisma schema, validation, API, UI | P3 |
| Student Access Boundary (Internal HR-Managed, No Student Login) | Business Rule B2 | `User.role = 'STUDENT'`; `Student.userId` (`prisma/schema.prisma:657`); `GET /api/students` (`src/app/api/students/route.ts:52-75`); `POST /api/placements` (`src/app/api/placements/route.ts:80-89`); `POST /api/students` HR-only (`:107`) vs `PATCH/DELETE` (`:169,199`) | 🟠 INCORRECT | Internal-only `Student` record; no `User` login relation; consistent `HR_ROLES` permissions | Dead/inconsistent self-service artifacts (`Student.userId`, `ROLES.STUDENT` API branch, student notifications, and `POST` vs `PATCH/DELETE` role mismatch between `HR` and `ADMIN_ROLES`) | P0 |
| Student Lifecycle Status Alignment | Business workflow + `LQ` / `Candidate Placement Recod` | `STUDENT_STATUSES`: `ENQUIRY`, `ENROLLED`, `IN_TRAINING`, `TRAINED`, `PLACED`, `DROPPED` (`src/lib/constants.ts:45`) | 🟠 INCORRECT | Enum reflecting training + placement stages without overwriting placement outcome history | Missing `PLACEMENT_ELIGIBLE` / `INTERVIEWING` / `OFFERED` / `JOINED`; `POST /api/placements` blindly forces `Student.status = 'PLACED'` | P0 |
| Candidate Source / External Cohort Distinction | `Imarticus Students.xlsx`, `Hyderabad.xlsx`, `Intervew Student List LQ.xlsx` | `Student` requires `companyId`; batch enrollment is optional (`batchId`) | ⚪ NEEDS CLARIFICATION | Enum (`INTERNAL_YBW`, `IMARTICUS`, `EXTERNAL_DRIVE`, etc.) or `source` Text | Unclear if external placement-drive candidates belong in `Student` (with `source`) or a separate placement-candidate pool | P2 |

---

## 4. Employee Requirements Comparison Matrix

*(45 confirmed requirements from `LeanQuality_HRMS_Employee_Dashboard.xlsx` across `Employee Master`, `Attendance`, `Leave Tracker`, `Payroll`, `Recruitment`, `Assets`, `Training`, `Exit Tracker`, `Dashboard`, and hidden `Lists`)*

| Field | Source | Existing Location | Status | Expected Format | Missing Layer | Priority |
|---|---|---|---|---|---|---|
| Employee ID / Code | `Employee Master!A`, `Dashboard!B17` | `Employee.employeeCode` (`@unique`), `AddEmployeeButton`, `/api/employees`, CSV/QuickProfile | 🟡 PARTIAL | Text (unique, preserves prefix/leading zeros e.g. `EMP-LQS-001`) | Excel treats as `int`; UniHR lacks editability or company-scoped code pattern validation | P1 |
| Structured Name (First / Middle / Last) | `Employee Master!B,C,D`, `Dashboard!B20` | `User.name` (`String`), `AddEmployeeButton`/`EditEmployeeButton` | 🟡 PARTIAL | Separate Text fields or parsed name parts | Stored as single `User.name`; no `firstName`, `middleName`, `lastName` | P2 |
| Preferred Name | `Employee Master!E`, `Dashboard!D20` | None | 🔴 MISSING | Text (optional) | Prisma schema, validation, API, UI | P3 |
| Date of Birth & Calculated Age | `Employee Master!F,G`, `Dashboard!F20,B21` | None | 🔴 MISSING | Date (`YYYY-MM-DD`); Age calculated | Prisma schema, validation, API, UI | P1 |
| Gender | `Employee Master!H`, `Lists!C` | None | 🔴 MISSING | Enum (`FEMALE`, `MALE`, `NON_BINARY`, `PREFER_NOT_TO_SAY`) | Prisma schema, validation, API, UI | P2 |
| Marital Status | `Lists!D` (`Single`, `Married`, `Other`, `Prefer not to say`) | None | 🔴 MISSING | Enum (`SINGLE`, `MARRIED`, `OTHER`, `PREFER_NOT_TO_SAY`) | Prisma schema, validation, API, UI | P3 |
| Blood Group | `Employee Master!AS` (`Blood Group (optional)`) | None | 🔴 MISSING | Text / Enum (optional) | Prisma schema, validation, API, UI | P3 |
| Work Email vs Personal Email | `Employee Master!I,J`, `Dashboard!F21,B22` | `User.email` (single login email) + `CompanyMailAccount.mailboxEmail` (Zoho optional) | 🟡 PARTIAL | 2 Text email fields (`workEmail` / login + `personalEmail`) | No `personalEmail` on `Employee`/`User` | P1 |
| Mobile Number | `Employee Master!K`, `Dashboard!D22` | `User.phone` (`String?`), `AddEmployeeButton`/`EditEmployeeButton`, `/profile` | 🟡 PARTIAL | Text (preserving `+` / leading zeros, unique check in `/api/employees`) | Excel stores as `int`; no normalized E.164 / 10-digit validation in `employeeCreateSchema` | P1 |
| Alternate Phone | `Employee Master!L`, `Dashboard!F22` | None | 🔴 MISSING | Text (optional) | Prisma schema, validation, API, UI | P2 |
| Current Address, City, State, PIN Code | `Employee Master!M,N,O,P`, `Dashboard!B30..B31` | None | 🔴 MISSING | Text (`address`, `city`, `state`) + Text `pinCode` (6 chars, preserve leading zero) | Prisma schema, validation, API, UI | P1 |
| Emergency Contact (Name, Relation, Number) | `Employee Master!Q,R,S`, `Dashboard!D31..B32` | None | 🔴 MISSING | Text (`name`, `relation`, `phone`) / 1:many child table | Prisma schema, validation, API, UI | P1 |
| Date of Joining | `Employee Master!T`, `Dashboard!B24` | `Employee.joinedAt`, `AddEmployeeButton`, `POST /api/employees`, QuickProfile | 🟡 PARTIAL | Date (`YYYY-MM-DD`) | `employeeUpdateSchema` & `EditEmployeeButton` do not support editing `joinedAt` after creation | P2 |
| Employment Type | `Employee Master!U`, `Lists!B` (`Permanent`, `Contract`, `Intern`, `Consultant`, `Temporary`) | None | 🔴 MISSING | Enum (`PERMANENT`, `CONTRACT`, `INTERN`, `CONSULTANT`, `TEMPORARY`) | Prisma schema, validation, API, UI | P1 |
| Employment Status | `Employee Master!V`, `Lists!A` (`Active`, `Probation`, `Notice Period`, `Resigned`, `Terminated`, `On Hold`) | `Employee.status` (`ACTIVE` \| `INACTIVE` only, `prisma/schema.prisma:137`) | 🟠 INCORRECT | Enum (`ACTIVE`, `PROBATION`, `NOTICE_PERIOD`, `RESIGNED`, `TERMINATED`, `ON_HOLD`) | Binary `ACTIVE`/`INACTIVE` cannot represent probation, notice period, resignation, termination, or hold | P0 |
| Department | `Employee Master!W`, `Lists!M`, `Attendance!D`, `Leave!D`, `Payroll!D`, `Training!D`, `Exit!D` | `Department` model (`prisma/schema.prisma:67-75`) & `JobOpening.department` | 🟡 PARTIAL | Foreign key (`Employee.departmentId` or per-assignment `departmentId`) | `Department` table is orphaned: no FK on `Employee`/`EmployeeCompanyAssignment`, no `/api/departments` or UI | P1 |
| Designation | `Employee Master!X`, `Dashboard!D25` | `Employee.designation` & `EmployeeCompanyAssignment.designation` | ✅ COMPLETE | Text (required, 1–120 chars) | Note: UI edits global `Employee.designation` (assignment-level designation API exists in `/api/assignments`) | P2 |
| Location / Branch | `Employee Master!Y`, `Dashboard!F25` | None | 🔴 MISSING | Text / Branch lookup | Prisma schema, validation, API, UI | P2 |
| Work Mode | `Employee Master!Z`, `Lists!N`, `Attendance!M` (`Office`, `Hybrid`, `Remote`, `Field`) | `Attendance.status = WFH` only | 🔴 MISSING | Enum (`OFFICE`, `HYBRID`, `REMOTE`, `FIELD`) | Prisma schema, validation, API, UI (employee default + attendance override) | P2 |
| Reporting Manager & Manager Code | `Employee Master!AA,AB`, `Dashboard!D26,F26` | `Employee.managerId` (`Employee` self-relation), `AddEmployeeButton`, QuickProfile | 🟡 PARTIAL | Foreign key (`managerId`) | `EditEmployeeButton` (`src/app/(app)/employees/actions.tsx`) lacks `managerId` dropdown even though `PATCH /api/employees` supports it | P1 |
| Shift / Work Schedule | `Employee Master!AC`, `Attendance!E,F,I` | `Shift`, `EmployeeShiftAssignment`, `/settings/shifts`, `/api/shifts`, `/api/shift-assignments` | ✅ COMPLETE | Foreign key + effective date range | None | P1 |
| Probation End Date & Confirmation Date | `Employee Master!AD,AE`, `Dashboard!D27,F27` | None | 🔴 MISSING | Date (`YYYY-MM-DD`, optional) | Prisma schema, validation, API, UI | P2 |
| Date of Resignation & Last Working Day | `Employee Master!AF,AG`, `Exit Tracker!E,H,I,J` | `Employee.exitDate` & `FullAndFinalCase.exitDate` | 🟡 PARTIAL | Dates (`resignationDate`, `proposedLwd`, `approvedLwd`, `exitDate`) | No `resignationDate` or proposed/approved LWD workflow; `Employee.exitDate` only set via F&F settlement | P1 |
| Notice Period (Days) | `Employee Master!AH`, `Exit Tracker!G` | None | 🔴 MISSING | Integer (`>= 0`) | Prisma schema, validation, API, UI | P2 |
| PAN (Restricted) | `Employee Master!AI` | Redacted in `src/lib/log-safe.ts:14` only | 🔴 MISSING | Text (10-char PAN regex, masked display, restricted access) | Prisma schema (`StatutoryProfile`/`Employee`), validation, API, UI | P1 |
| UAN (PF) | `Employee Master!AJ` | None (`StatutoryProfile.pfApplicable` boolean only) | 🔴 MISSING | Text (12-digit string preserving leading zeros) | Prisma schema, validation, API, UI | P1 |
| ESIC IP Number | `Employee Master!AK` | None (`StatutoryProfile.esiApplicable` boolean only) | 🔴 MISSING | Text (17-digit / IP string preserving leading zeros) | Prisma schema, validation, API, UI | P1 |
| Bank Account Details (Bank Name, Holder, Last 4 Digits, IFSC) | `Employee Master!AL,AM,AN,AO` | None (`Payroll`/`PayrollRun` record payout mode/ref only) | 🔴 MISSING | Text (`bankName`, `accountHolder`, `accountLast4` or encrypted A/C, `ifsc` 11-char regex) | Prisma schema, validation, API, UI | P1 |
| Highest Qualification | `Employee Master!AP`, `Dashboard!B34` | None | 🔴 MISSING | Text (optional) | Prisma schema, validation, API, UI | P2 |
| Previous Employer & Total Experience | `Employee Master!AQ,AR`, `Dashboard!D34,F34` | None | 🔴 MISSING | Text (`previousEmployer`) + Decimal (`totalExperienceYears`) | Prisma schema, validation, API, UI | P2 |
| Employee Photo / Document Repository | `Employee Master!AT`, `Dashboard!B37` | `Document` (`ownerType='EMPLOYEE'`), `EmployeeDocumentsPanel`, `/api/documents/*` | ✅ COMPLETE | Document reference (`fileKey`, `mime`, `size`) | None | P1 |
| Onboarding Document & Verification Checklist | `Employee Master!AU..AZ` (`Offer Letter`, `Appointment Letter`, `ID Proof`, `Address Proof`, `Education`, `Background Check`) | `Document.type` (`CONTRACT`, `POLICY`, `ID_PROOF`, `RESUME`, `PAYSLIP`, `AUDIT_REPORT`, `OTHER`) | 🟡 PARTIAL | Enum (`YES`/`NO`/`N_A`) + specific `Document.type` variants | Missing verification status tracking & dedicated `OFFER_LETTER`, `APPOINTMENT_LETTER`, `ADDRESS_PROOF`, `EDUCATION_VERIFIED`, `BGV` checklist fields | P2 |
| Employee Master Notes | `Employee Master!BA`, `Dashboard!D37` | None | 🔴 MISSING | Text (optional) | Prisma schema, validation, API, UI | P3 |
| Daily Attendance Punches, Hours, OT, Late, Approval | `Attendance!A..C,E..L,N..P` | `Attendance`, `AttendanceRegularisation`, `LatePunchQueue`, `/attendance`, `/api/attendance/*` | ✅ COMPLETE | Date, DateTime, Integer mins, Enum (`PRESENT`, `LATE`, `HALF_DAY`, `ABSENT`, `LEAVE`, `WFH`, `HOLIDAY`, `WEEK_OFF`, `LOP`) | None | P0 |
| Leave Request & Approval Workflow | `Leave Tracker!A..C,E..G,J..P` | `LeaveRequest`, `LeaveType`, `LeaveBalance`, `/leaves`, `/leaves/approvals` | ✅ COMPLETE | Dates, Enum (`PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`), Text | None | P0 |
| Leave Days Precision (`Days Requested` vs `Days Approved`) | `Leave Tracker!H,I` | `LeaveRequest.days` (`Float`, `prisma/schema.prisma:345`) vs `LeaveBalance` (`Decimal(6,2)`) | 🟠 INCORRECT | Decimal(6,2) (`daysRequested`, `daysApproved`) | `LeaveRequest.days` uses `Float` instead of `Decimal(6,2)`; no separate approved-days adjustment | P0 |
| Payroll Earnings, Statutory Deductions, Net Pay, Payment Status | `Payroll!A..C,E..R,U..X` | `PayrollRun`, `PayrollLine`, `SalaryStructure`, `SalaryComponent`, `StatutoryProfile`, `/payroll`, `/api/payroll/*` | 🟡 PARTIAL | Decimal(12,2) / Decimal(14,2), Enum (`DRAFT`, `LOCKED`, `PROCESSED`, `PAID`) | Engine v2 & UI built, but gated off by `ENABLE_PAYROLL`; `Employee` dialog still edits legacy `Employee.baseSalary` rather than `SalaryStructure` | P1 |
| Employer PF & Employer ESI Contributions | `Payroll!S,T` (`Employer PF`, `Employer ESI`) | Computed internally in payroll engine / `componentBreakdown` JSON | 🟡 PARTIAL | Decimal(12,2) | Not stored as first-class columns on `PayrollLine` or exported in payroll CSV | P2 |
| Recruitment Core Pipeline (Job, Candidate, Stage, Notes) | `Recruitment!C..F,J,U` (`Candidate Name`, `Email`, `Phone`, `Position`, `Stage`, `Notes`) | `JobOpening`, `JobApplication`, `/recruitment`, `/api/jobs`, `/api/applications` | ✅ COMPLETE | Text, Enum (`NEW`, `SCREENING`, `INTERVIEW`, `OFFER`, `HIRED`, `REJECTED`) | None | P1 |
| Recruitment Extended Fields (Source, Recruiter, Interview Date/Panel, CTC, Offer/Joining Dates, Hired Employee Link) | `Recruitment!A,B,H,I,K..T,V` + `Lists!I` (`Interview 1/2`, `Assessment`, `Selected`, `Offer Accepted`, `On Hold`) | Missing from `JobApplication` (`prisma/schema.prisma:602-617`) | 🔴 MISSING | Date, Decimal (CTC), Foreign keys (`recruiterId`, `hiredEmployeeId`), Enum stages | Prisma schema, validation, API, UI | P2 |
| Asset Issue / Return / Condition / Serial / Ack Ref | `Assets!A..G,I..P` | `Asset`, `AssetAssignment`, `/assets`, `/api/assets/*` | ✅ COMPLETE | Text, Enum (`AVAILABLE`, `ISSUED`, `UNDER_REPAIR`, `LOST`, `RETIRED`), Condition Enum | None | P1 |
| Asset Expected Return Date | `Assets!H` | None on `AssetAssignment` (`prisma/schema.prisma:1277-1302`) | 🔴 MISSING | Date (`YYYY-MM-DD`, optional) | Prisma schema, validation, API, UI | P3 |
| Employee Training & Compliance Core | `Training!A..C,E..G,J,K,N,O` | `EmployeeTraining`, `/training`, `/api/training/*` | ✅ COMPLETE | Text, Enum (`ASSIGNED`, `IN_PROGRESS`, `COMPLETED`, `WAIVED`), Boolean | None (note: Excel `Planned`/`Cancelled` map to `ASSIGNED`/`WAIVED`) | P2 |
| Training Extended Dates, Duration, Score, Feedback | `Training!H,I,L,M,P` (`Assigned Date`, `Start Date`, `Duration Hours`, `Score`, `Feedback`) | `EmployeeTraining` has `dueDate` & `expiresAt` only | 🟡 PARTIAL | Date, Decimal (`durationHours`), Text (`score`, `feedback`) | Prisma schema, validation, API, UI | P3 |
| Exit & Offboarding Operational Checklist | `Exit Tracker!F,K..S` (`Reason Category`, `Exit Status`, `KT`, `Assets Returned`, `Access Revoked`, `Exit Interview`, `Relieving Letter`, `HR Owner`) | `FullAndFinalCase` tracks financial settlement only | 🔴 MISSING | Enum (`INITIATED`, `IN_PROGRESS`, `CLEARED`, `CLOSED`), Boolean/Checklist flags, Text, FK (`hrOwnerId`) | Prisma schema, validation, API, UI (`FullAndFinalCase` handles money only) | P1 |

---

## 5. Company-Specific & Business Structure Requirements

Verified company records (`scripts/seed-minimal-dev.ts:51-67`, `prisma/seed.ts:68-70`):

| Code | Verified Legal Name | `Company.type` | Employee Scope | Student / Institute Scope |
|---|---|---|---|---|
| `LQS` | `LeanQuality Solutions India Pvt. Ltd.` | `NORMAL` | Yes | **None** |
| `LKE` | `Lean K (KEI) Services (I) Pvt. Ltd.` | `NORMAL` | Yes | **None** |
| `YBW` | `Ybroworlld Placement Institute` | `INSTITUTE` | Yes (Trainers, Counselors, Admin staff) | **Yes** (`Student`, `Course`, `Batch`, `FeePayment`, `Assessment`, `Placement`) |

### Multi-Company & Access Audit Findings (No Code Changed)
1. **Employee Identity vs Company Assignment (`Employee` vs `EmployeeCompanyAssignment` vs `UserCompanyScope`):** Correctly separated in `src/app/api/employees/route.ts` and `src/lib/api-auth.ts`. Partial-scope admins cannot modify global `Employee`/`User` fields of shared employees (`src/app/api/employees/route.ts:255-265`).
2. **Department Scoping Gap:** `Department` is company-scoped (`@@unique([companyId, name])`), yet `Employee` and `EmployeeCompanyAssignment` lack `departmentId`, preventing per-company department reporting across `LQS`, `LKE`, and `YBW`.
3. **Student Access Boundary Inconsistencies (B2):**
   - `src/lib/auth.ts:68-70` blocks `ROLES.STUDENT` sign-in, and `src/lib/page-guard.ts:14-16` redirects `STUDENT` to `/dashboard`.
   - However, legacy self-service artifacts remain: `Student.userId` (`prisma/schema.prisma:657`), `GET /api/students` `if (auth.role === ROLES.STUDENT)` (`src/app/api/students/route.ts:52-75`), `GET /api/documents` `auth.role === ROLES.STUDENT` (`src/app/api/documents/route.ts:73-77,127-129`), `POST /api/placements` writing `Notification` for `student.userId` (`src/app/api/placements/route.ts:80-89`), and `src/app/(app)/profile/page.tsx:33,72,97` rendering `user.student`.
   - Role inconsistency in `/api/students`: `POST` allows `[ROLES.HR]` only (`src/app/api/students/route.ts:107`), while `PATCH` and `DELETE` allow `[ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR]` (`src/app/api/students/route.ts:169,199`). Meanwhile `AddStudentButton` checks `role === ROLES.HR && !!scopeIds?.length` (`src/app/(app)/institute/students/page.tsx:86`), whereas `EditStudentButton` renders for `SUPER_ADMIN` and `COMPANY_ADMIN` too (`:123`).

---

## 6. Placement Workflow Comparison

### Stage-by-Stage Lifecycle Comparison

| Stage | Evidence in Sample Files | Current UniHR Support | Gap |
|---|---|---|---|
| **Enquiry / Lead** | External batches (`Imarticus Students.xlsx`, `Hyderabad.xlsx`, `Intervew Student List LQ.xlsx`) | `STUDENT_STATUS.ENQUIRY` | No `source` / lead channel or external vs enrolled distinction |
| **Registration / Admission** | Candidate list intake (`Name`, `Mobile`, `Email`) | `Student` + `StudentEnrollment` + `FeePayment` | `EditStudentButton` cannot edit `email`; no address/guardian/resume fields in sample docs |
| **Training & Assessment** | Internal institute track (implicit before `Candidate Placement Recod.xlsx`) | `Batch`, `StudentEnrollment`, `Assessment`, `AssessmentResult` | No attendance or trainer assignment on batches; external test (`Type='Exam'`) separated from internal assessments |
| **Placement Eligibility & Interest** | `Intrested` / `Y/N` (`Intervew Student List LQ.xlsx`, `Hyderabad.xlsx`), `Experience` (`Candidate Placement Recod.xlsx`) | **Absent** | No `isPlacementEligible`, `interested`, `experience`, or `preferredRole` |
| **Referral & Outreach** | `Call Date`, `Company Name`, `Job Profile` (`Candidate Placement Recod.xlsx`) | **Absent** | No referral/call log linking student -> client company -> job role |
| **Interview Scheduling & Rounds** | `interview date`, `Time`, `Mode` (`Face`/`Vertiual`), `Type` (`Exam`/`Interview`), `Round` (`0`,`2`), `Interview Done` (`Done`/`Not Attend`) | **Absent** | Entire interview scheduling & multi-round tracking layer missing |
| **Selection / Rejection** | `status P/F` (`P`/`F`), `Reason`, `Remark` | **Absent** | No per-interview pass/fail outcome or feedback reason |
| **Offer** | `offer Y/N` (`Y`/`N`/`-` in `LQ`) | `Placement.status` (`PLACED`, `JOINED`, `WITHDRAWN`) | Missing `OFFERED` / `DECLINED` states; `POST /api/placements` marks student `PLACED` prematurely |
| **Joining & Completion** | Final outcome on `DashBoard` | `Placement` (`PLACED` -> `JOINED` / `WITHDRAWN`) | `PATCH /api/placements` exists in API, but `/institute/placements/page.tsx` has **no Edit/Status update UI** to transition `PLACED` -> `JOINED` or `WITHDRAWN`! |

### Multiplicity (`1:Many`) Findings
The sample workbooks prove a single student routinely has:
- **Multiple referrals & companies** (e.g., `Candidate Placement Recod.xlsx` lists 7 company/interview rows under one candidate tab).
- **Multiple interview attempts, types (`Exam` + `Interview`), and rounds (`Round 1`, `Round 2`)**.
- **Multiple offers / rejections / no-shows** across drives without erasing prior attempts.

UniHR currently models `Student -> Placement` (`1:many`), which only records *final* placements and immediately forces `Student.status = 'PLACED'` inside `POST /api/placements` (`src/app/api/placements/route.ts:79`), overwriting pre-placement status and lacking any interview/referral child model.

---

## 7. Missing Database Relationships

1. **`Student` -> `StudentInterview` (1:Many) [Critical — P0]:** Track each client referral/interview attempt (`companyName`, `jobRole`, `experienceLabel`, `callDate`, `interested`, `interviewDate`, `interviewTime`, `mode`, `activityType` (`EXAM`/`INTERVIEW`), `round`, `attendanceStatus`, `outcome` (`PENDING`/`PASSED`/`FAILED`), `offerStatus` (`NONE`/`OFFERED`/`ACCEPTED`/`DECLINED`), `reason`, `meetingLink`, `remarks`) without overwriting history.
2. **`Placement` -> `StudentInterview` (Optional FK) & Offer Lifecycle [P0]:** Link a confirmed placement/offer back to the originating interview round and prevent `Student.status = 'PLACED'` from triggering on declined/pending offers.
3. **`Employee` / `EmployeeCompanyAssignment` -> `Department` (`departmentId` FK) [P1]:** Connect the existing `Department` model (`prisma/schema.prisma:67`) to employees/assignments.
4. **`Employee` -> `EmployeeProfile` / `EmployeeBankDetail` / `StatutoryProfile` Expansion [P1]:** Store `firstName`, `middleName`, `lastName`, `preferredName`, `dob`, `gender`, `maritalStatus`, `bloodGroup`, `personalEmail`, `alternatePhone`, `currentAddress`, `city`, `state`, `pinCode`, `employmentType`, `workMode`, `branchLocation`, `probationEndDate`, `confirmationDate`, `resignationDate`, `noticePeriodDays`, `highestQualification`, `previousEmployer`, `totalExperienceYears`, `notes`, `pan`, `uan`, `esicNo`, `bankName`, `bankAccountHolder`, `bankAccountLast4`, `ifscCode` (sensitive fields stored safely and masked/scoped on read).
5. **`Employee` -> `EmployeeEmergencyContact` (1:Many or Embedded Fields) [P1]:** `name`, `relation`, `phone`.
6. **`Employee` -> `EmployeeExitChecklist` / `FullAndFinalCase` Extension [P1]:** Operational offboarding (`resignationDate`, `reasonCategory`, `noticePeriodDays`, `proposedLwd`, `approvedLwd`, `exitStatus`, `ktCompleted`, `assetsReturned`, `accessRevoked`, `exitInterviewDone`, `relievingLetterIssued`, `exitInterviewNotes`, `hrOwnerId`).
7. **`JobApplication` -> Interview / Offer / Joining / `Employee` Conversion Link [P2]:** `source`, `recruiterId`, `interviewDate`, `interviewers`, `expectedCtc`, `offeredCtc`, `offerDate`, `expectedJoiningDate`, `actualJoiningDate`, `hiredEmployeeId`, `noticePeriod`, `currentCompany`, `holdOrRejectReason`.

---

## 8. Data Format & Precision Mismatches

| Domain | Source Format Issue | Current Codebase Issue | Risk / Recommended Fix |
|---|---|---|---|
| **Phone / PIN / UAN / ESIC / IDs** | Excel stores `Mobile Number`, `PIN Code`, `Employee ID`, `Emergency Contact Number` as numeric `int`, stripping leading zeros and `+91`. `LQ!J` mixes `int`, `text`, and 11-digit `0...` strings. | `User.phone` and `Student.phone` are `String?`, but lack length/character normalization; `Employee.employeeCode` is `String`. | Always store phone, PIN, UAN, ESIC, PAN, IFSC, and Employee/Student codes as trimmed `Text` (`String`), never integer/float. |
| **Leave Days Precision** | `Leave Tracker!H,I` record requested and approved days. | `LeaveRequest.days` is `Float` (`prisma/schema.prisma:345`), while `LeaveBalance` fields are `Decimal(6,2)`. | Migrate `LeaveRequest.days` (and add `daysRequested`/`daysApproved`) to `Decimal(6,2)` to eliminate IEEE float drift. |
| **Interview Round & Experience** | `Hyderabad`/`LQ` store `Round = 0` for initial/unstarted rounds; `Candidate Placement Recod` stores `Experience = '3.2+'`, `'4+'`, `'5'`. | No model exists yet. | Store `round` as positive `Int` (`>= 1`) with `0` mapped to `1` or pre-interview screening; store candidate `experienceYears` as `Decimal(4,1)` or structured text/range. |
| **Interview Time & Excel Cell Formats** | `Time` stored as mixed Excel time serials and text (`11:00AM`, `11.00 AM`); `LQ` and `Imarticus` apply `h:mm AM/PM` number format to text columns (`Mode`, `Y/N`, `Interview Done`, `offer Y/N`). | N/A | Normalize `interviewTime` (`HH:mm` string or timezone-aware `DateTime`) and validate categorical enums strictly during import/API validation. |
| **Payroll Pay Period & Employer Statutory Columns** | `Payroll!A` uses a single `Pay Period (Month)` column; `S,T` track `Employer PF` & `Employer ESI`. | `PayrollRun` uses `(month Int, year Int)`; `PayrollLine` omits explicit `employerPf` / `employerEsi` columns. | Keep `(month, year)` integers in DB; optionally expose `employerPf`/`employerEsi` columns on `PayrollLine`. |
| **Excel Template Date Formats** | Student sheets use `mm-dd-yy`; `Employee Master` uses `dd-mmm-yyyy`. | UniHR APIs expect ISO `YYYY-MM-DD`. | Enforce `YYYY-MM-DD` API contract with explicit `DD/MM/YYYY` or ISO import parser if Excel import is added later. |

---

## 9. Prioritized Implementation Roadmap (Future Approved Phases)

1. **Phase 1 — Data Integrity & Access Alignment (`P0`):**
   - Remove legacy `STUDENT` self-service remnants (`Student.userId` usage, `GET /api/students` `ROLES.STUDENT` branch, `POST /api/placements` student notification) and align `POST`/`PATCH`/`DELETE /api/students` role guards with owner policy.
   - Migrate `LeaveRequest.days` from `Float` to `Decimal(6,2)` (safe 3-step additive migration).
   - Expand `Employee.status` enum beyond binary `ACTIVE`/`INACTIVE` (`ACTIVE`, `PROBATION`, `NOTICE_PERIOD`, `RESIGNED`, `TERMINATED`, `ON_HOLD`), keeping login `User.isActive` decoupled.
   - Add `StudentInterview` (1:Many) model & decouple `Offer` / `Interview` from `Placement` so `Student.status` does not jump prematurely to `PLACED`; add edit/status UI on `/institute/placements`.
2. **Phase 2 — Core Master Data Completeness (`P1`):**
   - Add `Student` email editing in `EditStudentButton`, phone normalization, and optional Student Document UI (`Document` panel already supported by API).
   - Expand `Employee` profile & edit forms (`dob`, `personalEmail`, `currentAddress`/`city`/`state`/`pinCode`, `emergencyContact*`, `employmentType`, `departmentId` FK + `/settings/departments` UI, editable `managerId` & `joinedAt`).
   - Add restricted `StatutoryProfile` / bank fields (`pan`, `uan`, `esicNo`, `bankName`, `bankAccountHolder`, `bankAccountLast4`, `ifsc`) with RBAC masking (`SUPER_ADMIN`/payroll-authorized only).
   - Add operational Exit & Offboarding checklist (`resignationDate`, `reasonCategory`, `noticePeriodDays`, `proposedLwd`/`approvedLwd`, KT/asset/access/exit-interview/relieving-letter tracking) linked to `FullAndFinalCase`.
3. **Phase 3 — Operational & Reporting Enhancements (`P2`):**
   - Expand `StudentInterview` with `callDate`, `interviewTime`, `activityType` (`EXAM`/`INTERVIEW`), `candidateExperience`, and `source`.
   - Extend `JobApplication` (CTC, offer/joining dates, source, recruiter, hired `Employee` link) and add `Employer PF`/`ESI` summary columns in Payroll.
   - Add `Employee` branch/location, `workMode`, `probationEndDate`/`confirmationDate`, structured name parts, qualification/prior experience, and onboarding document verification checklist.
4. **Phase 4 — Usability & Optional Fields (`P3`):**
   - Add `preferredName`, `bloodGroup`, `notes` on `Employee`, `expectedReturnDate` on `AssetAssignment`, `durationHours`/`score`/`feedback` on `EmployeeTraining`, and meeting link/coordinator metadata on interview drives.

---

## 10. Essential Owner Decisions Required

1. **Student Write Authority (`POST` vs `PATCH/DELETE /api/students`):** Should `SUPER_ADMIN` and `COMPANY_ADMIN` be permitted to register new students (matching `PATCH`/`DELETE`), or should student creation/editing be restricted strictly to `YBW`-scoped `HR` (or `HR_ROLES` with `YBW` scope)?
2. **External Placement Candidates (`Imarticus Students.xlsx`, `Hyderabad.xlsx`, `Intervew Student List LQ.xlsx`):** Should external drive candidates who never enrolled in a `YBW` course be stored in `Student` (with a `source` / `isExternal` attribute and `ENQUIRY`/placement-only status), or in a separate `PlacementCandidate` table?
3. **Student Lifecycle & Multi-Offer Rules:** When a student receives a placement offer (`PLACED`), should `Student.status` transition to `PLACED` only upon `ACCEPTED`/`JOINED`, and can a student with a `WITHDRAWN`/`DECLINED` placement automatically revert to `TRAINED`/`PLACEMENT_ELIGIBLE`?
4. **Employee `ACTIVE` vs Payroll/Login Eligibility:** When `Employee.status` is expanded to `PROBATION`, `NOTICE_PERIOD`, `RESIGNED`, `TERMINATED`, `ON_HOLD`, which statuses remain eligible for attendance, leave accrual, payroll runs, and portal login (`User.isActive`)?
5. **Sensitive Employee Identifiers (`PAN`, `UAN`, `ESIC`, `IFSC`, `Bank A/C`):** Confirm whether full bank account numbers should be omitted (storing only `Bank A/C Last 4 Digits` as `Employee Master!AN` specifies) or stored encrypted, and confirm which roles (`SUPER_ADMIN` only vs `COMPANY_ADMIN` vs `HR`) may view/edit PAN, UAN, ESIC, and bank fields.
6. **Legacy `User.role = 'STUDENT'` & `Student.userId` Cleanup:** Confirm removal of `Student.userId`, `ROLES.STUDENT` API branches, and `profile/page.tsx` student blocks in a future cleanup migration.
