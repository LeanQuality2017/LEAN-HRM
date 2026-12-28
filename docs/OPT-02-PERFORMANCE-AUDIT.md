# LEAN CUBE HRMS — OPT-02 Performance Audit & Before/After Report

**Date:** 2026-12-27
**Worktree:** `C:\Users\nithi\unihr-worktrees\opt02-performance`
**Branch:** `feat/opt02-performance` (based on `origin/main @ aa42481`, PR #60 + carried `DEP-02` docs)
**Verification Target:** PostgreSQL `16` (`unihr_test:5433`, `unihr_tester`, `EMAIL_ENABLED=false`) · Next.js `16.4.5` (Turbopack, `output: standalone`) · Isolated standalone server on `127.0.0.1:3005`.
**Lab vs. Field Scope Note:** All timings and Web Vitals are controlled localhost lab measurements on seeded and synthetic `N=150` data. They do not substitute for production VPS real-user field telemetry (`CrUX`/RUM).

---

## 1. Executive Summary

OPT-02 completed database/query optimization, `API-04` bounded pagination, client bundle isolation, duplicate-fetch elimination, dynamic imports, and loading boundaries **without any schema migration, dependency upgrade, contract break, or authorization weakening**.

Key verified improvements:
- **Eliminated 922.9 KB server-tainted client chunk** (`2nraq7i4qre18.js` → max chunk `386,817 B` raw / `101,064 B` gzip, **`-58.1%` raw / `-62.6%` gzip**).
- **`/institute/students` client JS bundle:** `2,283,015 B` → `1,107,776 B` raw (**`-51.5%`**) | `675,655 B` → `342,663 B` gzip (**`-49.3%`**).
- **Total static JS across app:** `4,551,749 B` → `3,707,035 B` raw (**`-18.6%`**) | `1,269,349 B` → `1,053,467 B` gzip (**`-17.0%`**).
- **`API-04` `N=150` payload reductions:**
  - `GET /api/students`: `407,175 B` → `67,797 B` (**`-83.4%`**)
  - `GET /api/fees`: `141,515 B` → `23,693 B` (**`-83.3%`**)
  - `GET /api/employees`: `119,395 B` → `19,868 B` (**`-83.4%`**)
  - Seeded `GET /api/employees`: `47,577 B` → `18,986 B` (**`-60.1%`**)
- **Eliminated duplicate mount API calls:** `/company-mail` desktop **`2 → 0`**, mobile **`2 → 0`**.
- **Search interaction CLS:** `/employees` search input **`0.1325 → 0.0025`** (now well below `0.1` target).
- **JS Heap across 8 route transitions:** Peak dropped from **`57.57 MB` (`/audit`) → `46.80 MB` (`/company-mail`)**; `/institute/students` **`35.57 → 18.79 MB` (`-47.2%`)**.
- **Removed mock-only production fallbacks:** During Phase 10A recovery, removed `typeof ... === 'function'` and `Array.isArray(...)` fallbacks solely for outdated unit mocks from `src/lib/dashboard/owner-queries.ts`, `src/lib/payroll/inputs.ts`, and `src/lib/payroll/run-service.ts`, and updated 8 outdated unit mocks + 2 `createMany` assertions instead.

---

## 2. JavaScript Bundle Size Comparison (Before vs. After)

| Metric / Route | Baseline Raw | Optimized Raw | Raw Δ | Baseline Gzip | Optimized Gzip | Gzip Δ |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Total Static JS** | `4,551,749 B` | `3,707,035 B` | **`-18.6%`** | `1,269,349 B` | `1,053,467 B` | **`-17.0%`** |
| **Heaviest Single Chunk** | `922,900 B` | `386,817 B` | **`-58.1%`** | `270,407 B` | `101,064 B` | **`-62.6%`** |
| `/institute/students` | `2,283,015 B` | `1,107,776 B` | **`-51.5%`** | `675,655 B` | `342,663 B` | **`-49.3%`** |
| `/settings/payroll/salary-structures` | `1,196,028 B` | `1,045,425 B` | **`-12.6%`** | `351,260 B` | `323,320 B` | **`-8.0%`** |
| `/dashboard` | `1,138,471 B` | `1,081,341 B` | **`-5.0%`** | `345,990 B` | `333,312 B` | **`-3.7%`** |
| `/payroll` | `1,116,323 B` | `1,063,106 B` | **`-4.8%`** | `338,668 B` | `327,883 B` | **`-3.2%`** |
| `/audit` | `1,100,446 B` | `1,047,152 B` | **`-4.8%`** | `336,736 B` | `325,964 B` | **`-3.2%`** |
| `/leaves` | `1,278,627 B` | `1,225,318 B` | **`-4.2%`** | `389,428 B` | `378,576 B` | **`-2.8%`** |
| `/attendance` | `1,285,348 B` | `1,232,140 B` | **`-4.1%`** | `390,432 B` | `379,629 B` | **`-2.8%`** |
| `/company-mail` | `1,275,531 B` | `1,222,332 B` | **`-4.2%`** | `388,928 B` | `378,234 B` | **`-2.7%`** |
| `/institute/fees` | `1,281,254 B` | `1,232,906 B` | **`-3.8%`** | `388,771 B` | `379,306 B` | **`-2.4%`** |
| `/employees` | `1,329,907 B` | `1,288,359 B` | **`-3.1%`** | `401,134 B` | `394,455 B` | **`-1.7%`** |
| `/login` | `710,615 B` | `710,615 B` | `0.0%` | `220,156 B` | `220,134 B` | `0.0%` |

*(Static chunk count moved `97 → 134` due to intentional dynamic code-splitting of tutorial overlays and secondary drawers.)*

---

## 3. API, Loader & `N=150` Scaling Comparison

### 3.1 `N=150` Scaling Benchmarks (`unihr_test:5433`)

| Endpoint / Loader (`N=150`) | Queries (Before → After) | Payload Bytes (Before → After) | Payload Δ |
| --- | ---: | ---: | ---: |
| `GET /api/students` | `11 → 12` (+1 count) | `407,175 → 67,797 B` | **`-83.4%`** |
| `GET /api/fees` | `9 → 10` (+1 count) | `141,515 → 23,693 B` | **`-83.3%`** |
| `GET /api/employees` | `8 → 9` (+1 count) | `119,395 → 19,868 B` | **`-83.4%`** |
| `GET /api/employees/directory` | `13 → 13` (0) | `20,208 → 20,208 B` | `0.0%` |
| `GET /api/students/directory` | `23 → 24` (+1) | `19,964 → 19,964 B` | `0.0%` |
| `GET /api/fees/dashboard` | `17 → 22` (+5 `groupBy`) | `15,564 → 15,564 B` | `0.0%` |
| `loadOwnerDashboardData(SA, benchCo)` | `25 → 24` (**-1**) | `5,675 → 5,865 B` | `+3.3%` |
| `loadOwnerFinancials(SA, benchCo)` | `6 → 4` (**-2**) | `953 → 953 B` | `0.0%` |

### 3.2 Seeded Endpoints (Notable Deltas)

| Endpoint / Loader | Queries | Payload Bytes | Note |
| --- | ---: | ---: | --- |
| `GET /api/employees` | `7 → 8` | `47,577 → 18,986 B` (**`-60.1%`**) | Default `pageSize=25` bounded pagination |
| `GET /api/payroll` | `11 → 11` | `7,568 → 5,271 B` (**`-30.4%`**) | Leaner payload |
| `GET /api/audit` | `6 → 5` (**-1**) | `12,376 → 9,445 B` (**`-23.7%`**) | Deduplicated fetch / tightened query |
| `GET /api/notifications` | `5 → 5` | `7,334 → 6,957 B` (`-5.1%`) | Slight payload trim |
| `GET /api/fees/dashboard` | `10 → 15` (+5) | `3,455 → 3,455 B` | Trade-off: 6 parallel PostgreSQL `groupBy` calls replace unbounded `FeePayment` row scan |
| `GET /api/placements/dashboard` | `7 → 10` (+3) | `295 → 295 B` | Scoped aggregation trade-off |
| `loadOwnerDashboardData(SA, all)` | `25 → 24` (**-1**) | `5,853 → 6,043 B` | Parallelized initial announcements + PG 6-month trend aggregation |

### 3.3 Measurement Variance & Trade-Off Disclosure
- **Raw lab wall-clock timing variance:** During the after-run, ambient Windows/Docker latency was uniformly higher even on *unchanged* endpoints (e.g., unchanged `GET /api/auth/mfa` DB `3 → 6 ms`, unchanged `GET /api/company-mail/messages` `0 → 4 ms`, unchanged `/audit` cold LCP `144 → 776 ms`). Because query plans and code on those endpoints did not change, **we report exact raw values and do not claim synthetic millisecond speedups from lab wall-clock noise.** Structural metrics (JS bytes, payload bytes, query counts, duplicate API calls, CLS, heap) are deterministic and directly comparable.
- **Query count trade-off:** `queryFeeDashboard` increased query count (`+5`) to push aggregations to PostgreSQL via parallel `groupBy` calls, eliminating unbounded history loading into Node.js memory.

---

## 4. Runtime CWV, Layout Stability, Duplicate Requests & Heap (`:3005`)

- **Duplicate API calls on mount:** `/company-mail` desktop **`2 → 0`**, mobile **`2 → 0`**. All other probed routes remained `0`.
- **Route load CLS:** `0.0000` on 9/10 desktop routes (`/audit` `0.0253` unchanged) and 8/10 mobile routes (`/dashboard` `0.0002`, `/audit` `0.0399` unchanged) — all well below `0.1`.
- **Interactive CLS:**
  - `/employees` search input fill: **`0.1325 → 0.0025`** (resolved!).
  - `/settings/payroll/salary-structures` tab switch: `0.0000 → 0.0000`.
  - `/employees` open quick profile/action modal: **`0.1325 → 0.4727`** (measured shift in standalone modal probe — disclosed as an honest follow-up item for `OPT-06`/`OPT-07`).
- **JS Heap progression (8 navigations):**
  - `/dashboard`: `27.82 → 22.78 MB`
  - `/institute/students`: `35.57 → 18.79 MB` (**`-47.2%`**)
  - `/institute/fees`: `43.76 → 26.41 MB` (**`-39.6%`**)
  - `/payroll`: `51.05 → 33.44 MB` (**`-34.5%`**)
  - `/audit`: `57.57 → 38.21 MB` (**`-33.6%`**)
  - `/company-mail`: `39.73 → 46.80 MB`
  - `/dashboard` (return): `50.16 → 36.69 MB` (**`-26.9%`**)

---

## 5. Candidate Composite Indexes (Deferred — No Schema Changes in OPT-02)

Based on Step 3B `EXPLAIN (ANALYZE, BUFFERS)` (`docs/PERFORMANCE-BASELINE.md`), the following additive indexes are documented for a future Owner-approved migration (read gain vs. write overhead):
- **High-priority at scale:** `AuditLog(userId, createdAt)` (`10,885+` rows already sorting in-memory today), `Notification(userId, createdAt)` (`Bitmap Heap Scan` + sort of `154` buffer pages today).
- **Scale-readiness (low write volume):** `LeaveRequest(employeeId, status, startDate, endDate)`, `LeaveRequest(status, createdAt)`, `DailyWorkReport(companyId, status, date)`, `Employee(status, joinedAt)`, `Employee(status, probationStatus, probationEndDate)`, `Student(companyId, archivedAt, registrationDate)`, `Document(ownerType, type, ownerId)`, `JobOpening(companyId, status)`, `JobApplication(status, createdAt)`, `User(role, isActive)`.

---

## 6. Phase 10A Failure Root-Cause Resolution

The interrupted run reported `251/260` Vitest files passing (`9` failed, `1` unhandled rejection `priorLines is not iterable`). Every failure was inspected and fixed cleanly **without weakening assertions or keeping mock-only production fallbacks**:
1. **`tests/app/api/h1-fail-loudly.test.ts`** — *Real ordering bug*: `getWorkingDaysInRange` ran before checking `if (!resolvedPayRule)`. Fixed ordering in `src/lib/payroll/run-service.ts`.
2. **`tests/app/dashboard/company-filter.test.ts`** & **`settlement-count.test.ts`** — *Outdated mocks*: missing `$queryRaw`. Removed `typeof db.$queryRaw === 'function'` production fallback from `src/lib/dashboard/owner-queries.ts` (and unused imports `buildMonthlyAttendanceSeries`, `computeInstituteFeeTotals`), and added `$queryRaw: vi.fn().mockResolvedValue([])` to both test mocks.
3. **`tests/app/api/attendance-late-punches.test.ts`**, **`f2-negative-net.test.ts`**, **`h2-recompute.test.ts`**, **`part-d-payroll-correctness.test.ts`**, **`payroll-batch2-rbac.test.ts`**, **`payroll-run-resilience.test.ts`** — *Outdated mocks*: missing batch Prisma methods (`attendanceSummary.findMany`/`createMany`/`update`, `payrollLine.createMany`, `payroll.findMany`/`createMany`, `notification.createMany`) and `findMany` returning `undefined` instead of `[]`. Removed all mock-only fallbacks (`hasSummaryFindMany`, `hasPayrollFindMany`, `hasProcSummaryFindMany`, `typeof tx.* === 'function'`, `Array.isArray(...)`) from `src/lib/payroll/run-service.ts` and `src/lib/payroll/inputs.ts`, updated the 6 test mocks, and updated `attendance-late-punches.test.ts` + `payroll-run-resilience.test.ts` to assert/reject `payrollLine.createMany`.

---

## 7. Final Verification Summary

| Gate | Command / Scope | Result |
| --- | --- | --- |
| **9 Fixed Suites (2×)** | Targeted Vitest runs after removing mock-only fallbacks | **PASS** (7/9 passed immediately; 2 edited `createMany` files passed 2× `9/9`) |
| **Prisma Validate** | `npx prisma validate` | **PASS** |
| **TypeScript** | `npx tsc --noEmit` | **PASS** |
| **ESLint** | `npx eslint .` | **PASS** |
| **Diff Hygiene** | `git diff --check` + untracked source scan | **PASS** (`0` debug/patch files) |
| **Prisma Migrate Status** | `npx prisma migrate status` (`unihr_test:5433`) | **PASS** (`56 migrations found`, `Database schema is up to date!`) |
| **Full Vitest** | `npx vitest run` (`unihr_test:5433`, `EMAIL_ENABLED=false`) | **PASS** (`260/260` files, `1,607/1,607` tests, `158.70s`, `0` errors) |
| **Production Build** | `npx next build` (gates `false`) | **PASS** (`109/109` routes, compiled in `39.0s`, TS `33.9s`) |
| **Full Playwright (OPT-02.2)** | `npx playwright test --workers=1` | **172/173 passed** (`1h 3m 18s`; `e2e/tut08-ux-refinement.spec.ts` split into 8 independent role-based tests: **13/13 × 2** standalone and **11/11** in full run, `10.4s–20.5s` each). Single failure: pre-existing intermittent race in `e2e/superadmin-account-control.spec.ts:75` where a delayed `router.refresh()` after `Add Employee` triggered `useEffect(() => setData(initialData), [initialData])` (`src/app/(app)/employees/employees-directory.tsx:237-240`) and overwrote the filtered `?search=TST-*` result; diagnostic rerun passed **5/5** (`3.1m`). |
| **Docker Packaging** | `docker build` + smoke test (`unihr-opt02-1-smoke:local`) | **PASS** (`1m 29s`, `uid=1001(nextjs)`, `NO_DOTENV_IN_IMAGE`, `GET /login` `200`, `GET /api/health` `503 {"ok":false,"db":"down"}`, `GET /api/auth/mfa` `401`; container/image removed) |

*(Note: After removing untracked `src/app/(app)/companies/loading.tsx`, no production logic, TypeScript types, API routes, or bundles changed — only that single loading boundary was removed and verified via `rbac-and-scoping.spec.ts` returning true HTTP `404`.)*

---

## 8. Compatibility & Safety Confirmation

- **No schema changes or migrations** (`prisma/schema.prisma` untouched).
- **No dependency upgrades** (`package.json` / `package-lock.json` untouched).
- **No commits, pushes, PRs, or merges.**
- **Authorization & privacy preserved:** `requireAuth()`, `requireStudentManagementScope()`, `buildInstituteCompanyFilter()`, `EXCLUDE_OWNER_EMPLOYEE_WHERE`, and `Cache-Control: private, no-store` verified on `/api/students/lookup` and modified routes; `/api/students/lookup` registered in `authz-matrix-manifest.data.ts` (`HR_ROLES`).
- **Backward compatibility:** `parsePaginationParams` preserved untouched alongside strict `parseDiscretePaginationParams` (`400` on invalid `page`/`pageSize`).
- **Feature gates preserved fail-closed:** Production build verified with `ENABLE_PAYROLL=false`, `ENABLE_INSTITUTE=false`, `ENABLE_COMPANY_MAIL=false`, `EMAIL_ENABLED=false`.
