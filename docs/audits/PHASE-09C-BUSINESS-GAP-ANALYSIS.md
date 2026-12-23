# 09C | LEAN CUBE business requirements gap analysis

Baseline main bbda4f2 · 20 December 2026 · read-only product review

**Recommendation:** close the fee authorization and refund gaps before live institute finance. Keep the approved Employees-first full redesign. Do not activate payroll, send notifications or import sample files. This audit delivers a backlog, not fixes or production approval.

Use [09A inventory](PHASE-09A-MASTER-INVENTORY.md) for route and model context, [09B UX evidence](PHASE-09B-FRONTEND-UX-AUDIT.md) for browser observations and [the tracker](../HRMS-TRACKER.md) for sequencing. This review compared the owner decisions in this conversation with the current source and workbook structure. Older field audit findings may predate student registration. Source presence does not prove end-to-end behaviour. No new live transactions, database queries, browser runs or regression suites were needed. Database state and executed test counts below are prior reported checkpoints.

## 1. Decision register and release gates

- LQS and LKE are standard companies. YBW is the institute. Shared policy intent, independently configurable by company. Keep employee membership separate from administration. Company Admin means scoped admin, never all companies. Manager is a reporting relationship only. Preserve the four staff roles. No student authentication or self-service.
- Previous 08B.4G checkpoint reported 36 migrations, zero failures and no company policy versions for the three companies. Verify again before configuration. A SQL default is not an approved effective policy. No synthetic policies, salaries or candidates should be seeded for rollout.
- 08B.4H reported local HTTPS authentication. Local Docker override, proxy and ignore changes remain separate from the merged app. Review and version them separately. Browser trust is an owner decision. Never bypass TLS.
- Keep Institute off in production-mode Docker until finance controls are reviewed. Preserve development feature flags. The existence of a salary or student page is not permission to run payroll or collect money.
- Sample sheets are field examples. An extra column is not a new approved obligation. Do not request secrets or statutory values in chat. Use an approved configuration channel for deployment.

## 2. Business control matrix

Present = source path exists. Partial = useful implementation with missing requirements. Conflict = current behaviour contradicts owner intent. Gap = no complete path found. Held = implementation or release depends on explicit configuration or policy. Each row is a review unit, not a project-completion percentage. Source paths omit src/ unless otherwise indicated. Acceptance tests are proposed.

|ID|Status|Decision and current evidence|Acceptance before closure|
|---|---|---|---|
|F01|Conflict|Only scoped Company Admin and Super Admin may collect or change fee amounts. app/(app)/institute/fees/page.tsx:29–31 uses HR_ROLES and app/api/fees/route.ts:76–84 permits HR POST. 09B saw Record Payment as YBW HR.|Hide collection controls and reject HR writes server-side. Test both admins in scope, other-company denial, employee denial and zero changes on rejection. Keep approved read access.|
|F02|Conflict|No refunds. The page renders RefundButton and api/fees/refund/route.ts:27 allows new refunds. A void is a separate correction mechanism.|Block new refunds for every role including Super Admin. Preserve prior amounts, references, historical net calculations, audit trail and receipt access. Verify direct API and UI. Do not silently remove legitimate void history.|
|F03|Partial|Cheque actions currently allow HR (api/fees/[id]/cheque/route.ts:17). The ordinary PATCH endpoint updates metadata, not evidence of fee amount editing. Void is admin restricted.|Treat cheque transitions that settle funds as collection. Confirm note-only, export and bounced-cheque rights separately. Exercise concurrent settlement and retry without duplicate cash recognition.|
|F04|Partial|Course fees and student/course payments exist. StudentEnrollment links a batch. FeePayment stores movements, not a contracted per-student course price. See api/students/[id]/fees/route.ts and lib/institute/student-fees-view.ts.|Fix the agreed price per enrolment with effective revisions. Changing course defaults must not rewrite existing balances. Two courses and repeat enrolment must remain distinct.|
|F05|Gap|Custom discount with optional reason, manual GST dropdown. No full charge or tax breakdown in FeePayment.|Agree allowed discount units and accounting treatment. Persist gross, discount, taxable base, tax and net using decimal money. Reject excess discounts. Do not infer GST rates.|
|F06|Partial|Full and flexible installments with manual due dates. A note or multiple receipts is not an installment schedule.|Support one or many due lines, partial allocations and overdue balances by company date. Ensure sum due equals agreed net and paid plus outstanding reconciles. Keep reminders manual and optional.|
|F07|Present|Cash, UPI, bank transfer and cheque in lib/constants.ts:91. api/fees/route.ts allocates invoice numbers and writes fee audit.|Test reference uniqueness, retries, pending cheque exclusion, cleared/bounced transitions and tenant ownership for all four methods.|
|F08|Partial|Receipt number exists. A complete PDF and print path was not established in the fees UI.|Both outputs must reconcile to the same immutable receipt. Verify scoped access, reprints, void marking and page breaks.|
|F09|Conflict|Fees page lines 35–68, 96–98,168 computes totals and counts from the latest 300 movements. Export defaults to 365 days.|Use full scoped aggregates and independent paging. State date range. Test 301+ rows, month boundary, pending cheques and historic refunds. No incorrect live amount was demonstrated.|
|S01|Present|lib/institute/student-policy.ts:7–37 scopes HR and Company Admin to active institutes. Super Admin manages institute records. No student login. Student model has no user account relation.|Keep YBW authorization at both UI and API. Deny unrelated company admins, non-institute HR and staff. Never provision credentials for a candidate.|
|S02|Partial|Student, StudentDraft, StudentEducation, StudentSkill, StudentCareerPreference and StudentCertification support registration. 09B confirmed directory, registration and profile. Earlier #54 fixed draft navigation.|Retest manual ID, uniqueness, Super Admin-only audited corrections after submission, archive vs hard delete, multiple qualifications, quick/full entry, draft conflicts, missing information filter, exports and resume with isolated fixtures.|
|S03|Partial|Resume optional at intake. lib/institute/student-documents.ts has readiness logic. api/placements/route.ts:52–81 checks active student then creates a placement without an explicit resume check in this path.|Require valid resume before placement-ready/referral or final direct entry. Test missing and subsequently removed documents. Preserve incomplete intake drafts.|
|S04|Conflict|Creating a Placement sets student status PLACED immediately (api/placements/route.ts:78–81). The approved workflow distinguishes offer, acceptance, joining and successful placement.|Only a confirmed joining may count as success. Record dates and actor. A rejected offer must not close other applications. Preserve legacy outcomes pending review.|
|S05|Gap|No complete external candidate, referral or unlimited interview history path in the institute Placement model. JobApplication covers internal hiring.|Use shared contact details with separate institute enrolment and external candidate contexts. Multiple referrals per candidate, multiple interview rounds per referral. No automatic merge by phone or email.|
|S06|Conflict|institute/placements/page.tsx:32–45,59,100 uses at most 200 rows for total and average. assessments/page.tsx:20,48 counts up to 100.|Test 201 placements and 101 assessments. Count all scoped outcomes or label a recent subset. Define salary currency and period before averaging.|
|E01|Partial|User, Employee, EmployeeCompanyAssignment, shifts, reporting manager and quick profile exist. No dedicated employee detail route. Employee list loads all rows (employees/page.tsx:68–85).|Server-filtered and paged directory, independent manager search, scoped detail route, mobile list, stable Back navigation and salary masking for HR.|
|E02|Gap|Structured personal details, education and prior employment exceed current Employee fields. See the 53-column map below.|Separate shared identity from assignment details. Repeated education and work records must be editable without leaking other-company salary or documents.|
|E03|Partial|Document storage and employee authorization exist. No complete appointment, verification and exit evidence checklist. FullAndFinalCase is a financial record.|Document metadata, verifier, status and dates. Verify access after transfer and exit. Separate access revocation from settlement payment.|
|A01|Conflict|Office minimum 4 hours for a half day. lib/attendance/classify.ts:117–142 defaults to half scheduled minutes and classifies work BELOW that threshold as HALF_DAY after checkout. Gross elapsed time is used.|Define the full-day boundary and break treatment. Test 239, 240 and 241 minutes plus overnight, missing punch and holiday. Do not implement by changing the threshold constant alone.|
|A02|Partial|Late minutes and shift grace are tracked. No complete three-late-marks-to-half-day deduction workflow found. LatePunchQueue concerns delayed punch handling.|Define counting window, reset and reversals. Test 2/3/6 marks and corrected punches. No double charge with half-day, absence or LOP. Permission hours remain unspecified.|
|A03|Partial|Company holidays and weekly offs exist. api/leaves/route.ts:45 calculates inclusive date difference. Configurable weekend and sandwich rules were not established.|Agree enclosing absence types and one-sided holidays. Preview and debit the same eligible dates. Test Friday–Monday, mixed types, holidays, partial days and year boundaries.|
|A04|Present|api/leaves/[id]/route.ts:20–68 restricts review to admins and rejects self-review.|Retain scoped Company Admin and Super Admin approval. Test shared staff and ensure an assignment in another company never alone authorizes a leave type outside scope.|
|A05|Gap|Employee own cancellation within two hours plus same-day attendance reconciliation. Existing review PATCH is admin-only and rejects own records.|Resolve time anchor. Validate own request, punch evidence, timezone and lock. Restore balance once on concurrent retries, log corrections and route locked periods for review.|
|A06|Gap|No probation leave entitlement approved. Employee lacks a probation end/confirmation policy pair.|Define probation dates and unknown legacy status. Test joining day, confirmation boundary, extension and requests spanning both states.|
|A07|Partial|One per month and six per year requested. LeaveAccrualRule and lib/leave/accrual.ts:162,216–262 support frequency and cap. No proof both limits run together.|Separate entitlement from rollover. Confirm leave types, year and expiry. Test monthly repeats, year close, pro-rating and carry cap without duplicated credits.|
|A08|Partial|Encashment approved. Settlement supports an encashment line. No complete ordinary encashment workflow established.|Confirm payable basis, trigger, eligible balance and limits. Require authorization, atomic ledger debit and one payroll credit.|
|P01|Held|CompanyPayRule and CompanyPayRuleVersion exist. BASIC/30 LOP, no OT, month-end cutoff and seven-day regularisation with lock are approved across all companies. Readiness previously unconfigured.|Preview each company independently. Confirm 28/29/30/31-day months, no double LOP, no OT credit and denial on locked periods before authorizing policy creation.|
|P02|Present|Salary structures, draft proposals, independent approval, templates, history and scoped SalaryZone exist. See api/salary-structures, lib/payroll/salary-zone.ts and 09B.|Keep own approved effective only, masking, future exclusion, separate admin view, payslip PDF/print and authorized exports. A blank dev profile is not a verified populated payslip.|
|P03|Held|SalaryNotificationDelivery and job endpoint merged in #54. lib/payroll/salary-zone-notifications.ts excludes initial setups and filters approved revisions.|Keep secret and rollout date unset until approval. Recheck retries, downtime, no historic flood, no amount disclosure and per-company local day.|
|P04|Held|StatutoryProfile, lib/payroll/statutory-config.ts and readiness checks exist. CA approval was reported, exact approved configuration not supplied for this audit.|Obtain dated approved PF, ESI, PT, TDS inputs through secure configuration. Reconcile employer/employee portions and annual CTC against CA examples before activation.|
|P05|Held|Operational payroll and settlement remain gated. Prior calculations and locks do not constitute reconciliation sign-off.|Simulate hires, exits, revisions, no OT, unpaid leave, locked corrections, rounding and settlement overlap on isolated data. Require explicit owner activation.|

## 3. Employee workbook reconciliation

Source Employee Dashboard workbook, Employee Master row 3, A:BA. Each source position appears once. Derived fields should not be duplicated. Existing evidence from prisma/schema.prisma User, Employee, EmployeeCompanyAssignment, Shift, EmployeeShiftAssignment, Document, FullAndFinalCase, StatutoryProfile and src/app/api/employees/route.ts. These are design recommendations for review, not a migration specification.

|Columns|Source field group|Current mapping and action|
|---|---|---|
|A|Employee ID|Reuse Employee.employeeCode. Preserve leading zeroes. Separate from database ID.|
|B–E|First, middle, last, preferred names|User.name is one display name. Allow optional parts and single names. Never infer legal parts by splitting existing text.|
|F–H|Birth date, age, gender|No employee equivalents confirmed. Date only. Derive age as of display date. Confirm optionality.|
|I–L|Personal and work email, mobile, alternate phone|User.email is sign-in identity and User.phone a contact. Keep account changes distinct from HR contact edits. Use text phones.|
|M–P|Address, city, state, PIN|New structured address. Preserve postal codes as text.|
|Q–S|Emergency name, relationship and phone|Restricted contact group. Confirm staff visibility and edit rights.|
|T–V|Joining, type and status|joinedAt and status exist. Add employment type if approved. Clarify differences between a group joining date and assignment dates.|
|W–Z|Department, designation, location and work mode|Reuse assignment designation. Define employee department link, branch and mode per employer. Do not infer department from a vacancy.|
|AA–AC|Manager name, manager employee ID and schedule|Derive name and code via managerId. Reuse shift assignment. Resolve shared employee manager scope and prevent cycles.|
|AD–AE|Probation end and confirmation|Missing structured dates. Needed before leave enforcement. Keep confirmation evidence and extension history.|
|AF–AH|Resignation, last working day, notice days|exitDate exists. Distinguish proposed, approved and actual end dates. Keep employment closure separate from final payment.|
|AI–AO|PAN, UAN, ESIC, bank, holder, account last four, IFSC|Restricted proposal only. Statutory eligibility flags are not identity numbers. Do not collect a full account number from a last-four requirement. Keep out of directory, general export, logs and search. Approve permissions and storage before build.|
|AP–AR|Highest qualification, previous employer, years of experience|Store repeatable education and work history. Derive summary without double-counting overlaps.|
|AS|Optional blood group|Defer unless a defined operational need and restricted access are approved.|
|AT–AV|Photo/document reference, offer and appointment letters|Use authorized document routes and private references. Avoid public folder links. Confirm employee photo optionality separately.|
|AW–AZ|ID, address, education and background verification|Track verification outcome, reviewer and date separately from uploaded evidence.|
|BA|Notes|Restricted HR notes with change history. Do not expose through self-service by default.|

### Seven other operational sheets, row 3

|Worksheet|Header count|Reuse and unresolved scope|
|---|---:|---|
|Attendance|16|Attendance punches, shift, late minutes and status exist. Check break deduction, actual location and approving actor. OT reference is not permission to pay OT.|
|Leave Tracker|16|LeaveRequest stores dates, days, reviewer, comment and review time. Separate requested vs approved units if partial approvals are required. Derive leave year from confirmed calendar.|
|Payroll|24|PayrollLine, run and component breakdown cover the calculation base. Verify employer contributions, payment reference, period and CTC against approved examples.|
|Recruitment|22|JobOpening and JobApplication support vacancy, contact and status. Map recruiter, interviewers, offers, CTC, joining and linked employee separately from student placements.|
|Assets|16|Asset and AssetAssignment cover tag, model, condition, issuer, return and acknowledgement. Verify expected return date, document link and exit clearance.|
|Training|16|EmployeeTraining stores course, provider, due/completion, certificate and mandatory flag. Verify assignment/start date, duration, score and feedback.|
|Exit Tracker|19|FullAndFinalCase covers financial settlement. Add HR clearance only after deciding notice, handover, asset closure, access revocation, exit interview, owner and relieving letter workflow.|

Start Here, Lists and Dashboard are instructions, choices and summaries, not extra record types. No employee data imported.

## 4. Placement source mapping

The four interview workbooks supplement the employee workbook. Only structural observations are retained. No candidate names, phone values, sheet identifiers containing personal names or data rows reproduced.

- Candidate Placement Recod, row 4 of candidate tabs. Job profile, experience, company, interview date, outcome and reason. Some variants include call date, type and time. Store optional call events separately from interview rounds.
- Imarticus Students, row 1. Name, position, date, time, mode, mobile, email and remark. Keep phone as text and normalize mode through a controlled list.
- Intervew Student List LQ, row 6. Separates interest, interview attendance, round, offer and remarks. Confirm the ambiguous Y/N meaning before mapping. Offer flag is not acceptance.
- Hyderabad has no established header. Prior field audit suggests interest, round, contact and scheduling columns. Treat mapping as provisional. No automatic import or inference from row one.

### Target state transitions

Enquiry → registration → admission → training → assessment → placement ready. Then track each employer referral separately. A referral may include unlimited interview events, then selected or rejected, offer received, accepted or declined, joined and successfully placed. Rejection and decline affect the referral, not global eligibility. Preserve timestamps, company ownership, recruiter, mode, timezone and outcome reason. External candidates may use common contact and interview data without becoming students or receiving login credentials. Do not assume a direct placement establishes all intermediate stages.

## 5. Clarifications to collect only when needed

|When|Decision still needed|Approved baseline stays fixed|
|---|---|---|
|Before fee write changes|Can HR edit notes, export reports or record bounced cheques? Is void limited to correction with reason?|No HR collection or fee changes. No new refunds.|
|Before fee schedules|Fixed discount, percentage or both? Which manual GST options and rounding rules? How to allocate partial payments?|Optional discount reason, flexible installments, manual due dates and separate course fees.|
|Before employee build|Which details are mandatory at creation, who can edit restricted groups, and is reporting manager global or per assignment?|No new Manager role. Keep existing IDs and records.|
|Before attendance calculation|Late-mark reset period, grace exceptions, duration below four hours, break treatment and full-day threshold?|Three marks equal half-day. Four hours is the minimum for a half-day. No OT.|
|Before cancellation|Two hours after application, shift start or another event? Is a completed punch pair required for same-day return? Who reviews exceptions?|Own cancellation allowed, preserve attendance and locked payroll.|
|Before accrual|Does one per month mean accrual or rollover? Which leave types, year boundary, sandwich scenarios and encashment basis?|Six annual cap, sandwich enabled, probation restriction and encashment approved.|
|Before statutory sign-off|Which dated CA configuration and test examples apply to each company?|Do not substitute estimated settings or enable payroll.|

## 6. Recommended sequencing and evidence

1. **Narrow finance safeguard first, pending owner go-ahead.** F01–F02 and bounded summaries F09/S06. Keep existing receipts and prior refunds. Check F03 separately. This is a proposed exception to sequence, not an approved change to the roadmap.
2. **First full redesign remains Employees.** Start E01 with scoped pagination and dedicated view, then E02 and E03. Resolve probation inputs before leave rules. Keep student directory patterns and the current rail.
3. **Attendance and leave.** Implement time and balance rules against fixtures first. Pair each policy with UI preview, API enforcement and immutable or auditable correction history.
4. **YBW finance and placement.** Complete per-course plans and receipts. Then referral history and joining. Keep external candidates separate.
5. **Payroll.** Configure and simulate in isolation. Keep production activation separate. Address 09B accessibility issues within the owning screen or a small shared change.
6. **Remaining surfaces.** See 09B for all 42 routes, especially 320px salary directory, zoom cap, keyboard navigation and brand cleanup. Defer historical redesign, production uploads and Lighthouse to owner-approved stages.

Candidate regression entry points from the repository, not tests executed in this audit:
- Finance: tests/integration/batch3b1-fee-ledger.test.ts, authz-matrix and api-contract. Review test expectations alongside new role rules. Preserve historical transaction reads.
- Employees: tests/integration/employee-quick-profile.test.ts, employee-documents-scope.test.ts and employee-document-download.test.ts. Add pagination, sensitive DTO exclusion, self vs admin and shared assignment checks.
- Time: tests/lib/attendance/classify.test.ts, tests/app/api/leaves-race.test.ts, tests/integration/leave-accrual-concurrency.test.ts and payroll-leave-integrity-phase08b1.test.ts.
- Institute: e2e/student-registration-phase02b.spec.ts and existing student directory/profile suites. Add referral, resume and terminal stage transitions.
- Payroll: tests/integration/payroll-readiness-phase08b4b.test.ts and salary-zone-phase08b4d4c.test.ts. Exercise only isolated fixtures.

**Handoff:** 09C is complete as an evidence and decision review. No release sign-off or feature implementation is implied. The historic 09A checklist totals should not be used as a completion percentage. Update the tracker as each acceptance test is actually demonstrated.
