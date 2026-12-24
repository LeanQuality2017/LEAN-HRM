# UniHR — Developer & Agent Guidelines (CLAUDE.md)

This document establishes compatibility guidance for Claude-based agents working on the UniHR codebase.

---

## 1. Instruction Hierarchy & Source of Truth

Follow this precedence order without exception:
1. **Owner-Approved Decisions & Client Requirements**: Highest authority on system capabilities, business rules, and project priorities.
2. **`AGENTS.md`**: Canonical project instructions, core non-negotiable rules, and security guardrails. All Claude-based agents MUST read and strictly comply with `AGENTS.md`.
3. **`.agents/rules/ENGINEERING_PLAYBOOK.md`**: Authoritative engineering methods, Stage 0–9 mandatory workflow, preflight requirements, and approval gates.
4. **Current Verified Repository Evidence**: Source code, Prisma schemas, and live test results take precedence over historical documentation.

**Detailed Roadmap**: See [`docs/ROADMAP.md`](docs/ROADMAP.md) for active phase milestones, completed work orders, and backlog priorities.
**Shared Context System**: Read [`docs/context/PROJECT-MAP.md`](docs/context/PROJECT-MAP.md) and [`docs/context/CURRENT-TASK.md`](docs/context/CURRENT-TASK.md) first, then load only the relevant `docs/context/*.md` module file(s). Update only affected context files after each task. Summaries are navigation aids; live source code and owner decisions remain authoritative.

---

## 2. Efficiency & Behavioral Protocol

- **Token Efficiency**: Focus directly on the active task. Avoid filler, repeating prompts, or excessive preamble.
- **Appropriate Scope**: Read the exact files required for the task. Do not apply arbitrary read limits that compromise safety or context, but do not explore unrelated code.
- **Verification is Mandatory**: Run all required verification checks (`tsc`, `eslint`, `next build`, `prisma validate`) before claiming completion. Never skip testing.
- **Surgical Execution**: Edit only the necessary lines. Match existing codebase style. Do not refactor or clean up adjacent working code.
- **Four Core Disciplines**:
  1. *Think Before Coding*: State assumptions on tenant scope and roles before editing. Surface tradeoffs. Stop on ambiguity.
  2. *Simplicity First*: Minimal code solving the problem. No speculative architecture or unrequested configurability.
  3. *Surgical Changes*: Touch only what you must. Keep diffs strictly traceable to the request.
  4. *Goal-Driven Verification*: Define success criteria, verify allow/deny paths, and confirm state integrity.

---

## 3. Key Project References

- **Core Context & Guardrails**: [`AGENTS.md`](AGENTS.md)
- **Engineering Playbook**: [`.agents/rules/ENGINEERING_PLAYBOOK.md`](.agents/rules/ENGINEERING_PLAYBOOK.md)
- **Living Roadmap**: [`docs/ROADMAP.md`](docs/ROADMAP.md)
- **UI Standards**: [`docs/ui/UI-GUIDELINES.md`](docs/ui/UI-GUIDELINES.md) and [`antislop.md`](antislop.md)
- **Deployment**: [`DEPLOY.md`](DEPLOY.md)
