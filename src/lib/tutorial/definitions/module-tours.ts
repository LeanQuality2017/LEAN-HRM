import type { TutorialDefinition } from '../types'

const ALL_STAFF = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE']
const NON_OWNER_STAFF = ['COMPANY_ADMIN', 'HR', 'EMPLOYEE']
const HR_ROLES = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR']
const ADMIN_ROLES = ['SUPER_ADMIN', 'COMPANY_ADMIN']

function pageTour(def: Omit<TutorialDefinition, 'steps'> & {
  introTitle: string
  introBody: string
  actionTitle: string
  actionBody: string
}): TutorialDefinition {
  return {
    id: def.id,
    title: def.title,
    description: def.description,
    roles: def.roles,
    route: def.route,
    category: def.category,
    moduleFlag: def.moduleFlag,
    requiresInstituteScope: def.requiresInstituteScope,
    contextualTags: def.contextualTags,
    emptyStateNote: def.emptyStateNote,
    prerequisites: def.prerequisites,
    steps: [
      {
        id: `${def.id}-header`,
        title: def.introTitle,
        description: def.introBody,
        target: 'page-header',
        fallbackTarget: 'main-content',
        route: def.route,
        placement: 'bottom',
      },
      {
        id: `${def.id}-workspace`,
        title: def.actionTitle,
        description: def.actionBody,
        target: 'main-content',
        fallbackTarget: 'page-header',
        route: def.route,
        placement: 'top',
      },
    ],
  }
}

export const moduleSpotlightTutorials: TutorialDefinition[] = [
  // --- Employees ---
  pageTour({
    id: 'employees-directory-tour',
    title: 'Employee directory & filters',
    description: 'Search, filter by company or status, open profiles, and run authorized exports.',
    roles: HR_ROLES,
    route: '/employees',
    category: 'employees',
    contextualTags: ['shared-employee'],
    emptyStateNote: 'When empty, Super Admin can start with Register Employee; Company Admin/HR see only their scoped staff.',
    introTitle: 'Employee Directory',
    introBody:
      'Use the header actions to open Activation Requests, Lifecycle Queue, Register Employee (Super Admin only), or Add Employee.',
    actionTitle: 'Search, profiles & exports',
    actionBody:
      'Filter by company code or status. Open any row to view Overview, Personal details, Education, Previous Experience, Employment, Documents, and Lifecycle tabs. Salary data stays hidden unless authorized.',
  }),
  pageTour({
    id: 'employees-register-tour',
    title: 'Employee registration & drafts',
    description: 'Understand the 5-step Super Admin registration wizard and automatic draft saving.',
    roles: ['SUPER_ADMIN'],
    route: '/employees/register',
    category: 'employees',
    prerequisites: ['At least one active Company record.'],
    emptyStateNote: 'Drafts appear only after you start typing. You can resume any saved draft later.',
    introTitle: '5-Step Registration Wizard',
    introBody:
      'Register Employee collects Personal, Contact, Address, Emergency Contact, and Review details. Login stays inactive until approved via Activation Requests.',
    actionTitle: 'Autosave & safe submission',
    actionBody:
      'Drafts save automatically while you work. Final submission validates uniqueness for Employee ID, email, and mobile and never auto-submits.',
  }),
  pageTour({
    id: 'employees-activation-tour',
    title: 'Activation requests & invitations',
    description: 'How inactive employee accounts are approved and invited to set passwords.',
    roles: HR_ROLES,
    route: '/employees/activation-requests',
    category: 'employees',
    emptyStateNote: 'Shows an empty queue until an employee is registered and requests account activation.',
    introTitle: 'Activation Queue',
    introBody:
      'Newly registered employees remain unprovisioned until an activation request is reviewed and approved or invited.',
    actionTitle: 'Controlled provisioning',
    actionBody:
      'Review identity details carefully before approving or issuing an invitation. Tutorials never approve or send invitations automatically.',
  }),
  pageTour({
    id: 'employees-lifecycle-tour',
    title: 'Lifecycle queue (probation, exit, rejoin)',
    description: 'Manage probation recommendations, resignations, withdrawals, clearance, termination, and rejoining.',
    roles: HR_ROLES,
    route: '/employees/lifecycle',
    category: 'employees',
    contextualTags: ['manager'],
    emptyStateNote: 'Empty until employees have pending probation, resignation, or exit actions.',
    introTitle: 'Employee Lifecycle Queue',
    introBody:
      'Company Admin/HR submit recommendations for probation confirmation or exit workflows; Super Admin handles final approvals and manual login disable.',
    actionTitle: 'Audit-safe transitions',
    actionBody:
      'Every decision requires explicit confirmation and preserves employment history. Exiting an employee does not automatically delete historical records.',
  }),

  // --- Attendance & Leave ---
  pageTour({
    id: 'attendance-tour',
    title: 'Attendance & regularisation',
    description: 'Monitor daily attendance records, late marks, half-days, and regularisation requests.',
    roles: ALL_STAFF,
    route: '/attendance',
    category: 'attendance-leave',
    contextualTags: ['manager', 'shared-employee'],
    emptyStateNote: 'Works with zero attendance rows. Punch controls appear for eligible employees only.',
    introTitle: 'Attendance Workspace',
    introBody:
      'Review daily attendance status, late marks, and half-day indicators. Eligible employees can also punch in and out.',
    actionTitle: 'Regularisation requests',
    actionBody:
      'Missed or incorrect punches are submitted by employees within the company window and reviewed by authorized admins.',
  }),
  pageTour({
    id: 'leaves-tour',
    title: 'Leave balances, requests & sandwich rule',
    description: 'View balances, apply for leave, cancel requests, carry-forward, and encashment.',
    roles: NON_OWNER_STAFF,
    route: '/leaves',
    category: 'attendance-leave',
    contextualTags: ['shared-employee'],
    prerequisites: ['Super Admin must configure Leave Types before employees can apply.'],
    emptyStateNote: 'If no leave types exist yet, ask your Super Admin to configure Leave Types first.',
    introTitle: 'Leaves & Balances',
    introBody:
      'Review available balances by leave type and apply for leave using decimal day precision.',
    actionTitle: 'Cancellation, carry-forward & encashment',
    actionBody:
      'Pending or approved leaves can request cancellation for admin review. Sandwich leave, carry-forward, and encashment follow company policy rules.',
  }),
  pageTour({
    id: 'leave-approvals-tour',
    title: 'Leave approvals & decisions',
    description: 'Approve or reject leave requests, cancellation requests, and encashment queues.',
    roles: ADMIN_ROLES,
    route: '/leaves/approvals',
    category: 'attendance-leave',
    contextualTags: ['manager'],
    emptyStateNote: 'Empty when no leave or cancellation requests are waiting.',
    introTitle: 'Leave Approvals Queue',
    introBody:
      'Available to Super Admin and Company Admin only. HR cannot approve or reject leaves. Emergency on-behalf leave for owners requires an explicit eligible employee and mandatory reason.',
    actionTitle: 'Atomic review decisions',
    actionBody:
      'Every approve or reject decision updates balances transactionally. Check dates and remaining balance carefully before confirming.',
  }),
  pageTour({
    id: 'calendar-tour',
    title: 'Working calendar & holidays',
    description: 'View company holidays, Saturday/week-off rules, and working-day overrides.',
    roles: ALL_STAFF,
    route: '/calendar',
    category: 'attendance-leave',
    emptyStateNote: 'Displays calendar dates immediately even before holidays are added.',
    introTitle: 'Working Calendar',
    introBody:
      'Inspect scheduled working days, weekly offs, Saturday rules, and declared holidays for your company.',
    actionTitle: 'Schedule awareness',
    actionBody:
      'Use this calendar to verify working days before applying for leave or reviewing attendance.',
  }),

  // --- Payroll ---
  pageTour({
    id: 'payroll-tour',
    title: 'Payroll runs & payslips',
    description: 'Monthly payroll preparation, attendance/LOP integration, locking, payslips, and exports.',
    roles: ALL_STAFF,
    route: '/payroll',
    category: 'payroll',
    moduleFlag: 'payroll',
    emptyStateNote: 'No runs appear until monthly payroll is prepared. Operational activation remains policy-gated.',
    introTitle: 'Payroll Workspace',
    introBody:
      'Employees see only their own released payslips. Authorized admins/HR prepare draft runs, apply adjustments, review LOP deductions, and lock periods.',
    actionTitle: 'Safety & policy gates',
    actionBody:
      'Tutorials never process salaries or mark payroll as PAID. Verify statutory rules (PF/ESI/PT/TDS) with management before live activation.',
  }),
  pageTour({
    id: 'salary-zone-tour',
    title: 'SalaryZone (personal salary view)',
    description: 'Self-service access to your own salary summary and printable payslips.',
    roles: NON_OWNER_STAFF,
    route: '/salary-zone',
    category: 'payroll',
    emptyStateNote: 'Shows an empty state until a salary record or payslip is released for your account.',
    introTitle: 'SalaryZone',
    introBody:
      'Private self-service view available to all staff roles independent of the operational payroll run gate.',
    actionTitle: 'Privacy protected',
    actionBody:
      'Only your own authorized salary details and printable payslips appear here.',
  }),
  pageTour({
    id: 'payroll-settings-tour',
    title: 'Payroll policy configuration',
    description: 'Schedule future-effective payroll rules such as day divisor, LOP base, cutoff day, and OT multiplier.',
    roles: ADMIN_ROLES,
    route: '/settings/payroll',
    category: 'payroll',
    introTitle: 'Payroll Policy Readiness',
    introBody:
      'Available to Super Admin and Company Admin only. Rules schedule forward-only and never retroactively rewrite past runs.',
    actionTitle: 'Link to Salary Structures',
    actionBody:
      'Configure pay rules here before managing Basic, Allowance, and Deduction templates under Salary Structures.',
  }),
  pageTour({
    id: 'salary-structures-tour',
    title: 'Salary structures, templates & revisions',
    description: 'Manage salary components, reusable templates, proposals, approvals, and revisions.',
    roles: ADMIN_ROLES,
    route: '/settings/payroll/salary-structures',
    category: 'payroll',
    emptyStateNote: 'Start by creating reusable templates before assigning employee salary structures.',
    introTitle: 'Salary Structures',
    introBody:
      'Define basic, allowance, and deduction components with exact decimal arithmetic. Proposals require independent approval.',
    actionTitle: 'Separation of duties',
    actionBody:
      'Submitters cannot approve their own salary proposals. Historical revisions remain preserved.',
  }),
  pageTour({
    id: 'settlement-tour',
    title: 'Full & Final Settlement',
    description: 'Track exit settlement cases from draft preparation through approval and payment status.',
    roles: ['SUPER_ADMIN', 'HR'],
    route: '/payroll/settlement',
    category: 'payroll',
    moduleFlag: 'payroll',
    emptyStateNote: 'Empty until an employee exit triggers a Full & Final case.',
    introTitle: 'Full & Final Settlement',
    introBody:
      'Advances forward-only (DRAFT → PREPARED → APPROVED → PAID) with Super Admin step-up verification for final payment.',
    actionTitle: 'Overlap protection',
    actionBody:
      'Prevents double-paying days already covered by a monthly payroll run.',
  }),

  // --- Institute (YBW only) ---
  pageTour({
    id: 'institute-students-tour',
    title: 'Students & admissions (YBW)',
    description: 'Manage enquiries, registration, admissions, profiles, dropouts, rejoining, and certificates.',
    roles: HR_ROLES,
    route: '/institute/students',
    category: 'institute',
    moduleFlag: 'institute',
    requiresInstituteScope: true,
    contextualTags: ['institute'],
    emptyStateNote: 'Empty until your first enquiry or student registration is added.',
    introTitle: 'Student Directory',
    introBody:
      'Scoped strictly to YBW Institute. Register new enquiries, resume drafts, admit students, and track training status.',
    actionTitle: 'Complete student profile',
    actionBody:
      'Open any student profile to manage enrollments, batch transfers, attendance, assessments, training completion, certificates, and fees.',
  }),
  pageTour({
    id: 'institute-courses-tour',
    title: 'Courses & batches (YBW)',
    description: 'Create courses, schedule batches, manage capacity, enrollments, and batch attendance.',
    roles: HR_ROLES,
    route: '/institute/courses',
    category: 'institute',
    moduleFlag: 'institute',
    requiresInstituteScope: true,
    contextualTags: ['institute'],
    emptyStateNote: 'Create at least one course before creating batches or enrolling students.',
    introTitle: 'Courses & Batches',
    introBody:
      'Define course offerings and create time-bounded batches with enforced capacity limits.',
    actionTitle: 'Deletion safeguards',
    actionBody:
      'Courses linked to batches, enrollments, or fee ledgers cannot be deleted until unlinked.',
  }),
  pageTour({
    id: 'institute-fees-tour',
    title: 'Fee ledger, installments & cheques (YBW)',
    description: 'Track fee accounts, installments, collections, cheques, receipts, and outstanding balances.',
    roles: HR_ROLES,
    route: '/institute/fees',
    category: 'institute',
    moduleFlag: 'institute',
    requiresInstituteScope: true,
    contextualTags: ['institute'],
    emptyStateNote: 'Shows balances once students are enrolled with fee schedules.',
    introTitle: 'Fee Management',
    introBody:
      'Super Admin and YBW Company Admin manage collections, cheques, voids, and receipts. HR has read-only fee visibility.',
    actionTitle: 'Exact ledger accounting',
    actionBody:
      'Voiding a payment requires reason and updates outstanding balances atomically. Tutorials never record or void payments.',
  }),
  pageTour({
    id: 'institute-assessments-tour',
    title: 'Assessments & results (YBW)',
    description: 'Create assessments, record student scores, and preserve historical assessment results.',
    roles: HR_ROLES,
    route: '/institute/assessments',
    category: 'institute',
    moduleFlag: 'institute',
    requiresInstituteScope: true,
    contextualTags: ['institute'],
    emptyStateNote: 'Create courses and batches before recording assessments.',
    introTitle: 'Assessments',
    introBody:
      'Set max score and optional passing score bounds. Historical student results are protected from accidental deletion.',
    actionTitle: 'Scores & history',
    actionBody:
      'Recorded results stay linked to the student profile for training review and reporting.',
  }),
  pageTour({
    id: 'institute-placements-tour',
    title: 'Placements, partners & offers (YBW)',
    description: 'Manage placement partners, recruiters, external candidates, referrals, interviews, and offers.',
    roles: HR_ROLES,
    route: '/institute/placements',
    category: 'institute',
    moduleFlag: 'institute',
    requiresInstituteScope: true,
    contextualTags: ['institute'],
    emptyStateNote: 'Empty until recruiter partners or placement drives are added.',
    introTitle: 'Placement Pipeline',
    introBody:
      'Coordinate recruiter partners, external candidates, referrals, interview rounds, offers, and joining confirmations.',
    actionTitle: 'Reporting & follow-ups',
    actionBody:
      'Track placement outcomes and follow-ups cleanly without altering payroll or HR employment records.',
  }),

  // --- Operations ---
  pageTour({
    id: 'recruitment-tour',
    title: 'Recruitment & ATS',
    description: 'Create job openings, track applicants, and move candidates through hiring stages.',
    roles: HR_ROLES,
    route: '/recruitment',
    category: 'operations',
    emptyStateNote: 'Create a job opening first to begin tracking candidates.',
    introTitle: 'Recruitment Pipeline',
    introBody:
      'Publish open roles scoped to authorized companies and review candidate applications.',
    actionTitle: 'Stage progression',
    actionBody:
      'Screen candidates and update application statuses systematically before registering a hired employee via E02C.',
  }),
  pageTour({
    id: 'performance-tour',
    title: 'Performance reviews & KPIs',
    description: 'Set KPIs, submit reviews, and monitor evaluation history within authorized scope.',
    roles: ALL_STAFF,
    route: '/performance',
    category: 'operations',
    contextualTags: ['manager'],
    emptyStateNote: 'Employees see their own KPIs and reviews once assigned.',
    introTitle: 'Performance Management',
    introBody:
      'Track goals, KPI targets, and periodic review cycles.',
    actionTitle: 'Manager & HR review',
    actionBody:
      'Admins and HR manage cycles across scoped employees; staff review their assigned goals and ratings.',
  }),
  pageTour({
    id: 'training-tour',
    title: 'Employee training',
    description: 'Schedule internal employee training sessions and record attendance and completion.',
    roles: HR_ROLES,
    route: '/training',
    category: 'operations',
    emptyStateNote: 'Independent of Institute module. Empty until your first employee training is added.',
    introTitle: 'Employee Training',
    introBody:
      'Organize staff upskilling and compliance training across authorized companies.',
    actionTitle: 'Separate from YBW Institute',
    actionBody:
      'This module tracks internal employees only, separate from YBW student courses and batches.',
  }),
  pageTour({
    id: 'assets-tour',
    title: 'Asset inventory & custody',
    description: 'Track company hardware/assets, assignments, custody history, and returns.',
    roles: HR_ROLES,
    route: '/assets',
    category: 'operations',
    emptyStateNote: 'Register assets before assigning custody to employees.',
    introTitle: 'Asset Management',
    introBody:
      'Maintain inventory records for laptops, devices, and equipment with atomic custody assignment.',
    actionTitle: 'Assignment tracking',
    actionBody:
      'Always record returns during employee exit clearance so custody history remains accurate.',
  }),
  pageTour({
    id: 'work-reports-tour',
    title: 'Daily work reports (EOD)',
    description: 'Review employee daily work reports or submit EOD reports when assigned.',
    roles: ALL_STAFF,
    route: '/work-reports',
    category: 'operations',
    contextualTags: ['manager', 'shared-employee'],
    emptyStateNote: 'Empty until employees submit their daily work reports.',
    introTitle: 'Daily Work Reports',
    introBody:
      'Track completed tasks and blockers by company timezone. Eligible staff submit daily reports here.',
    actionTitle: 'Independent review',
    actionBody:
      'Managers and admins review submitted reports and add feedback. Users cannot review their own report.',
  }),
  pageTour({
    id: 'announcements-tour',
    title: 'Announcements & notices',
    description: 'Read company broadcasts or publish/archive announcements (when authorized).',
    roles: ALL_STAFF,
    route: '/announcements',
    category: 'operations',
    emptyStateNote: 'Displays published notices for your active company scope.',
    introTitle: 'Notice Board',
    introBody:
      'Stay updated with company-wide or group announcements targeted to active staff.',
    actionTitle: 'Scoped publishing',
    actionBody:
      'Authorized admins/HR can publish and archive notices without affecting unrelated companies.',
  }),
  pageTour({
    id: 'company-mail-tour',
    title: 'Company mail',
    description: 'Connect approved official Zoho company mailboxes, send from your own mailbox, and monitor company mail (Super Admin).',
    roles: ALL_STAFF,
    route: '/company-mail',
    category: 'operations',
    moduleFlag: 'companyMail',
    emptyStateNote: 'Requires ENABLE_COMPANY_MAIL and configured company-specific approved mail domains.',
    introTitle: 'Company Mail',
    introBody:
      'Independent Super Admin owners connect official mailboxes without an Employee record and have read-only monitoring across connected company mailboxes. Staff require an active company assignment.',
    actionTitle: 'Domain, ownership & unread protection',
    actionBody:
      'Only approved exact company domains can connect. Sending, syncing, and disconnecting remain restricted to the mailbox owner. Monitoring never clears another owner’s unread indicator.',
  }),

  // --- Account, Admin & Settings ---
  pageTour({
    id: 'companies-tour',
    title: 'Companies setup',
    description: 'Create and review group companies (normal companies and institutes).',
    roles: HR_ROLES,
    route: '/companies',
    category: 'account-admin',
    emptyStateNote: 'Step 1 of Fresh Start Setup. Create at least one active company before configuring masters.',
    introTitle: 'Companies',
    introBody:
      'View LQS, LKE, YBW, or create new companies (Super Admin). Keep company type accurate so Institute scoping stays isolated.',
    actionTitle: 'Foundation for scoping',
    actionBody:
      'Every department, shift, employee assignment, and policy links to a company record.',
  }),
  pageTour({
    id: 'accounts-tour',
    title: 'Accounts, independent owners & delegated scope',
    description: 'Create independent Super Admin owners, provision Company Admin/HR accounts, and manage enable/disable controls.',
    roles: ['SUPER_ADMIN'],
    route: '/accounts',
    category: 'account-admin',
    prerequisites: ['At least one active Company record.'],
    introTitle: 'User Accounts & Owner Control',
    introBody:
      'Use Add Super Admin to create User-only owner accounts (no Employee record) with current-password reconfirmation, and provision delegated Company Admin or HR logins.',
    actionTitle: 'Scope separation & last-active protection',
    actionBody:
      'Administrative scope (UserCompanyScope) is strictly separate from employment assignment (EmployeeCompanyAssignment). The system prevents disabling the last active Super Admin.',
  }),
  pageTour({
    id: 'settings-employment-tour',
    title: 'Departments, designations & locations',
    description: 'Configure core employment master records used across employee profiles.',
    roles: HR_ROLES,
    route: '/settings/employment',
    category: 'account-admin',
    prerequisites: ['At least one active Company record.'],
    introTitle: 'Employment Masters',
    introBody:
      'Create departments, designations, and office locations for each company before registering staff employment records.',
    actionTitle: 'Clean master data',
    actionBody:
      'Consistent master records power directory filters, reporting, and payroll rules.',
  }),
  pageTour({
    id: 'settings-shifts-tour',
    title: 'Shifts & working hours',
    description: 'Define shift timings, default company shift, and employee shift assignments.',
    roles: HR_ROLES,
    route: '/settings/shifts',
    category: 'account-admin',
    prerequisites: ['At least one active Company record.'],
    introTitle: 'Shift Configuration',
    introBody:
      'Set one default shift per company and optional additional shifts before assigning staff.',
    actionTitle: 'Attendance dependency',
    actionBody:
      'Shift timings govern late marks and attendance classification.',
  }),
  pageTour({
    id: 'settings-week-off-tour',
    title: 'Week-off & Saturday configuration',
    description: 'Configure weekly off days and alternating Saturday policies per company.',
    roles: HR_ROLES,
    route: '/settings/week-off',
    category: 'account-admin',
    prerequisites: ['At least one active Company record.'],
    introTitle: 'Week-Off Policy',
    introBody:
      'Configure Sundays, fixed Saturdays, or alternating Saturday rules per company.',
    actionTitle: 'Calendar impact',
    actionBody:
      'Updates feed directly into the Working Calendar and leave-day calculation.',
  }),
  pageTour({
    id: 'settings-holidays-tour',
    title: 'Holiday calendar setup',
    description: 'Manage declared company holidays with month-lock and leave-impact safeguards.',
    roles: HR_ROLES,
    route: '/settings/holidays',
    category: 'account-admin',
    prerequisites: ['At least one active Company record.'],
    introTitle: 'Holidays',
    introBody:
      'Add national, regional, and company holidays per year. Super Admin manages mutations.',
    actionTitle: 'Lock safety',
    actionBody:
      'Locked payroll months cannot have holidays silently altered.',
  }),
  pageTour({
    id: 'settings-leave-types-tour',
    title: 'Leave types setup',
    description: "Define your company's leave types and policy flags.",
    roles: ['SUPER_ADMIN'],
    route: '/settings/leave-types',
    category: 'account-admin',
    prerequisites: ['At least one active Company record.'],
    introTitle: 'Leave Types',
    introBody:
      'Super Admin configures available leave types per company before staff can apply.',
    actionTitle: 'Policy consistency',
    actionBody:
      'Define carry-forward, encashment, and deduction settings carefully to avoid retroactive changes.',
  }),
  pageTour({
    id: 'settings-leave-accrual-tour',
    title: 'Leave accrual setup',
    description: 'Review and configure leave accrual rules and balance processing.',
    roles: HR_ROLES,
    route: '/settings/leave-accrual',
    category: 'account-admin',
    prerequisites: ['Leave Types configured for the target company.'],
    introTitle: 'Leave Accrual',
    introBody:
      'Configure how monthly or annual leave balances accrue using exact decimal days.',
    actionTitle: 'Preview before applying',
    actionBody:
      'Verify rules before executing any accrual cycle. Tutorials never trigger accrual runs.',
  }),
  pageTour({
    id: 'audit-log-tour',
    title: 'Audit log & accountability',
    description: 'Inspect scoped activity logs with automatic redaction of sensitive salary metadata.',
    roles: HR_ROLES,
    route: '/audit',
    category: 'account-admin',
    introTitle: 'Audit Log',
    introBody:
      'Tracks important system events, actors, and timestamps within your authorized company scope.',
    actionTitle: 'Privacy redaction',
    actionBody:
      'Sensitive salary and Full & Final audit metadata remain restricted to authorized administrators.',
  }),
  pageTour({
    id: 'profile-tour',
    title: 'Account & security settings',
    description: 'Manage your account details and password security.',
    roles: ALL_STAFF,
    route: '/profile',
    category: 'account-admin',
    contextualTags: ['shared-employee'],
    introTitle: 'Account & Profile',
    introBody:
      'Super Admins manage owner account details and password security here. Employees also see Employment and Documents tabs.',
    actionTitle: 'Safe account updates',
    actionBody:
      'Certain identity corrections require approval. Passwords are never displayed or stored in tutorial progress.',
  }),
]
