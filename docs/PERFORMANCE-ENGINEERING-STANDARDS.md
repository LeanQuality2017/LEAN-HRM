# LEAN CUBE HRMS — Performance Engineering Standards

**Established:** 2026-12-27 (`OPT-02`)
**Scope:** Mandatory performance practices for all future PRs and phases (`OPT-03`–`OPT-09` and feature work), complementary to `AGENTS.md`, `.agents/rules/ENGINEERING_PLAYBOOK.md`, and `.agents/rules/PROJECT_SKILLS.md`.

---

## 1. Non-Negotiable Principles

1. **Measure before and after:** Every performance-sensitive change records before/after evidence (query count, payload size, bundle size, or lab CWV) using isolated `unihr_test:5433` and production standalone builds (`npx next build`), never `next dev` timings.
2. **Security & correctness first:** Never weaken `requireAuth()`, company/institute scoping (`getAdministeredCompanyIds` vs `getEmployedCompanyIds`), `EXCLUDE_OWNER_EMPLOYEE_WHERE`, `no-store` headers on private data, `Prisma.Decimal` / `serializeMoney()`, or transactional/advisory locks for speed.
3. **Lab vs. Field discipline:** Localhost standalone measurements verify regressions and relative improvements; never claim real-user field performance solely from localhost benchmarks.

---

## 2. Database & Prisma Standards

- **Zero avoidable N+1 loops:** Never run per-item `findUnique`/`findFirst`/`upsert` inside loops or `$transaction` when batch `IN (...)` preloading (`loadBatchAttendanceInputs`, `preloadBiometricBatchContext`, `createMany`) can run in `O(1)` queries.
- **Push aggregations to PostgreSQL:** Use `db.<model>.groupBy`, `aggregate`, or parameterized `$queryRaw` `GROUP BY` / `SUM(CASE ...)` (returning `NUMERIC` converted to `Prisma.Decimal`) instead of loading unbounded history rows into Node.js memory.
- **Select only required columns:** Never use `include: { relation: true }` or fetch large JSON columns (`rawJson`, address/emergency JSON blobs) when scalar `select` suffices.
- **Parallelize independent reads:** Use `Promise.all` for independent queries in Route Handlers and Server Components; never introduce sequential waterfalls unless a query depends on the previous result.
- **Keep transactions short:** Pre-compute read-only lookups outside `$transaction` whenever locking semantics do not require in-tx reads; keep advisory locks and `FOR UPDATE` / `FOR KEY SHARE` strictly inside the atomic write boundary.
- **Index proposals:** Justify new indexes with `EXPLAIN (ANALYZE, BUFFERS)` and document read-gain vs. write/storage trade-offs. Schema changes require explicit Owner approval and additive migrations (`prisma migrate dev`), never `prisma db push`.

---

## 3. API & Pagination Standards

- **Bounded pagination on list routes:** List `GET` endpoints use `parseDiscretePaginationParams` (`src/lib/pagination.ts`) with default `pageSize = 25` and allowed sizes `[10, 25, 50, 100]` (preserving existing endpoints like `/api/students/directory` `default 20` with `[10, 20, 25, 50, 100]` for contract compatibility), returning `{ ok: true, data, page, pageSize, total }`.
- **Dedicated lightweight dropdown lookups:** Picker/combobox UIs must use bounded searchable lookup routes (e.g. `/api/employees/managers`, `/api/students/lookup` with `take <= 50`) instead of full list endpoints.
- **No silent truncation on exports or scans:** Export routes must use cursor-batched pagination (`cursor: { id }, skip: 1`) up to explicit `MAX_EXPORT_ROWS` (`10,000`), returning `400` with guidance to narrow filters rather than silently dropping trailing rows.
- **Preserve privacy on errors & logs:** Use `parseJsonBody(req)` + `validateBody()`, `redactErrorForLog()`, and `Cache-Control: private, no-store` on all sensitive endpoints.

---

## 4. Next.js 16 App Router & Frontend Standards

- **Protect the client boundary:** Never import server modules (`@/lib/db`, `@/lib/api-auth`, `@prisma/client`, `next-auth`, PDF/Excel builders) into `'use client'` files — extract pure client-safe `*-policy.ts` / `*-schemas.ts` modules for shared constants, types, and Zod schemas.
- **Code-split heavy UI on demand:** Lazy-load secondary drawers, non-default tabs, charting libraries, and overlay providers (`TutorialLayer`, `MissionPanel`, `LearningHubDialog`, `OnboardingDialog`) via `next/dynamic(..., { ssr: false })`.
- **No duplicate mount fetches or un-debounced search:** When a Server Component supplies `initialData` + `initialTotal`, client components must skip redundant initial `fetch` on mount. Search inputs must debounce (`>= 250–300ms`) and cancel stale requests via `AbortController`.
- **Stabilize layouts & dialogs:** Keep existing rows rendered (with subtle pending opacity) during search/filter refetches rather than collapsing tables to shorter skeletons (`CLS <= 0.1`). Lift row edit/profile/document dialogs to a single directory-level instance instead of mounting `N` dialogs and `useForm` hooks per table row.
- **Fonts, images & streaming:** Preload only fonts actively rendered across protected pages (`outfit.woff2`); set explicit `width`, `height`, and `decoding="async"` on `<img>`; provide lightweight `loading.tsx` boundaries on `(app)` routes.

---

## 5. Engineering Targets & Ongoing Review Gate

| Metric | Target | Verification Method |
| --- | --- | --- |
| **LCP** (lab standalone) | `<= 2.5s` | Isolated `.next/standalone` Playwright/CDP |
| **INP / interaction** | `<= 200ms` | Real filter/drawer/tab event duration |
| **CLS** | `<= 0.1` | Cold, warm, and interactive layout shifts |
| **N+1 queries** | `0` avoidable loops | Prisma `$on('query')` test assertions |
| **List endpoints** | Bounded (`<= 100`/page) | Contract + pagination integration tests |
| **Mobile & Console** | `0px` overflow, `0` errors | `1440px` & `390px` Playwright checks |

**Lightweight Per-Change Requirement (Future PRs):**
- Run targeted query-count / bundle / lint checks on modified modules during feature work (without requiring a full 30+ minute Playwright suite after every small edit).
- Run full consolidated verification (`prisma validate`, `tsc --noEmit`, `eslint .`, `vitest run`, `next build`, and full Playwright) before phase sign-off and release candidates.
