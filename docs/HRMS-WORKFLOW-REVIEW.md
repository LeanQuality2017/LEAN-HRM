# UniHR End-to-End Workflow Review

## Summary

We reviewed **25** HR and institute processes across the entire application, tracing each one from the first screen a staff member opens to the final record saved behind the scenes.

- **Healthy:** 3 processes
- **Needs attention:** 13 processes
- **Broken:** 9 processes
- **Could not check:** 0 processes (all processes were traced in the application's rules; live screen clicks with real data could not be run because this review was strictly read-only)

---

## Process-by-Process Findings

### 1. Signing In
- **What it is for:** Letting staff and students sign in safely with their email and password.
- **How it behaves today:** Works reliably for active users, locks out repeated wrong guesses, and blocks deactivated staff immediately.
- **Verdict:** Healthy
- **Explanation:** A staff member types their email and password on the sign-in screen and clicks Sign in, and the system checks that their account is active and their password matches before sending top administrators to the Companies screen and everyone else to the Dashboard. If someone enters the wrong password five times within fifteen minutes, the system locks them out and shows a clear message on screen, and if an administrator deactivates a staff member, their access stops right away on every screen and action even if they were already signed in. One small limitation is that the five-attempt lock is kept in each server's own memory, so if multiple servers run side by side, each server counts attempts separately.

### 2. Forgot Password and Password Reset
- **What it is for:** Letting a locked-out staff member request a reset link by email and set a new password.
- **How it behaves today:** Cannot be reached by anyone who is signed out, and email delivery is turned off by default.
- **Verdict:** Broken
- **Explanation:** When a signed-out staff member clicks "Forgot password?" on the sign-in screen, or opens a password-reset link from their email while signed out, the system's front door blocks them and bounces them straight back to the sign-in screen because only the sign-in and offline screens are open to visitors. Even if someone could reach the form, password-reset emails are only saved to an internal log unless email sending is turned on, and repeated requests for a real staff member's email are not slowed down by the attempt limiter.

### 3. Profile Update and Changing Your Own Password
- **What it is for:** Letting a signed-in person update their name and phone number or change their own password.
- **How it behaves today:** Updates profile details and changes passwords properly, with minor screen rough edges.
- **Verdict:** Needs attention
- **Explanation:** From the Profile screen, a staff member can edit their name and phone number or type their current password and a new password to change it, after which the system saves the change, records it in the activity history, and signs them out. However, the password box on screen only checks that the new password is at least eight characters long while the system behind it also requires at least one letter and one number, so typing eight letters fails after clicking save with a server message; also, if the internet connection drops mid-save, the spinning button can stay stuck until the page is refreshed.

### 4. Admin Resetting Another Staff Member's Password
- **What it is for:** Letting an administrator reset a password for a staff member who cannot sign in.
- **How it is for / How it behaves today:** There is no screen or button anywhere in the application to do this.
- **Verdict:** Broken
- **Explanation:** Behind the scenes there is a rule meant to let an administrator reset another user's password, including unfinished rules written for company administrators, but there is no button, form, or link anywhere on screen that uses it. Because of that, company administrators cannot reset passwords through this process at all, and even top administrators have no screen for it.

### 5. Home Dashboard
- **What it is for:** Giving each person an overview of their own company counts, tasks, alerts, and recent updates as soon as they sign in.
- **How it behaves today:** Shows the right information for each role and keeps each company's numbers separated.
- **Verdict:** Healthy
- **Explanation:** When a person lands on the Dashboard, the system checks their live account and role and loads only what belongs to them: students see their own fees, assessments, and alerts; employees see their own leave requests, work reports, latest paid payslip (when payroll is turned on), and goals; managers see their direct team's numbers; company administrators and HR see only the companies they are authorized to manage; and top administrators see the full group. Money figures shown on the Dashboard are formatted safely without rounding errors.

### 6. Notifications (Bell Icon and Alerts)
- **What it is for:** Alerting staff and students when leaves, work reports, payslips, reviews, fees, placements, or announcements happen.
- **How it behaves today:** Alerts are created and shown, but clicking them does not open the item and failures are silent.
- **Verdict:** Needs attention
- **Explanation:** The bell icon at the top of the screen shows the total number of unread alerts and sends the user to the Notifications section on the Dashboard, where the newest ten alerts appear with a "Mark all read" button. However, clicking an alert does nothing even though the system saves a destination link for it, the top bell counts all unread alerts while the Dashboard card only counts unread items among the newest ten, and clicking "Mark all read" does not lock the button against double-clicks or show any error message if saving fails.

### 7. Company Setup and Enabling or Disabling a Company
- **What it is for:** Creating a new company in the group and turning companies active or inactive.
- **How it behaves today:** Creating a company works cleanly, but toggling a company on or off hides errors and skips the activity log.
- **Verdict:** Needs attention
- **Explanation:** A top administrator opens the Companies screen, fills in the new company's name, short code, type, and optional first company administrator, and the system creates the company along with two starter leave types and records the creation in the activity history. When disabling or re-enabling an existing company from the table, however, the button never checks whether the save actually succeeded and always pops up a green success message, and the change is not recorded in the activity history.

### 8. Deleting a Company
- **What it is for:** Permanently removing a company that is no longer needed, without harming staff shared with other companies.
- **How it behaves today:** Strongly guarded and cleans up company records, but leaves behind orphaned document entries.
- **Verdict:** Needs attention
- **Explanation:** A top administrator clicks delete on a company and must re-enter their email, password, and the exact company name before the system proceeds, while the three main companies are protected from deletion altogether. Behind the scenes, the system removes the company's own records and unlinks staff who also work for other companies so their shared accounts stay intact, though any uploaded document entries tied to that company are left behind as leftover records.

### 9. Company Work Shifts and Public Holidays
- **What it is for:** Setting up each company's shift timings and yearly public holiday calendar.
- **How it behaves today:** Rules exist behind the scenes, but there are no screens to manage shifts or holidays.
- **Verdict:** Broken
- **Explanation:** Although attendance and payroll rely on company shifts and public holidays to decide who is late, absent, or off, there is no screen anywhere in the application where HR or administrators can view, add, edit, or delete shifts or public holidays. Behind the scenes, the saving and locking rules are well protected, but without any screens, staff cannot manage them through the website.

### 10. Company Calendar Overrides (Extra Working Days or Special Off Days)
- **What it is for:** Marking a specific date as an extra working day or a special holiday for one company.
- **How it behaves today:** Adding and removing overrides works for top administrators, but viewing overrides lacks a company check.
- **Verdict:** Needs attention
- **Explanation:** On a company's detail screen, a top administrator can add or remove a special working day or off day for a chosen date, and the system blocks changes if payroll for that month is already processed. However, the behind-the-scenes step that loads the list of calendar overrides only checks that the caller is a signed-in staff member and never checks whether they belong to that company, meaning someone from one company could view another company's special calendar dates.

### 11. Adding and Editing Staff Members
- **What it is for:** Onboarding new employees, setting their login role, manager, companies, and salary, and updating their profile later.
- **How it behaves today:** Several broken links between the screen and the saving rules stop common onboarding actions from working.
- **Verdict:** Broken
- **Explanation:** When HR or an administrator opens the Add Employee popup, choosing "None" as the manager sends the word "none" instead of leaving it blank, which causes the save to fail; similarly, picking the HR or Company Admin role fails every time because the form has no box to choose which companies they will administer. The role dropdown also displays roles the user is not permitted to assign, which then fail when submitted, and salary amounts are converted using plain numbers in the background rather than exact currency handling.

### 12. Moving Staff Between Companies and Creating Login Accounts
- **What it is for:** Assigning existing staff to additional companies and provisioning login accounts from a company's detail screen.
- **How it behaves today:** Creating a login account from the company screen fails for Company Administrators, and unassigning can strand an employee.
- **Verdict:** Broken
- **Explanation:** On a company's detail page, Company Administrators are shown a "Provision User" button to create a new staff login account, but clicking it always fails with a permission error because the system behind the scenes only allows the top administrator to run it. In addition, when removing a staff member from a company, the system promotes another company to primary if needed, but does not stop an administrator from removing the staff member's very last company—leaving that employee invisible to company-scoped administrators.

### 13. Staff Documents
- **What it is for:** Uploading, viewing, and tracking expiry dates for staff and student documents.
- **How it behaves today:** No screen exists in the application, and the upload step saves records too early.
- **Verdict:** Broken
- **Explanation:** There is no screen or button anywhere in the website for staff, students, or HR to upload documents, view uploaded files, or check expiring documents. Even behind the scenes, the upload process creates the document record before the file actually finishes uploading to cloud storage, with no follow-up confirmation step, so a cancelled or failed upload leaves behind a broken entry pointing to a missing file.

### 14. Daily Attendance, Biometric Sync, Late Punches, and Regularisation
- **What it is for:** Recording daily check-ins and check-outs from the web or biometric machines, resolving late punches after payroll locks, and regularising missed punches.
- **How it behaves today:** Core attendance and biometric sync work, but regularisation has no screen and late punches have several bugs.
- **Verdict:** Needs attention
- **Explanation:** Employees can view their today's check-in and check-out times on the Attendance screen, while managers and above can punch in or out on screen and biometric devices sync punches automatically, placing punches for locked payroll months into a Late Punches Queue where HR can approve or reject credit for the next month. However, there is no screen for staff to submit or approve attendance regularisation requests; approving a regularisation behind the scenes ignores weekly off days; biometric punches sent to the late-punch queue are not counted in the sync summary; approved late punches keep showing a red badge until payroll runs; double-clicking an approval on a late punch or regularisation can create duplicate credits; and the attendance screen can miss today's record when server and company clocks differ.

### 15. Leave Application, Leave Balances, and Manager Approval
- **What it is for:** Letting staff check their leave balances, apply for leave, and have managers or HR approve or reject requests.
- **How it behaves today:** Leave requests and approvals protect balances and prevent double-approving, with edge-case date and setup gaps.
- **Verdict:** Needs attention
- **Explanation:** Staff pick a leave type, start date, end date, and reason on the Leaves screen, and managers or HR approve or reject from the Approvals screen, with the system safely blocking self-approval, double-clicking, and overdrawing balances while updating attendance for those days. However, if yearly leave balances have not been generated yet for a company, staff are shown zero paid leave and cannot apply; a leave spanning across March into April is charged entirely to the old leave year; holidays and weekly off days inside the date range are counted as leave days and overwritten on attendance; and half-day leave cannot be requested on screen.

### 16. Daily Work Reports (End-of-Day) and Manager Review
- **What it is for:** Letting staff submit their daily hours, tasks, and blockers, and letting managers review and comment on them.
- **How it behaves today:** Submitting and reviewing work, but self-reviews and duplicate reviews are not blocked.
- **Verdict:** Needs attention
- **Explanation:** Staff submit their end-of-day report on the Work Reports screen and can edit it until a manager posts a review comment, which marks it reviewed and notifies the staff member. However, the system does not stop a manager or HR user from reviewing their own report, allows posting multiple reviews on an already reviewed report—sending duplicate alerts if clicked twice—and lacks a company filter dropdown on screen even though the page expects one.

### 17. Payroll Calculation, Exceptions, Adjustments, Revert, and Payslips
- **What it is for:** Generating monthly payroll runs, resolving missing attendance, applying statutory deductions and adjustments, marking salaries paid, and issuing payslips.
- **How it behaves today:** Switched off in live mode, and when turned on, double-counts statutory deductions on screen and misses key controls.
- **Verdict:** Broken
- **Explanation:** First, Payroll is completely switched off whenever the system runs in live mode, so anyone opening Payroll is sent straight back to the Dashboard. Second, even when turned on in testing, the main payroll table and the web payslip screen add statutory deductions twice on top of total deductions—showing inflated deductions to staff even though the downloadable PDF payslip does not—while the Generate Payroll popup has no box to pick which company to run payroll for, multi-month unpaid leave is subtracted in full rather than clipped to that month, and any employee skipped during initial generation for missing tax settings can never be added into that run later even after their profile is fixed.

### 18. Recruitment (Job Openings and Candidate Applications)
- **What it is for:** Posting job openings, tracking candidates through hiring stages, and closing filled roles.
- **How it behaves today:** Job posting and candidate tracking work for HR, but wrong roles see controls and hiring stops early.
- **Verdict:** Needs attention
- **Explanation:** HR can create job openings, add candidates, and move them through stages from New to Hired, with each company's jobs and candidates kept separated. However, regular employees and managers can see candidate personal details and action buttons on screen that fail when clicked; the stage dropdown lets HR try to skip stages even though the system blocks skipping without showing the real error reason; marking a candidate as Hired does not reduce open headcount or create an employee profile; and clicking Close or Reopen twice sends duplicate requests.

### 19. Performance Reviews and KPIs
- **What it is for:** Assigning performance reviews, completing ratings, and tracking employee targets (KPIs).
- **How it behaves today:** Reviews and KPIs save for direct teams, but visibility rules and duplicate-click checks have gaps.
- **Verdict:** Needs attention
- **Explanation:** Managers and HR can assign reviews for a period, complete ratings and comments, and create or update KPI targets, with the system blocking duplicate reviews for the same employee and period. However, a manager's own reviews and KPIs are hidden from their screen; managers see a "Complete" button on reviews assigned by HR that they are not allowed to complete; HR and Company Administrators are not blocked from editing their own KPIs; a manager can read all employees' KPIs in their company behind the scenes instead of only their direct team; and double-clicking Complete can send duplicate alerts.

### 20. Announcements
- **What it is for:** Publishing company-wide or group-wide notices and alerting staff.
- **How it behaves today:** Works for top administrators, but defaults and company scoping trip up company administrators.
- **Verdict:** Needs attention
- **Explanation:** Authorized managers and administrators can publish announcements on the Announcements screen, which sends alerts to staff. However, the popup defaults the audience to "All Companies," which immediately fails with a permission error for anyone except the top administrator; company administrators or HR staff who are not also listed as employees of the company they administer cannot see or post that company's announcements on the screen and do not receive its alerts; and the screen only shows the newest fifty announcements with no way to edit or delete one.

### 21. Activity History (Audit Log) and Data Exports
- **What it is for:** Reviewing a history of important actions and downloading spreadsheets of attendance, payroll, students, and fees.
- **How it behaves today:** Exports protect against spreadsheet formula tricks, but the activity log has a privacy leak and silent errors.
- **Verdict:** Broken
- **Explanation:** Administrators and HR can filter the Activity History (with salary actions hidden from HR) and click export links to download spreadsheets, which are protected against spreadsheet formula injection and capped at ten thousand rows. However, a Company Administrator or HR user who has not been assigned any company can still read another user's activity history behind the scenes by filtering for that user's ID, activity logs for shared staff can cross company boundaries, failed filter requests fail silently on screen, the payroll export pulls from the old payroll table using plain numbers instead of exact currency, and export errors download as raw error files instead of showing a message on screen.

### 22. Institute Access Gate (Ybroworlld Placement Institute)
- **What it is for:** Controlling access to all training and placement institute screens and keeping non-institute companies out.
- **How it behaves today:** Enforces company boundaries strictly, but is turned off in live mode.
- **Verdict:** Needs attention
- **Explanation:** Whenever a user opens any Ybroworlld Placement Institute screen, the system checks that they have an HR or Administrator role assigned specifically to an institute company, keeping normal companies out. However, just like Payroll, the entire Institute module is switched off whenever the system runs in live mode, sending anyone who tries to open it straight back to the Dashboard.

### 23. Institute: Students, Courses, Batches, and Enrollments
- **What it is for:** Registering students, setting up courses and batches, and enrolling students into batches up to capacity.
- **How it behaves today:** Creating courses and batches works, but editing a student silently swallows errors and skips checks.
- **Verdict:** Broken
- **Explanation:** When enabled, staff can add courses, create batches, and enroll students while keeping each institute company separated. However, when editing an existing student and changing their batch, the screen ignores whether saving or enrolling failed—so if the new batch is already full, the failure is swallowed silently and the screen still tells the user "Student updated" and closes; meanwhile, registering a brand-new student directly into a batch skips the batch capacity check altogether, student code numbering can collide if a student was ever deleted, and course fees are handled as plain numbers instead of exact currency.

### 24. Institute: Fee Collection, Cheques, Refunds, and Voiding
- **What it is for:** Recording student fee payments, clearing or bouncing cheques, issuing refunds, and voiding unconfirmed entries.
- **How it behaves today:** Solid end-to-end financial controls, exact math, and duplicate protection.
- **Verdict:** Healthy
- **Explanation:** When enabled, authorized institute staff can record cash, UPI, bank transfer, or cheque payments, clear or bounce pending cheques, issue full or partial refunds, and void unconfirmed items (for administrators only). Every step uses exact currency math, locks the student and payment records to prevent double-clicks or collecting more than the course fee, creates sequential receipt and refund numbers per company and financial year, and keeps companies strictly separated; the only minor limit is that the summary totals at the top of the Fees screen only add up the newest three hundred records.

### 25. Institute: Assessments and Placements
- **What it is for:** Recording student test scores and tracking job placements.
- **How it behaves today:** Core saving and company separation work, but score entry and placement checks need polish.
- **Verdict:** Needs attention
- **Explanation:** When enabled, staff can create assessments for a batch, enter student scores, and record placements (which automatically marks the student as Placed and sends them an alert). However, entering assessment scores shows a plain "Error" without explaining why if all boxes are left blank or a score exceeds the maximum, and does not show previously saved scores when reopened; also, recording a placement does not block placing a student who is already placed or dropped, and converts salary figures using plain numbers instead of exact currency.

---

## Top 3 Problems Affecting Day-to-Day Work

1. **Payroll and Ybroworlld Placement Institute are locked off in live mode—and Payroll double-counts deductions on screen**
   If your staff try to open Payroll or any Ybroworlld Placement Institute screen in the live system today, the system quietly sends them back to the Dashboard because both modules are switched off in production. Even when turned on, the main payroll screen and the web payslip show statutory deductions added twice, making staff think more money was deducted from their pay than actually was, and the "Generate Payroll" popup has no box to pick which company you are running payroll for.

2. **Everyday staff setup and password recovery are broken**
   If a staff member forgets their password and clicks "Forgot password?" on the sign-in screen—or clicks the reset link in their email while signed out—the system bounces them straight back to the sign-in screen so they can never reset it. On the HR side, adding a new employee fails if you pick "None" for their manager or try to create an HR or Company Admin account, and Company Administrators get a permission error whenever they click "Provision User" on a company's page.

3. **Missing screens and silent errors across daily HR work**
   Staff have no screens to submit or approve attendance regularisations, manage work shifts or public holidays, or upload staff documents, even though the system has rules for all of them behind the scenes. Where screens do exist, some failures happen silently—such as editing a student's batch when the batch is full (the screen still says "Student updated") or toggling a company on and off—and a few behind-the-scenes lookups let a user view another company's calendar overrides, another team's KPIs, or another person's activity history if they have no company assigned.

---

## What Could Not Be Verified (and Why)

- **Live screen behavior with real database records:** Because this review was strictly read-only and no commands that read or change live data were run, we could not click through screens against your live database or confirm what data currently sits in it.
- **Actual email delivery:** We could not verify whether your live email service is connected and delivering password-reset, leave, or payslip emails, because email sending depends on live server settings outside the code.
- **Biometric hardware sync:** We could not test a real biometric machine sending punches into the system, so only the rules waiting to receive those punches were traced.
- **Cloud file storage uploads:** We could not verify whether uploaded document files actually reach cloud storage, because there is no screen to trigger an upload and live storage credentials were not tested.
- **Live server environment settings:** Whether demo modules, timezones, and security keys are set as expected on your live server could not be checked from the codebase alone.
