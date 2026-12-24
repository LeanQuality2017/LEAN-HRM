# Phase 09B | LEAN CUBE frontend audit

Local development at bbda4f2. Live Chromium, DPR 1. Authenticated with synthetic local accounts. Private captures under .playwright/screenshots/phase09b/verified/ (filename stem plus width). Data-heavy regions are concealed for capture only. Counts measured before concealment. Prior 33 captures excluded from viewport evidence.

## Decision

Proceed to 09C requirements reconciliation. Before opening institute finance for live use, fix fee collection authority, refund policy and the reporting limits. The first full screen redesign should be Employees. Keep the current sidebar behaviour. No new UI package is necessary for these corrections.

|Coverage|Result|
|---|---|
|Tracked route templates|42 including the root redirect|
|Rendered at 1440×900 and 390×844|34 unique routes, four role contexts across three companies|
|Redirect checks|Root to login. Payroll, settlement and company mail to Dashboard in the Super Admin context. These are final browser destinations, not original HTTP status codes.|
|Source-only dynamic views|Student draft, payroll slip, settlement detail and SalaryZone print. No live records or feature activation used to reach them.|
|Extra checks|Eight shell sizes, dark theme samples, keyboard, reduced motion, 320px reflow, selected axe rules.|
|Failures in the main capture ledger|No observed HTTP 5xx or uncaught page errors. No document overflow at the two primary widths. Inner tables can scroll independently.|

The local screenshot folder contains separate earlier OpenCode results. Do not use those filenames as proof of CSS width. This pass checked innerWidth and the PNG width and height of every primary capture. The role aliases stand for global Super Admin, LQS Company Admin, YBW HR and LKE Employee. Coverage is representative, not a role-by-route permission certification. Review time is not an application speed benchmark.

## What to fix first

No P0 block reproduced on the tested read paths. P1 findings below include risks evident in source even where the dev database has too few rows to reproduce the threshold. Product defects and visual preferences are separate.

|Rank|Priority and surface|Evidence and action|Acceptance check|
|---|---|---|---|
|1|P1 Fee permissions|src/app/(app)/institute/fees/page.tsx:29–31, 82–91, 145–150 and src/app/api/fees/{route.ts:78,refund/route.ts:27}. HR can collect and eligible payments expose refund actions. Restrict collection to company-scoped administrators and Super Admin. Block new refunds in API and UI. Keep historical entries.|Test HR read-only, both admin roles, other company denial and preserved receipt history in isolated tests. Decide cheque handling separately.|
|2|P1 Fee summary|institute/fees/page.tsx:35–68,96–98,168. Latest 300 rows drive total, current month and transaction count. Footer repeats the page length as overall count. CSV uses a separate 365-day window. Compute totals over the full authorized filter, with separate paginated rows and explicit dates.|301+ mixed transactions including voids and historical refunds. Totals and export reconcile under identical date filters.|
|3|P1 Mobile zoom|src/app/layout.tsx:20–27 sets maximumScale to 1. axe meta-viewport confirmed this on multiple pages. Remove the cap. Some browsers ignore it, so actual user impact varies.|Pinch zoom on hardware, browser zoom at 200%, reflow at 320 CSS px.|
|4|P1 Placement reporting|institute/placements/page.tsx:32–45,59,100. Total and average salary only use newest 200 placements. Assessments/page.tsx:20,48 similarly labels up to 100 rows as all batches.|Use scoped aggregates, a real count and page controls. Test 201 placements and 101 assessments.|
|5|P2 Directory layout|employees/page.tsx:68–85 reads every employee, then derives manager choices. employees/actions.tsx:727–728 paginates in the browser. Move search, sort and pagination to the server and query manager options independently.|Preserve scope, filters and selection through Back. A manager on page 3 must remain selectable on page 1.|
|6|P2 Table navigation|axe flagged empty trailing table headings in Employees and Attendance. Give action columns a visually hidden heading, label horizontal scroll areas and verify keyboard access.|Read the row actions with a screen reader at desktop and phone widths.|
|7|P2 Header|src/components/app-shell.tsx:188–190 displays Search pages and Ctrl K. axe flagged visible text vs label. Keep shortcut in aria-keyshortcuts and decorative keycap out of the computed label. Check repeated breadcrumb/main landmarks. Search indexes pages, not employee records.|Voice input finds the visible label. Keep Ctrl+K and focus return.|
|8|P2 Brand|src/app/login/page.tsx:87, offline/page.tsx:19–24, layout.tsx:13 and public/manifest.json:2–3 still show UniHR. Payroll slip:135, settlement statement dialog:134 and src/lib/mail.ts:36 require copy review.|Use LEAN CUBE on public surfaces. Retain company issuer names. Do not rename DB, email domains or historical migrations mechanically.|
|9|P2 Recovery|Forgot password, reset without token and offline use CardTitle without a main H1. See their page.tsx lines 13, 69 and 15. Make the actual task name an H1. Use route-aware recovery and retry for failures.|One descriptive heading and accessible recovery action, including invalid-link state.|
|10|P2 Resilience|Only settlement has a dedicated error.tsx. Add shared app recovery first, then scoped retry around slow directories and payroll. Reuse loading states, not a skeleton for every route.|Loading mirrors final layout. Error UI preserves safe filters and never leaks server details.|

## Interaction review

Employee dashboard on LKE. At 1920×1080, 1366×768, 1024×768, 768×1024, 720×450, 390×844, 360×800 and 844×390, measured root overflow was 0 and header height was 64. See shell-WIDTH.png. At 720, 390 and 360 the menu trigger was 44px wide. 720×450 tests reflow at half the desktop viewport, not actual browser zoom.

Desktop rail and reserved content gap both changed 64 → 248 → 64px with hover and leave. Ctrl+K opened search. Escape closed the phone drawer and returned focus to Open navigation menu. With reduced motion the rail transition computed to 0s. Keep these behaviours and the existing 180ms width transition (src/components/ui/sidebar.tsx:312–349). Preserve active amber foreground without a pill. Do not introduce delayed row entrances. Keep the subtle delayed loader and reduced-motion override at src/app/globals.css:456–471. Use Outfit and the real monospace stack there. No global typographic overhaul warranted.

## Performance and package decisions

1. Paginate employees on server as above. Measure response bytes and query count with isolated fixtures before and after.
2. Separate institute list queries from summaries. Defer unbounded student/course options to a scoped searchable picker when opening the form.
3. Profile cold vs warm SalaryZone tab changes (salary-zone-client.tsx:135,173,217). Cancel stale requests and deduplicate only where traces confirm repetition. Never share personal salary data in a public cache.
4. Measure bundle contributions of admin-only exports, drawers and print tools. Split only expensive non-initial code. A client boundary count is not bundle size.
5. Check route font use against both global preloads (src/app/layout.tsx:39–40). Keep Outfit. Restrict Poiret preload if unused on most routes. Browser compilation in dev is not a production performance score.

|Package|Decision|Reason|
|---|---|---|
|lucide-react|Keep|Already installed. One icon vocabulary.|
|motion|Later only|CSS handles ordinary transitions. Add only for a measured shared-layout need.|
|nextjs-toploader|Later only|First check delayed route skeletons and pending state. Avoid duplicate indicators.|
|@formkit/auto-animate|Skip|Row movement can obscure the change being reviewed.|
|sonner|Skip|Radix Toast and useToast present. Two stacks would duplicate focus and announcement work.|
|vaul|Later only|Existing dialog covers most drawers. Require a demonstrated gesture need.|
|@phosphor-icons/react and @tabler/icons-react|Skip both|Duplicated icon families and visual weights.|
|boring-avatars and @dicebear/core|Skip both|Use local initials and deterministic tints where needed. No external personal identifiers.|

## 09A corrections

Source inventory at this checkout has 134 tracked non-integration test files versus 130 in 09A. The earlier executed baselines were 909 unit, 219 integration and 88 Playwright including setup, not rerun here. Static declarations cannot establish executed totals. Two functions in src/hooks alone miss useSidebar, useStudentDraft, useRunOnDrawerOpen and useDrawerReloadLatest colocated in components. Six named use-prefixed declarations were found across five files. The 09A route count includes a redirect and dynamic templates, not 42 distinct visual screens.

## Additional hands-on findings

- **P2 Salary directory keyboard failure.** In the LQS admin view focus stayed on the first of four tabs after ArrowRight. The second tab remained unselected. salary-directory-client.tsx:317–344 uses role=tab and onClick without roving focus or a key handler. The equivalent LKE employee SalaryZone test moved selection and focus from the first to second tab after hydration. Reuse the pattern at src/app/(app)/salary-zone/salary-zone-client.tsx:342–355,458–463 or use existing accessible tabs. Validate Home/End, arrow keys, selected panel and focus after navigation.
- **P2 Small-screen overflow.** At 320 CSS px, Salary Structures document width was 329px. SalaryZone was 320px. Keep filters wrap-safe and constrain horizontal scrolling to the tab strip or data table. Require documentElement.scrollWidth <= innerWidth at 320, 360 and 390. A 390px-only review misses this.
- **P2 Fees keyboard access.** Dark mobile axe flagged scrollable-region-focusable at institute/fees/page.tsx:103. Give the two-axis overflow region an accessible name, visible focus and keyboard access when clipped. Keep the sticky header. Avoid 11-column sideways navigation for common tasks by offering compact rows.
- Dark mobile scan of Employees, Attendance, Salary Structures, Students, New Student, Fees, SalaryZone and Dashboard at 390px found no root overflow. Selected axe rules flagged a name mismatch on Employees pagination and Salary Structures. Inspect visible Prev versus Previous page at src/components/data-table.tsx:260–263. The search trigger in the employee dark mobile header focused the input and returned focus to Search pages on Escape. Screenshots use dark-ROUTE-390.png with slashes replaced by hyphens, plus dark-dashboard.png at desktop width.
- Light desktop axe sample on Dashboard, Employees, Attendance, Leaves and Salary Structures flagged zoom restriction on all five, plus label matching and repeated landmark candidates. Treat automated matches as review leads. No WCAG certification. A separate HR login wait timed out in this particular scan. Other HR checks ran in separate contexts.
- Check local page title, contrast of muted metadata, currency alignment, bilingual truncation, stale responses and pending button states with populated synthetic fixtures in isolated tests. The data masks in screenshots hide text and images by design. They do not indicate missing UI.

## Audit boundaries and handoff

No app source, dependencies, data fixtures, theme preferences on the owner's profile, flags, migrations or Git history were changed by this review. Normal login and read traffic may create session records. No creation, submission, payroll execution, file upload, fee or student mutation. No credentials or screenshots attached to Git. No external upload. Exact browser zoom at 200%, real Tamil entry, hardware touch, assistive technology, valid reset link, populated payroll, destructive flows, every nested modal, full dark-theme matrix, cold production performance and Lighthouse remain unverified. Isolated responsive checks are not a real phone test.

Priority order: contain fee permissions and correct collection/placement summaries first. Fix zoom, keyboard tab navigation and reflow at shared and route level. Start the first full redesign with Employees, then Attendance and Leave, Institute finance and placement, remaining operational modules, Payroll presentation after configuration, then Dashboard consistency and authentication after owner approval. Preserve the working student registration flow and rail. For 09C reconcile policy against owning APIs before scheduling design work. No automatic installation or feature activation.

## Route handoff

The priority below is the proposed next action, not a claim that every risk was reproduced. The browser ledger supplies role, exact canvas, width and capture evidence. Paths below are relative to src/app. Each source entry ends at page.tsx. Read the per-route follow-up alongside the shared performance, interaction and accessibility findings.

|Route|Source|Review|Priority|Follow-up|
|---|---|---|---|---|
|/|page.tsx|Redirect|P3|Role redirect only, not a screen. Anonymous navigation reached login. Keep signed-in landing checks separate.|
|/login|login/page.tsx|Desktop + phone|P2|Split hero stacks on phone. Keep the two labeled fields and existing autocomplete. Replace old wordmark after owner design sign-off. Preserve generic rejection.|
|/forgot-password|forgot-password/page.tsx|Desktop + phone|P2|Compact recovery notice rather than an email form. Give the heading semantics and make the return target comfortable.|
|/reset-password|reset-password/page.tsx|Desktop + phone|P2|Only invalid-link path exercised. Retest valid token and error announcement in isolated fixtures, not dev.|
|/offline|offline/page.tsx|Desktop + phone|P2|Replace old product name. Test real disconnected service-worker fallback separately.|
|/companies|(app)/companies/page.tsx|Desktop + phone|P3|Three cards collapse to one column. Retain direct links and check long legal names before adding more statistics.|
|/companies/[id]|(app)/companies/[id]/page.tsx|Desktop + phone|P2|Summary stacks. Give horizontal detail tables a labeled keyboard scroll area and a visible overflow cue.|
|/accounts|(app)/accounts/page.tsx|Desktop + phone|P2|Prioritize identity, role and status on phones. Keep privileged row actions reachable without sideways hunting.|
|/audit|(app)/audit/page.tsx|Desktop + phone|P2|Preserve server paging of 25. Check mobile filter labels and keyboard order with populated events. Confirm HR access during policy review.|
|/dashboard|(app)/dashboard/page.tsx|Desktop + phone|P3|Retain role-specific tasks and the working rail. Keep one primary action. Replace repeated frames only where they obscure priority. Bell goes to dashboard, not a dropdown.|
|/employees|(app)/employees/page.tsx|Desktop + phone|P1|First visual redesign. Compact phone list and dedicated profile, scoped server paging, actionable empty states and labeled action header. Preserve HR salary hiding.|
|/attendance|(app)/attendance/page.tsx|Desktop + phone|P2|Keep date, status and regularisation together. Make the final action column identifiable. No check-in or edit performed.|
|/leaves|(app)/leaves/page.tsx|Desktop + phone|P2|Separate balance overview from requests. Keep submit controls accessible on phone with large type.|
|/leaves/approvals|(app)/leaves/approvals/page.tsx|Desktop + phone|P2|Keep date, person and request status together on mobile. Verify destructive decisions in tests only.|
|/settings/leave-accrual|(app)/settings/leave-accrual/page.tsx|Desktop + phone|P3|Keep policy context beside company choice. Review zero-state copy before exposing execution controls.|
|/settings/holidays|(app)/settings/holidays/page.tsx|Desktop + phone|P2|Constrained 70vh inner table. Check keyboard scroll and sticky labels on long lists.|
|/settings/shifts|(app)/settings/shifts/page.tsx|Desktop + phone|P2|Constrained 70vh table. Keep start and end together, including overnight shifts.|
|/settings/week-off|(app)/settings/week-off/page.tsx|Desktop + phone|P2|Preserve day labels on narrow screens. Avoid nested page and table scroll traps.|
|/settings/payroll|(app)/settings/payroll/page.tsx|Desktop + phone|P2|Keep not-configured separate from zero. Check small-screen field names, tab discovery and readiness messaging.|
|/settings/payroll/salary-structures|(app)/settings/payroll/salary-structures/page.tsx|Desktop + phone|P2|Implement keyboard tab semantics or use existing Radix Tabs. Keep the company filter and hidden amounts when switching.|
|/salary-zone|(app)/salary-zone/page.tsx|Desktop + phone|P2|Keep explicit reveal, current and approved history separation. No approved structure available to validate nonzero amounts.|
|/salary-zone/payslips/[id]/print|(app)/salary-zone/payslips/[id]/print/page.tsx|Source only|P2|Source only. No owner payslip available. Test page breaks and long issuer names in the two-column print header with synthetic fixtures.|
|/payroll|(app)/payroll/page.tsx|Gate redirect + source|P2|Gated. Check period selection and locked-run states on test fixtures. Keep production off.|
|/payroll/[id]/slip|(app)/payroll/[id]/slip/page.tsx|Source only|P2|Source only under gated payroll. Check fallback issuer branding and print wrapping.|
|/payroll/settlement|(app)/payroll/settlement/page.tsx|Gate redirect + source|P2|Gated. Preserve its local error recovery. Verify long case lists in isolation.|
|/payroll/settlement/[id]|(app)/payroll/settlement/[id]/page.tsx|Source only|P2|Source only. Check three-column summary stacking, statement dialogue, old brand copy and final action prominence.|
|/institute/students|(app)/institute/students/page.tsx|Desktop + phone|P2|Keep independent student records and mobile list. Check filter drawer focus and preserved navigation with permission-safe state.|
|/institute/students/new|(app)/institute/students/new/page.tsx|Desktop + phone|P2|Keep explicit draft state, free navigation and final validation. Do not enter data during read-only checks. Verify sticky actions with a real mobile keyboard.|
|/institute/students/drafts/[draftId]|(app)/institute/students/drafts/[draftId]/page.tsx|Source only|P2|Source only. No usable draft. Keep navigation flush, failure recovery, conflict guards and discard confirmation.|
|/institute/students/[id]|(app)/institute/students/[id]/page.tsx|Desktop + phone|P2|Keep profile sections and keyboard tabs. Verify read-only archived rendering, edit drawer focus and long education entries in isolated tests.|
|/institute/fees|(app)/institute/fees/page.tsx|Desktop + phone|P1|Fix collection authority and misleading totals before visual polish. Make transaction scroll keyboard accessible, then align range and export.|
|/institute/placements|(app)/institute/placements/page.tsx|Desktop + phone|P1|Separate scoped totals from displayed rows. Do not equate an offer with joining.|
|/institute/assessments|(app)/institute/assessments/page.tsx|Desktop + phone|P2|Disclose the 100-record cap and eight-result preview. Provide paging and an accessible full-results path.|
|/institute/courses|(app)/institute/courses/page.tsx|Desktop + phone|P3|Keep course, batch and schedule distinguishable at narrow widths. Verify high-volume list before changing layout.|
|/assets|(app)/assets/page.tsx|Desktop + phone|P3|Check empty versus assigned views, serial-number wrapping and action names with long records.|
|/announcements|(app)/announcements/page.tsx|Desktop + phone|P3|Preserve reading order and author scope. Verify long bilingual announcements before adding new decorative elements.|
|/company-mail|(app)/company-mail/page.tsx|Gate redirect + source|P2|Gated. Review empty mailbox, reconnect and error states in isolation without sending mail.|
|/performance|(app)/performance/page.tsx|Desktop + phone|P2|Both tab counts are bounded at 100. Show actual counts or explicitly label recent items. See page.tsx:82–126.|
|/profile|(app)/profile/page.tsx|Desktop + phone|P3|Keep personal information private. Check field labels, autocomplete and keyboard flow without submitting changes.|
|/recruitment|(app)/recruitment/page.tsx|Desktop + phone|P3|Retain application paging of 25. Test long job names and stage labels on narrow screens.|
|/training|(app)/training/page.tsx|Desktop + phone|P3|Separate internal employee training from institute courses. Check renewal dates and empty states.|
|/work-reports|(app)/work-reports/page.tsx|Desktop + phone|P3|Preserve count and pagination. Keep review status and row actions visible together on phones.|

Small and unnamed controls are DOM triage counts, not proven accessibility failures. They include hidden native controls generated by component libraries, inline links and targets with spacing exceptions. For example Audit has explicit labels in audit-view.tsx:93–114. Review the actual interactive control before filing a defect. Scroll tables means table wider than immediate parent. Screenshots are first viewport captures reviewed at reduced size. The browser report measures the original layout before privacy masking.

### Other visual and accessibility notes

- The YBW HR mobile and desktop fee captures visibly include Record Payment. No transaction was attempted. The current institute pages alternate brown primary actions and black registration actions. Use the established black primary action consistently for matching workflows, with amber reserved for state and focus where contrast permits.
- Registration switches its left progress rail to a step control on the phone. Keep it. The student directory uses a compact phone view. Reuse that pattern for employee and attendance lists rather than shrinking desktop rows.
- Assets and Training rely on search placeholders in assets-client.tsx:881–888 and training-client.tsx:604–611. Add persistent labels. Assets and Employees both contained wide tables within scrolling wrappers at 320px without overflowing the document.
- Dashboard charts already have deferred loaders at dashboard-charts-loader.tsx:34 and attendance-sparkline-loader.tsx:17. The app shell and login use next/image. No evidence for a blanket library replacement. Verify caching with real authorized data in a separate isolated performance test.
- No business form typing, uploads, approval clicks or live financial operations tested. The audit does not validate autosave, export content, field error recovery or final PDF layout. Keep those on the fixture-based regression plan.

## Browser ledger

|Route|Role|Width|Result|Root overflow px|H1 count|Small controls under 24px*|Unnamed controls*|Scroll tables|5xx + uncaught JS|Evidence|
|---|---|---:|---|---:|---:|---:|---:|---:|---|---|
|/|public|1440|redirect or HTTP 200 to /login|—|—|—|—|—|0|—|
|/|public|390|redirect or HTTP 200 to /login|—|—|—|—|—|0|—|
|/login|public|1440|rendered|0|1|0|0|0|0|public-login-1440.png|
|/login|public|390|rendered|0|1|0|0|0|0|public-login-390.png|
|/forgot-password|public|1440|rendered|0|0|1|0|0|0|public-forgot-password-1440.png|
|/forgot-password|public|390|rendered|0|0|1|0|0|0|public-forgot-password-390.png|
|/reset-password|public|1440|rendered|0|0|0|0|0|0|public-reset-password-1440.png|
|/reset-password|public|390|rendered|0|0|0|0|0|0|public-reset-password-390.png|
|/offline|public|1440|rendered|0|0|0|0|0|0|public-offline-1440.png|
|/offline|public|390|rendered|0|0|0|0|0|0|public-offline-390.png|
|/companies|superadmin|1440|rendered|0|1|0|0|0|0|superadmin-companies-1440.png|
|/companies|superadmin|390|rendered|0|1|0|0|0|0|superadmin-companies-390.png|
|/companies/[id]|superadmin|1440|rendered|0|1|1|0|0|0|superadmin-companies-detail-1440.png|
|/companies/[id]|superadmin|390|rendered|0|1|0|0|1|0|superadmin-companies-detail-390.png|
|/accounts|superadmin|1440|rendered|0|1|0|0|0|0|superadmin-accounts-1440.png|
|/accounts|superadmin|390|rendered|0|1|0|0|1|0|superadmin-accounts-390.png|
|/settings/payroll|superadmin|1440|rendered|0|1|0|0|0|0|superadmin-settings-payroll-1440.png|
|/settings/payroll|superadmin|390|rendered|0|1|1|1|0|0|superadmin-settings-payroll-390.png|
|/settings/payroll/salary-structures|superadmin|1440|rendered|0|1|14|6|0|0|superadmin-settings-payroll-salary-structures-1440.png|
|/settings/payroll/salary-structures|superadmin|390|rendered|0|1|6|0|0|0|superadmin-settings-payroll-salary-structures-390.png|
|/audit|superadmin|1440|rendered|0|1|0|0|0|0|superadmin-audit-1440.png|
|/audit|superadmin|390|rendered|0|1|2|2|0|0|superadmin-audit-390.png|
|/payroll|superadmin|1440|redirect or HTTP 200 to /dashboard|—|—|—|—|—|0|—|
|/payroll|superadmin|390|redirect or HTTP 200 to /dashboard|—|—|—|—|—|0|—|
|/payroll/settlement|superadmin|1440|redirect or HTTP 200 to /dashboard|—|—|—|—|—|0|—|
|/payroll/settlement|superadmin|390|redirect or HTTP 200 to /dashboard|—|—|—|—|—|0|—|
|/company-mail|superadmin|1440|redirect or HTTP 200 to /dashboard|—|—|—|—|—|0|—|
|/company-mail|superadmin|390|redirect or HTTP 200 to /dashboard|—|—|—|—|—|0|—|
|/dashboard|admin.lqs|1440|rendered|0|1|1|0|0|0|admin.lqs-dashboard-1440.png|
|/dashboard|admin.lqs|390|rendered|0|1|0|0|0|0|admin.lqs-dashboard-390.png|
|/employees|admin.lqs|1440|rendered|0|1|0|0|0|0|admin.lqs-employees-1440.png|
|/employees|admin.lqs|390|rendered|0|1|0|0|1|0|admin.lqs-employees-390.png|
|/attendance|admin.lqs|1440|rendered|0|1|0|0|0|0|admin.lqs-attendance-1440.png|
|/attendance|admin.lqs|390|rendered|0|1|0|0|1|0|admin.lqs-attendance-390.png|
|/leaves|admin.lqs|1440|rendered|0|1|0|0|0|0|admin.lqs-leaves-1440.png|
|/leaves|admin.lqs|390|rendered|0|1|0|0|2|0|admin.lqs-leaves-390.png|
|/leaves/approvals|admin.lqs|1440|rendered|0|1|2|0|0|0|admin.lqs-leaves-approvals-1440.png|
|/leaves/approvals|admin.lqs|390|rendered|0|1|1|0|1|0|admin.lqs-leaves-approvals-390.png|
|/settings/leave-accrual|admin.lqs|1440|rendered|0|1|0|0|0|0|admin.lqs-settings-leave-accrual-1440.png|
|/settings/leave-accrual|admin.lqs|390|rendered|0|1|0|0|0|0|admin.lqs-settings-leave-accrual-390.png|
|/settings/holidays|admin.lqs|1440|rendered|0|1|0|0|0|0|admin.lqs-settings-holidays-1440.png|
|/settings/holidays|admin.lqs|390|rendered|0|1|0|0|0|0|admin.lqs-settings-holidays-390.png|
|/settings/shifts|admin.lqs|1440|rendered|0|1|0|0|0|0|admin.lqs-settings-shifts-1440.png|
|/settings/shifts|admin.lqs|390|rendered|0|1|0|0|1|0|admin.lqs-settings-shifts-390.png|
|/settings/week-off|admin.lqs|1440|rendered|0|1|0|0|0|0|admin.lqs-settings-week-off-1440.png|
|/settings/week-off|admin.lqs|390|rendered|0|1|0|0|1|0|admin.lqs-settings-week-off-390.png|
|/assets|admin.lqs|1440|rendered|0|1|0|1|0|0|admin.lqs-assets-1440.png|
|/assets|admin.lqs|390|rendered|0|1|0|1|1|0|admin.lqs-assets-390.png|
|/announcements|admin.lqs|1440|rendered|0|1|0|0|0|0|admin.lqs-announcements-1440.png|
|/announcements|admin.lqs|390|rendered|0|1|0|0|0|0|admin.lqs-announcements-390.png|
|/performance|admin.lqs|1440|rendered|0|1|0|0|0|0|admin.lqs-performance-1440.png|
|/performance|admin.lqs|390|rendered|0|1|0|0|0|0|admin.lqs-performance-390.png|
|/recruitment|admin.lqs|1440|rendered|0|1|0|0|0|0|admin.lqs-recruitment-1440.png|
|/recruitment|admin.lqs|390|rendered|0|1|0|0|1|0|admin.lqs-recruitment-390.png|
|/training|admin.lqs|1440|rendered|0|1|0|1|0|0|admin.lqs-training-1440.png|
|/training|admin.lqs|390|rendered|0|1|0|1|1|0|admin.lqs-training-390.png|
|/work-reports|admin.lqs|1440|rendered|0|1|0|0|0|0|admin.lqs-work-reports-1440.png|
|/work-reports|admin.lqs|390|rendered|0|1|0|0|0|0|admin.lqs-work-reports-390.png|
|/institute/students|hr.ybw|1440|rendered|0|1|6|0|0|0|hr.ybw-institute-students-1440.png|
|/institute/students|hr.ybw|390|rendered|0|1|2|0|0|0|hr.ybw-institute-students-390.png|
|/institute/students/new|hr.ybw|1440|rendered|0|1|1|0|0|0|hr.ybw-institute-students-new-1440.png|
|/institute/students/new|hr.ybw|390|rendered|0|1|0|0|0|0|hr.ybw-institute-students-new-390.png|
|/institute/students/[id]|hr.ybw|1440|rendered|0|1|1|0|0|0|hr.ybw-institute-students-detail-1440.png|
|/institute/students/[id]|hr.ybw|390|rendered|0|1|0|0|0|0|hr.ybw-institute-students-detail-390.png|
|/institute/courses|hr.ybw|1440|rendered|0|1|0|0|0|0|hr.ybw-institute-courses-1440.png|
|/institute/courses|hr.ybw|390|rendered|0|1|0|0|0|0|hr.ybw-institute-courses-390.png|
|/institute/assessments|hr.ybw|1440|rendered|0|1|0|0|0|0|hr.ybw-institute-assessments-1440.png|
|/institute/assessments|hr.ybw|390|rendered|0|1|0|0|0|0|hr.ybw-institute-assessments-390.png|
|/institute/fees|hr.ybw|1440|rendered|0|1|0|0|0|0|hr.ybw-institute-fees-1440.png|
|/institute/fees|hr.ybw|390|rendered|0|1|0|0|1|0|hr.ybw-institute-fees-390.png|
|/institute/placements|hr.ybw|1440|rendered|0|1|0|0|0|0|hr.ybw-institute-placements-1440.png|
|/institute/placements|hr.ybw|390|rendered|0|1|0|0|1|0|hr.ybw-institute-placements-390.png|
|/dashboard|employee.lke|1440|rendered|0|1|0|0|0|0|employee.lke-dashboard-1440.png|
|/dashboard|employee.lke|390|rendered|0|1|0|0|0|0|employee.lke-dashboard-390.png|
|/attendance|employee.lke|1440|rendered|0|1|0|0|0|0|employee.lke-attendance-1440.png|
|/attendance|employee.lke|390|rendered|0|1|0|0|0|0|employee.lke-attendance-390.png|
|/leaves|employee.lke|1440|rendered|0|1|0|0|0|0|employee.lke-leaves-1440.png|
|/leaves|employee.lke|390|rendered|0|1|0|0|2|0|employee.lke-leaves-390.png|
|/salary-zone|employee.lke|1440|rendered|0|1|0|0|0|0|employee.lke-salary-zone-1440.png|
|/salary-zone|employee.lke|390|rendered|0|1|0|0|0|0|employee.lke-salary-zone-390.png|
|/profile|employee.lke|1440|rendered|0|1|1|0|0|0|employee.lke-profile-1440.png|
|/profile|employee.lke|390|rendered|0|1|1|0|0|0|employee.lke-profile-390.png|
