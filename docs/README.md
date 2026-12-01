# UniHR Documentation Index

Welcome to the **UniHR (LEAN-HRM)** documentation hub. This directory contains architectural specifications, business decision registers, operational handbooks, and compliance archives for the platform.

> Historical-document notice: Documents in archive/ and ../hrms-audit-validation/ are preserved historical records. Their findings, counts, line references, and remediation instructions reflect past snapshots and are not current guidance. Revalidate them against ROADMAP.md, AGENTS.md, the Engineering Playbook, and current repository evidence; do not execute historical instructions without current owner approval.

---

## 📚 Core Documentation Index

### 1. Architecture & System Overview
- **[`DEVELOPER-HANDOVER.md`](./DEVELOPER-HANDOVER.md)**: **Start here.** Comprehensive architecture map, multi-company model, tech stack baseline, API directory, runtime contracts, and local development onboarding.
- **[`ui/UI-GUIDELINES.md`](./ui/UI-GUIDELINES.md)**: Primary UniHR UI standard covering visual consistency, design tokens, responsive tables, accessible forms, modals, and UX quality.

### 2. Planning & Business Rules
- **[`ROADMAP.md`](./ROADMAP.md)**: **Single Source of Truth for Roadmap & Plan Changes.** Tracks active priorities (P7 UI screens), upcoming backlog (P8–P10), completed milestones (P1–P6), and the official Plan Change Log whenever the Owner adjusts directives.
- **[`PAYROLL-DECISIONS.md`](./PAYROLL-DECISIONS.md)**: Business rule and statutory decisions register (K1–K10): LOP divisor, OT multiplier, PF/ESI caps, PT state slabs, TDS regimes, and settlement rules.

### 3. Root Guidance & Agent Rules
- **[`../README.md`](../README.md)**: Main project overview, feature summary, tech stack, and quick start setup.
- **[`../AGENTS.md`](../AGENTS.md)**: Canonical agent instructions, core non-negotiable constraints, database isolation gates, and tenant scoping rules.
- **[`../.agents/rules/ENGINEERING_PLAYBOOK.md`](../.agents/rules/ENGINEERING_PLAYBOOK.md)**: Stage 0–9 mandatory engineering workflow, preflight requirements, and approval gates.
- **[`../CLAUDE.md`](../CLAUDE.md)**: Compatibility guide for Claude-based agents routing to `AGENTS.md` and the Engineering Playbook.
- **[`../antislop.md`](../antislop.md)**: UI craft rules ensuring clean, functional interfaces devoid of bloated AI patterns.
- **[`../DEPLOY.md`](../DEPLOY.md)**: Production deployment guide, Docker Compose orchestration, PostgreSQL 16 containerization, and environment security.

---

## 📂 Specialized & Historical Directories

- **[`docs/archive/`](./archive/)**: Superseded and historical reports preserved for audit records (including historical code audits and verification reports). Historical documents are retained for context and do not represent current verification counts.
- **[`../hrms-audit-validation/`](../hrms-audit-validation/)**: 11 historical evidence registers from the baseline security and multi-tenant audit *(Protected by project guardrails: never modify or delete historical evidence)*.
- **[`../.agents/skills/`](../.agents/skills/)**: Skill definitions (including `modern-web-guidance`) for agents working with modern web and accessibility standards.
- **[`../my-ai-skills/`](../my-ai-skills/)**: Optional design resources (such as `motionsites-web-builder` for UI motion inspiration).
