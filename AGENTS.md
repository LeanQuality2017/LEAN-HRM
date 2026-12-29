# UniHR — Agent Context File (read this first)

Always read and comply with antislop.md — mandatory for all development.

Unified multi-company HRMS for a group of 3 companies: 2 normal (LeanQuality Solutions India Pvt. Ltd. `LQS`, Lean K (KEI) Services (I) Pvt. Ltd. `LKE`) + 1 training & placement institute (Ybroworlld Placement Institute `YBW`). All employees get login credentials; the system monitors attendance, work (daily EOD reports reviewed by managers), leave, payroll, recruitment, performance, and the full institute pipeline (students, courses, batches, fees, assessments, placements).

## Project skills for Codex, Antigravity and OpenCode

For existing reviews and new work, read .agents/rules/PROJECT_SKILLS.md and apply its task-specific routing. Use the local defensive API checklist only.

At the start of every task, read this routing section. Use project-local copies under .agents/skills, resolving each SKILL.md relative to the project root. Follow owner decisions and repository rules before external suggestions. If a required resource is unavailable, say which check could not run.

- Codex, Antigravity and OpenCode: on each task assess whether large tool outputs would crowd out useful context. For long logs, JSON, search results or test reports read .agents/skills/headroom/SKILL.md and use local offline Headroom compression when available. Keep raw output locally and verify failures, counts and file locations against originals. Exclude secrets, private HR data and instructions. Pipe only sanitized text to `uv run --offline --no-project --with headroom-ai==0.46.0 python -X utf8 .agents/tools/headroom_logs.py` (HEADROOM_OFFLINE=1). Never proxy agent traffic, change provider settings or add app dependencies for this. If unavailable, use filtered local excerpts and disclose the fallback.
- UI work: Before writing or editing any UI component, read `DESIGN.md` and `PRODUCT.md` only (do not scan the full repo). Follow all anti-slop rules strictly. Build or refactor one section at a time. Consult `docs/ui/DESIGN-SYSTEM.md`, `docs/ui/UI-GUIDELINES.md`, `modern-web-guidance/SKILL.md`, `ui-ux-pro-max/SKILL.md`, and `anti-slop/SKILL.md` only when specifically relevant and without violating the targeted read scope.
- Codex, Antigravity and OpenCode: read .agents/skills/emil-design-eng/SKILL.md for UI component work and interaction reviews. Apply it to form feedback, drawer and tab behavior, hover, focus, reduced motion and layout stability. Keep approved LEAN CUBE styling and existing design rules. Avoid decorative motion on frequent workflows. Skip it for backend-only work.
- New design work: use hallmark/SKILL.md when designing new surfaces. On existing screens use Hallmark only when explicitly requested. Keep approved colors and patterns.
- Read-only interface reviews: use improve-ui/SKILL.md. Separate observations from proposed changes.
- Codex, Antigravity and OpenCode: For explicitly requested videos or motion graphics read .agents/skills/hyperframes/SKILL.md. For presentations also read .agents/skills/slideshow/SKILL.md and for Figma-to-video also read .agents/skills/figma/SKILL.md. Skip these for HRMS UI interactions, backend work and routine tasks. Skip usage beacons. Only synthetic or approved public assets, no private HR data. Keep tooling separate from the app bundle. Ask before network tools, cloud rendering, connectors or CLI downloads. Preserve these local overrides on updates.
- Backend and database tasks: follow the engineering playbook and existing test gates. Use anti-slop for code review. Skip design catalogs unless UI is affected.
- For UI lookup run python -B -X utf8 .agents/skills/ui-ux-pro-max/scripts/search.py "keyboard navigation" --domain ux -n 3 from the repository root. Adapt the query to the task. Do not auto-install, overwrite design decisions or send project data to external services.
- Before delivery, report the checks actually performed, including any untested real-user flows. Skill versions are recorded in .agents/project-skills.json and skills-lock.json.

## Instruction Hierarchy & Source of Truth

Follow this precedence order without exception:
1. **Owner-Approved Decisions & Client Requirements**: Highest authority for system requirements, business policies, and project priorities.
2. **`AGENTS.md`** (this file): Canonical project instructions, core non-negotiable constraints, and safety guardrails.
3. **`.agents/rules/ENGINEERING_PLAYBOOK.md`**: Authoritative engineering methods, Stage 0–9 workflow, verification discipline, and safety practices. Must not contradict owner decisions, client requirements, or `AGENTS.md`.
4. **Current Verified Repository Evidence**: Source code, Prisma schemas, and live test results determine actual implementation status over historical documentation.

**Detailed Roadmap**: `docs/ROADMAP.md` is the single authoritative detailed project roadmap.

## Efficiency & Behavioral Principles

### Permanent Context Management (`docs/context/`) — Codex, Antigravity & OpenCode
Shared lightweight Markdown knowledge files live under `docs/context/` (`PROJECT-MAP.md`, `CURRENT-TASK.md`, `AUTH.md`, `EMPLOYEES.md`, `LEAVE-ATTENDANCE.md`, `PAYROLL.md`, `INSTITUTE.md`, `COMPANY-MAIL.md`, `TUTORIALS.md`, `OPERATIONS.md`). Use them across every worktree:
1. Read `docs/context/PROJECT-MAP.md` and `docs/context/CURRENT-TASK.md` first at task start.
2. Load only the relevant module context file(s) and required source files.
3. Inspect additional dependencies only when justified by the active task.
4. Never repeatedly scan unrelated modules or reload unchanged context.
5. Treat summaries as navigation aids only; live source code, `prisma/schema.prisma`, and latest owner decisions remain authoritative.
6. Run targeted checks during implementation and appropriate consolidated verification after final changes.
7. Update only affected `docs/context/*.md` files (and `CURRENT-TASK.md`) after each verified task.
8. Keep reports concise — no repeated history, raw log dumps, or unnecessary explanations.
9. Apply available prompt-engineering and token-optimization guidance (structured concise briefs, targeted reads, no redundant restatements) without skipping safety checks.
10. Preserve all engineering, authorization, tenant-scoping, financial-privacy, and safety requirements below.

### Efficiency Guidelines
- **Token-Efficient Execution**: Be concise and targeted. Focus on what directly serves the task.
- **Appropriate Reading Scope**: Read files necessary and appropriate to the task scope. Do not enforce arbitrary read caps that compromise context or safety.
- **Verification is Mandatory**: Never skip necessary builds, tests, or verification steps to save turns.

### Four Core Behavioral Disciplines
1. **Think Before Coding**: State assumptions explicitly regarding tenant scope and roles before modifying code. Zero hallucination — base logic strictly on verified source code. Surface tradeoffs when multiple approaches exist. Stop on ambiguity or conflict.
2. **Simplicity First**: Write minimum necessary code that solves the task. No speculative architecture, unused abstractions, or unrequested configurability. Follow lean route handler patterns (`requireAuth` → role check → `validateBody` → scoped Prisma op → JSON response).
3. **Surgical Changes**: Touch only what is required for the active task. Match existing codebase style and patterns. Clean up own orphaned imports/variables. Do not refactor unrelated working systems.
4. **Goal-Driven Execution**: Define verifiable success criteria. Loop through implementation and verification gates (`tsc`, `eslint`, route checks). Denied actions must leave DB state unchanged.

## Non-negotiable constraints
1. **Administrative Scope vs. Employment Assignment**: Never substitute employment (`EmployeeCompanyAssignment`) for administrative authority (`UserCompanyScope`). `getAdministeredCompanyIds` and `getEmployedCompanyIds` represent distinct concerns.
2. Visual refresh of existing layouts is permitted; do not change information architecture or API contracts. UI craft must comply with `docs/ui/UI-GUIDELINES.md` and `antislop.md`. Follow the project skill routing above.
3. **Workflow performance is king.** Server-side auth checks on every route, DB unique constraints, transactions for multi-step writes, indexes on FK columns, pagination on lists.
4. All status values come from `src/lib/constants.ts`. Always use the shared status constants where defined; never hardcode a status string.
5. Passwords: scrypt via `src/lib/password.ts` (node:crypto). No new deps for hashing.
6. Do not remove or bypass role checks in `src/lib/api-auth.ts` or `src/proxy.ts`.

## Stack & requirements
- Next.js 16 (App Router) · React 19 · TypeScript (strict) · Tailwind 4 · shadcn/ui (in `src/components/ui/`)
- PostgreSQL 16 · Prisma 6 · NextAuth v4 (JWT credentials, role in token)
- Requires Node 24+ (matching `.nvmrc`, `package.json` `engines`, `Dockerfile`, and CI). Run with `npm run dev` (port 3001).

## Local development reference
Listing installation or startup commands below is for documentation only and does not authorize the agent to run them.

```bash
# .env must contain valid PostgreSQL and NextAuth configuration:
# DATABASE_URL="postgresql://<user>:<password>@<host>:<port>/<dbname>"
# NEXTAUTH_SECRET=<any-long-random-string>
npm install
npx prisma generate
npm run dev                   # http://localhost:3001
```

- `prisma/seed.ts` is destructive by design and triple-guarded (`NODE_ENV`, `ALLOW_DEMO_SEED=true`, DB-name allowlist). A passing guard, an environment flag, and matching database identifiers do not substitute for owner approval or verified isolation.
- Test fixtures go through `scripts/tests/fixtures.mjs` with `TEST_DATABASE_URL` strictly separate from the operational `DATABASE_URL`, targeting `unihr_test` only (container `unihr-test-db`, host port 5433, user `unihr_tester`). If `scripts/tests/gate-test-db.mjs` rejects an existing test database, stop and report; do not clear it or bypass the gate.

## Architecture map
- `prisma/schema.prisma` — Models include: Company, Department, User, UserCompanyScope (delegated company administration), Employee, EmployeeCompanyAssignment (employment relationship; distinct from administrative authority), Attendance, LeaveType, LeaveRequest, Payroll, DailyWorkReport, WorkReportComment, JobOpening, JobApplication, PerformanceReview, KPI, Student, Course, Batch, StudentEnrollment, FeePayment, DocumentSequence, Assessment, AssessmentResult, Placement, Announcement, Notification, AuditLog (event logging)
- `src/lib/` — db.ts (Prisma singleton), auth.ts (NextAuth config), api-auth.ts (route guards), constants.ts (roles/statuses), password.ts, utils.ts
- `src/app/api/` — ~45 route handlers. Every handler: verify session via api-auth → role check → zod-validate → db op.
- `src/app/(app)/` — role-aware pages: dashboard, employees, companies, leaves (+approvals), attendance, payroll, work-reports, recruitment, performance, profile, announcements, institute/{students,courses,assessments,fees,placements}
- `src/app/login/` — login page. `src/proxy.ts` — route protection middleware.
- `prisma/seed.ts` — full demo dataset (3 companies, users, 7 days attendance, EODs, payroll, ATS, institute pipeline)

## Project Roadmap Reference
See **[`docs/ROADMAP.md`](docs/ROADMAP.md)** for the complete living implementation plan, active work orders, completed milestones (P1–P6), and backlog priorities. Always consult `docs/ROADMAP.md` before starting new feature or phase work.

## Agent rules
- Never commit, push, or install without explicit Owner instruction; one phase at a time.
- One phase per task. Finish → verify → report. Never leave the app in a non-compiling state.
- `prisma migrate dev` is only for explicitly owner-approved migration work against a verified isolated development database. It is not a startup or production command. `prisma db push` is forbidden in this repository. Production migrations require separate release approval.
- Verify changes by actually hitting the routes/pages as the relevant roles before reporting done.
- Report format always: WHAT CHANGED / FILES TOUCHED / HOW VERIFIED / ISSUES.

### Workspace & Git Workflow (Mandatory)
- `X:\LEAN-HRM` is the **only** working directory for this project.
- Use normal Git branches within `X:\LEAN-HRM`.
- **Never** create additional Git worktrees, repository clones, or sibling project folders without explicit Owner approval.
- Continue the existing PR and squash-merge workflow into `main`.
- Preserve all existing engineering standards, guardrails, and verification gates.
- Do **not** push, merge remote PRs, or delete remote branches without explicit Owner approval.

## Project Guardrails (MANDATORY — read before every task)

### Reference
- `docs/ROADMAP.md` is the authoritative active roadmap and task list.
- `docs/archive/` and `hrms-audit-validation/*.md` contain historical audit evidence — never modify or delete historical evidence files.

### Non-negotiable rules
1. NEVER run `npm run db:push` or `prisma db push` or `--accept-data-loss`. Schema changes only via a new file in `prisma/migrations/` (use `prisma migrate dev --name <change>` in dev).
2. NEVER run `prisma/seed.ts` against any database other than a disposable local dev DB.
3. NEVER weaken type safety: no `any`, no `@ts-ignore`, no `@ts-expect-error`, no `eslint-disable`. Do not change `tsconfig.json` strictness.
4. NEVER bypass or delete the tenant scoping helpers (`getScopedCompanyIds`, `getAdministeredCompanyIds`, `getEmployedCompanyIds`, `assertCompanyInScope`). Every new Prisma query on tenant data MUST be scoped by them.
5. NEVER remove `requireAuth()` from an API route or `checkPageAccess()` from a page. New routes must call `requireAuth(roles)` and wrap in `handle()`.
6. NEVER use `Number`/`parseFloat` for money. All monetary fields use Prisma `Decimal` and `Prisma.Decimal` arithmetic. No floating point for payroll.
7. NEVER hardcode credentials, API keys, demo passwords, or person names in `src/`.
8. NEVER change `src/lib/feature-gates.ts` to force payroll/institute ON in production. The gate opens only after the real payroll engine + tests exist (Phase 1 complete).
9. Do not rewrite whole files when an edit will do. Preserve existing code style, naming, comments and the `handle()` / `ApiError` / `validateBody()` patterns.
10. After EVERY change run, and report the output:
    ```
    npx tsc --noEmit
    npx eslint .
    npx next build
    npx prisma validate
    ```
    The task is NOT done until all four pass with zero errors.
11. One concern per commit. Commit message format: `fix(p1): <what> — <why>`.
12. If a task would require a destructive DB migration (dropping/renaming a column, new NOT NULL without default) on existing data — STOP and ask first. Propose a safe 2-step migration instead.
13. If a task is ambiguous, ask ONE clarifying question instead of guessing. Do not invent business rules (working days, leave accrual, OT multiplier) — ask.
14. Keep the existing API response shape (`{ ok, data, page, pageSize, total }`) and error shape (`{ error }`). Do not break the frontend contracts.
15. Stay in scope. Only touch files required for the current task. Don't refactor unrelated working code.
16. Money never leaves the API as a Number. Use serializeMoney() from src/lib/payroll/money.ts.
17. Never fabricate derived money (e.g. basic = gross * 0.5). Use the componentBreakdown snapshot or return null.
18. Leave days are Decimal(6,2). Never use float arithmetic on days or balances.
19. Any new balance/accrual logic must be a pure function in src/lib/leave/ with unit tests and no DB import. DB orchestration lives in a separate *-runner.ts.
20. Leave balance checks must run inside the same transaction as the write they guard.
21. Do not delete, rename or re-type an existing column in a migration without an explicit 3-step plan (add -> backfill -> drop) approved by me.

## Verification discipline

22. "Tests pass" is not evidence. Evidence is: (a) the unit is reachable from a real request path,
    (b) a grep shows the caller, (c) an integration test goes through the public entry point.
23. Never claim a feature complete based on unit tests of an unimported module.
24. Every summary must state the commit hash AND confirm it was pushed. Unpushed work does not exist.
25. Grep proofs must be case-correct and exclude the new names they are meant to distinguish from.
26. Delete one-off patch scripts before committing (patch-*.js, fix-*.js appeared in three rounds).
27. Report assumptions explicitly. Any business rule (OT multiplier, working days, accrual start)
    must be listed and marked PENDING until the client's CA confirms it.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
