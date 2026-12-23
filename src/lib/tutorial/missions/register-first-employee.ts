import type { MissionDefinition, MissionVerifyContext } from '../types'

export const REGISTER_FIRST_EMPLOYEE_MISSION_ID = 'register-first-employee'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MOBILE_DIGITS_RE = /\d{7,15}/

function hasText(ctx: MissionVerifyContext, selector: string, minLength = 1): boolean {
  return ctx.getFieldValue(selector).length >= minLength
}

function isValidEmail(ctx: MissionVerifyContext, selector: string): boolean {
  return EMAIL_RE.test(ctx.getFieldValue(selector))
}

function isValidMobile(ctx: MissionVerifyContext, selector: string): boolean {
  const digits = ctx.getFieldValue(selector).replace(/\D/g, '')
  return MOBILE_DIGITS_RE.test(digits)
}

function hasStep1PersonalFields(ctx: MissionVerifyContext): boolean {
  return (
    hasText(ctx, '#reg-employee-code', 2) &&
    hasText(ctx, '#reg-first-name', 1) &&
    hasText(ctx, '#reg-last-name', 1) &&
    hasText(ctx, '#reg-dob', 8) &&
    ctx.getText('#reg-gender').length > 0 &&
    ctx.getText('#reg-gender') !== 'Select gender'
  )
}

function hasStep2ContactFields(ctx: MissionVerifyContext): boolean {
  return isValidEmail(ctx, '#reg-official-email') && isValidMobile(ctx, '#reg-primary-mobile')
}

function hasStep3AddressFields(ctx: MissionVerifyContext): boolean {
  return (
    hasText(ctx, '#reg-perm-line1', 2) &&
    hasText(ctx, '#reg-perm-city', 1) &&
    hasText(ctx, '#reg-perm-district', 1) &&
    hasText(ctx, '#reg-perm-state', 1) &&
    hasText(ctx, '#reg-perm-postal', 3) &&
    hasText(ctx, '#reg-perm-country', 2)
  )
}

function hasStep4EmergencyFields(ctx: MissionVerifyContext): boolean {
  return (
    hasText(ctx, '#reg-ec-name-0', 1) &&
    hasText(ctx, '#reg-ec-rel-0', 1) &&
    isValidMobile(ctx, '#reg-ec-mobile-0')
  )
}

function isOnRegisterOrComplete(ctx: MissionVerifyContext): boolean {
  return ctx.matchesRoute('/employees/register')
}

function isCompletedVisible(ctx: MissionVerifyContext): boolean {
  return isOnRegisterOrComplete(ctx) && ctx.isVisible('[data-tour="reg-completed"]')
}

/**
 * First complete interactive mission built on the real E02C Super Admin
 * 5-step employee registration workflow. Never auto-fills PII, never
 * auto-submits, and never advances without verifying real application state.
 */
export const registerFirstEmployeeMission: MissionDefinition = {
  id: REGISTER_FIRST_EMPLOYEE_MISSION_ID,
  title: 'Register Your First Employee',
  objective:
    'Walk through the 5-step E02C employee registration wizard, verify every required section, and submit a new employee manually.',
  roles: ['SUPER_ADMIN'],
  startRoute: '/dashboard',
  depth: 'interactive',
  category: 'employees',
  completionTitle: 'Employee registration complete',
  completionMessage:
    'You created an employee record using the real E02C workflow. Their login remains inactive until approved via Activation Requests.',
  steps: [
    {
      id: 'open-employees',
      title: 'Open Employees',
      instruction: 'Click Employees in the sidebar navigation to open the staff directory.',
      hint: 'Look for the Employees icon in the left sidebar. On mobile, tap the menu button first.',
      action: 'navigate',
      target: 'nav-employees',
      fallbackTarget: 'mobile-menu',
      route: '/dashboard',
      verify: (ctx) =>
        ctx.matchesRoute('/employees') ||
        ctx.matchesRoute('/employees/register') ||
        isCompletedVisible(ctx),
    },
    {
      id: 'open-register',
      title: 'Start Register Employee',
      instruction: 'Click Register Employee in the top right of the Employees page.',
      hint: 'The Register Employee button sits in the page header actions next to Activation Requests.',
      action: 'click',
      target: 'register-employee-link',
      route: '/employees',
      verify: (ctx) => ctx.matchesRoute('/employees/register'),
    },
    {
      id: 'complete-personal',
      title: 'Enter personal information',
      instruction:
        'Fill in Employee ID, First name, Last name, Date of birth, and Gender in Step 1.',
      hint: 'Use a unique Employee ID (for example EMP-101). The wizard saves drafts automatically as you type.',
      action: 'section-complete',
      target: 'reg-step-1',
      route: '/employees/register',
      verify: (ctx) =>
        isCompletedVisible(ctx) ||
        (isOnRegisterOrComplete(ctx) &&
          (ctx.isVisible('[data-tour="reg-step-2"]') ||
            ctx.isVisible('[data-tour="reg-step-3"]') ||
            ctx.isVisible('[data-tour="reg-step-4"]') ||
            ctx.isVisible('[data-tour="reg-step-5"]') ||
            hasStep1PersonalFields(ctx))),
    },
    {
      id: 'select-company',
      title: 'Verify primary company',
      instruction:
        'Confirm or select the employee’s Primary company, then click Next to move to Contact Information.',
      hint: 'Additional company assignments are optional and only grant employment visibility, never admin access.',
      action: 'select-option',
      target: 'reg-primary-company',
      route: '/employees/register',
      verify: (ctx) =>
        isCompletedVisible(ctx) ||
        (isOnRegisterOrComplete(ctx) &&
          (ctx.isVisible('[data-tour="reg-step-2"]') ||
            ctx.isVisible('[data-tour="reg-step-3"]') ||
            ctx.isVisible('[data-tour="reg-step-4"]') ||
            ctx.isVisible('[data-tour="reg-step-5"]'))),
    },
    {
      id: 'complete-contact',
      title: 'Enter contact details',
      instruction:
        'Enter a valid Official email and Primary mobile number, then click Next to open Addresses.',
      hint: 'Use a realistic email format (name@company.com) and at least 7 digits for the mobile number.',
      action: 'section-complete',
      target: 'reg-step-2',
      route: '/employees/register',
      verify: (ctx) =>
        isCompletedVisible(ctx) ||
        (isOnRegisterOrComplete(ctx) &&
          (ctx.isVisible('[data-tour="reg-step-3"]') ||
            ctx.isVisible('[data-tour="reg-step-4"]') ||
            ctx.isVisible('[data-tour="reg-step-5"]') ||
            (ctx.isVisible('[data-tour="reg-step-2"]') && hasStep2ContactFields(ctx)))),
    },
    {
      id: 'complete-addresses',
      title: 'Complete address section',
      instruction:
        'Enter the required Permanent Address fields (line 1, city, district, state, postal code, country). Optionally check "Same as permanent address", then click Next.',
      hint: 'Checking "Same as permanent address" copies every permanent address field automatically.',
      action: 'section-complete',
      target: 'reg-step-3',
      route: '/employees/register',
      verify: (ctx) =>
        isCompletedVisible(ctx) ||
        (isOnRegisterOrComplete(ctx) &&
          (ctx.isVisible('[data-tour="reg-step-4"]') ||
            ctx.isVisible('[data-tour="reg-step-5"]') ||
            (ctx.isVisible('[data-tour="reg-step-3"]') && hasStep3AddressFields(ctx)))),
    },
    {
      id: 'complete-emergency',
      title: 'Add emergency contact',
      instruction:
        'Enter Contact name, Relationship, and Mobile for Contact 1, then click Next to reach Review & Register.',
      hint: 'At least one complete emergency contact is required before final submission.',
      action: 'section-complete',
      target: 'reg-step-4',
      route: '/employees/register',
      verify: (ctx) =>
        isCompletedVisible(ctx) ||
        (isOnRegisterOrComplete(ctx) &&
          (ctx.isVisible('[data-tour="reg-step-5"]') ||
            (ctx.isVisible('[data-tour="reg-step-4"]') && hasStep4EmergencyFields(ctx)))),
    },
    {
      id: 'review-registration',
      title: 'Review registration',
      instruction:
        'Check every section on Step 5 and confirm there are no missing required fields.',
      hint: 'If a warning box lists missing fields, click any item to jump straight to that step and fill it in.',
      action: 'section-complete',
      target: 'reg-step-5',
      route: '/employees/register',
      verify: (ctx) =>
        isCompletedVisible(ctx) ||
        (isOnRegisterOrComplete(ctx) &&
          ctx.isVisible('[data-tour="reg-step-5"]') &&
          !ctx.isVisible('[data-tour="reg-missing-alert"]')),
    },
    {
      id: 'submit-employee',
      title: 'Submit registration manually',
      instruction:
        'When you are ready, click Register Employee yourself to create the record.',
      hint: 'The tutorial never auto-submits forms. If validation fails, correct the highlighted field and try again.',
      action: 'submit-success',
      target: 'reg-submit-button',
      route: '/employees/register',
      verify: isCompletedVisible,
    },
  ],
}
