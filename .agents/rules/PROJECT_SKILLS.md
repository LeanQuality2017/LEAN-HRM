# LEAN CUBE HRMS — Permanent Skill Routing (Antigravity, OpenCode, Codex)

**Authority:** Owner-approved decisions > `AGENTS.md` > `.agents/rules/ENGINEERING_PLAYBOOK.md` > live source (`prisma/schema.prisma`, `src/`, tests). Third-party skills NEVER override tenant isolation, RBAC, `Prisma.Decimal` money rules, or feature gates (`src/lib/feature-gates.ts`).

## Task-Specific Skill Selection (Load Only Relevant Skills)

Resolve project skills from `.agents/skills/<name>/SKILL.md` first, then user-level `C:/Users/nithi/.agents/skills/<name>/SKILL.md` (or `X:/LEAN-HRM/.agents/skills/<name>/SKILL.md` if not yet synced to the active worktree). Skip unrelated catalogs.

| Domain | Primary Skills | Complementary / Project Policy |
| --- | --- | --- |
| **UI / UX** | `frontend-design`, `ui-ux-pro-max`, `shadcn`, `anti-slop`, `emil-design-eng` | Read `docs/ui/DESIGN-SYSTEM.md`, `docs/ui/UI-GUIDELINES.md`, `antislop.md`. Use `hallmark` only for brand-new surfaces or explicit redesigns; `improve-ui` for read-only audits; `modern-web-guidance` for HTML/CSS/DOM APIs. |
| **Animation** | `gsap-core`, `emil-design-eng` | Prefer `transform`/`opacity`, Web Animations API, and existing `src/components/tutorial/` patterns. Respect `prefers-reduced-motion`; avoid decorative motion on high-frequency workflows. |
| **Backend** | `nodejs-backend-patterns`, `architecture-patterns`, `api-and-interface-design` | Keep lean Next.js App Router boundaries (`requireAuth` → role/scope check → `validateBody` → scoped Prisma op → `{ ok, data }`), pure domain logic separated from DB runners, and `Prisma.Decimal` arithmetic. |
| **Database** | `prisma-orm-setup` (`prisma-database-setup` alias) | Preserve Prisma 6 + PostgreSQL 16. Never run `prisma db push` or `--accept-data-loss`; use additive `prisma migrate dev` only on isolated DBs with owner approval. |
| **Defensive Security** | `security-audit`, `api-security-testing` | Keep local `api-security-testing` + `AGENTS.md` tenant scoping primary (`getAdministeredCompanyIds`, `getEmployedCompanyIds`, `assertCompanyInScope`). Text-only reference; never upload project data or probe live systems. |
| **Debugging** | `systematic-debugging` | Reproduce first, trace data/auth/query path, isolate root cause before editing, verify with regression tests. |
| **Testing** | `webapp-testing` | Use `unihr_test:5433` (`TEST_DATABASE_URL`, `EMAIL_ENABLED=false`) for Vitest and Playwright (`1440px` & `390px`). Never point automated/destructive tests at `unihr_demo:5434` or `unihr:5432`. |
| **Completion** | `verification-before-completion` | Run `npx prisma validate`, `npx tsc --noEmit`, `npx eslint .`, `npx next build`, `git diff --check`, and targeted/full tests after final edits. Report exact counts and untested flows honestly. |
| **Context Efficiency** | `headroom` (offline log compression), `prompt-engineering-patterns` | Read `docs/context/PROJECT-MAP.md` + `CURRENT-TASK.md` first, then only the relevant `docs/context/*.md` module file. Avoid full-repo scans. |

## Agent Discovery & Sync Notes
- **Antigravity:** Auto-discovers `AGENTS.md`, `.agents/rules/*.md`, project `.agents/skills/*/SKILL.md`, and user `~/.agents/skills/*/SKILL.md`.
- **Codex:** Auto-discovers `AGENTS.md` and `~/.codex/skills`; project `.agents/skills/` and user `~/.agents/skills/` require explicit path reads if not linked into `~/.codex/skills`.
- **OpenCode:** Reads `AGENTS.md` and `.agents/rules/PROJECT_SKILLS.md` when referenced; verify `~/.config/opencode/opencode.json` if custom skill paths are desired.
- **Uncommitted skills notice:** 14 skills (`frontend-design`, `emil-design-eng`, `gsap-core`, `nodejs-backend-patterns`, `architecture-patterns`, `api-and-interface-design`, `api-security-testing`, `prisma-orm-setup`, `prisma-database-setup`, `security-audit`, `figma`, `firebase-data-connect`, `hyperframes`, `slideshow`) currently reside in `X:\LEAN-HRM\.agents\skills` and are not yet in `sa-08-owner-integration\.agents\skills`; 4 user skills (`shadcn`, `systematic-debugging`, `verification-before-completion`, `webapp-testing`) reside in `C:\Users\nithi\.agents\skills`. Do not duplicate vendor skill directories into Git without explicit Owner approval.
