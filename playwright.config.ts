import { defineConfig, devices } from '@playwright/test'
import crypto from 'node:crypto'
import {
  ensurePlaywrightTsconfig,
  resolveAndEnforceTestDbEnv,
  resolvePlaywrightBaseUrl,
} from './e2e/test-env'

const testDb = resolveAndEnforceTestDbEnv()
const { port, baseUrl } = resolvePlaywrightBaseUrl()
// Explicit opt-in only: literal "true" enables Company Mail E2E on an isolated server.
const companyMailEnabled = process.env.ENABLE_COMPANY_MAIL === 'true'
const reportDir = companyMailEnabled ? 'playwright-report-company-mail' : 'playwright-report'
ensurePlaywrightTsconfig()

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global.setup.ts',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  // Raised timeout floor: dev-server route compilation on 2-vCPU CI runners exceeded the old defaults.
  timeout: 60_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI
    ? [
        ['list'],
        ['github'],
        ['html', { open: 'never', outputFolder: reportDir }],
        ['json', { outputFile: `${reportDir}/report.json` }],
      ]
    : [
        ['list'],
        ['html', { open: 'never', outputFolder: reportDir }],
        ['json', { outputFile: `${reportDir}/report.json` }],
      ],
  use: {
    baseURL: baseUrl,
    // Retain attempt-0 traces on failure for CI diagnostics. Tradeoff: Playwright traces can
    // include synthetic E2E request headers/cookies/form inputs inside the auth-gated artifact;
    // never use real credentials or production data in Playwright runs.
    trace: 'retain-on-failure',
    navigationTimeout: 90_000,
    actionTimeout: 30_000,
  },
  projects: [
    {
      name: 'setup',
      testMatch: /auth\.setup\.ts/,
    },
    {
      name: 'warmup',
      testMatch: /warmup\.setup\.ts/,
      dependencies: ['setup'],
    },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: /sa05-company-mail\.spec\.ts/,
      dependencies: ['setup', 'warmup'],
    },
    ...(companyMailEnabled
      ? [
          {
            name: 'company-mail',
            testMatch: /sa05-company-mail\.spec\.ts/,
            use: { ...devices['Desktop Chrome'] },
            dependencies: ['setup', 'warmup'],
          },
        ]
      : []),
  ],
  webServer: {
    command: `npx next dev -p ${port}`,
    url: `${baseUrl}/login`,
    reuseExistingServer: false,
    timeout: 300_000,
    env: {
      ...process.env,
      DATABASE_URL: testDb.url,
      TEST_DATABASE_URL: testDb.url,
      NEXTAUTH_URL: baseUrl,
      MFA_ENCRYPTION_KEY: process.env.MFA_ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex'),
      ENABLE_DEMO_MODULES: 'true',
      ENABLE_PAYROLL: 'true',
      ENABLE_INSTITUTE: 'true',
      ENABLE_COMPANY_MAIL: companyMailEnabled ? 'true' : 'false',
      // sa05-company-mail.spec.ts mocks /api/company-mail/** in browser routes; disable background DB polling
      // and strip provider credentials so the server cannot contact external mail/OAuth services during E2E.
      COMPANY_MAIL_BACKGROUND_SYNC: 'false',
      COMPANY_MAIL_SYNC_INTERVAL_MS: '300000',
      COMPANY_MAIL_ENCRYPTION_KEY: '',
      COMPANY_MAIL_ALLOWED_DOMAINS: '',
      ZOHO_CLIENT_ID: '',
      ZOHO_CLIENT_SECRET: '',
      ZOHO_REDIRECT_URI: '',
      RESEND_API_KEY: '',
      SMTP_HOST: '',
      SMTP_PORT: '',
      SMTP_USER: '',
      SMTP_PASS: '',
      EMAIL_ENABLED: 'false',
      PLAYWRIGHT_E2E: '1',
    },
  },
})
