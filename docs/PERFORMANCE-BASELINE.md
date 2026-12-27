# LEAN CUBE HRMS — OPT-02 Performance Baseline

**Captured:** 2026-12-27 (Phase 3 — Step 3A & Step 3B)
**Baseline Commit:** `origin/main @ aa42481` (PR #60, unmodified source before OPT-02 code changes)
**Environment:** Windows localhost · Next.js `16.4.5` (Turbopack, `output: standalone`) · PostgreSQL `16` (`unihr_test:5433`, `unihr_tester`, `EMAIL_ENABLED=false`) · Standalone server on isolated `127.0.0.1:3005`.
**Lab vs. Field Scope Note:** All timings and Web Vitals below are **controlled localhost lab measurements** on synthetic/seeded data (`companies=3`, `users=90`, `employees=64`, `students=6`, `feePayments=5`, `payrolls=7`, `attendances=22`, `leaveRequests=4`, `auditLogs=10,885`, plus synthetic `N=150` scaling benchmarks cleaned up in `afterAll`). They do not substitute for production VPS real-user field telemetry (`CrUX`/RUM).

---

## 1. Baseline Bundle Sizes (`npx next build`, `108/108` Routes)

- **Static assets total:** `97` chunks · `4,551,749 B` raw / `1,269,349 B` gzip JS · `149,205 B` raw / `24,944 B` gzip CSS.
- **Heaviest single chunk:** `static/chunks/2nraq7i4qre18.js` = `922,900 B` raw / `270,407 B` gzip (caused by client components under `/institute/students` value-importing server-tainted `student-directory.ts`, `student-documents.ts`, and `student-validation.ts`).

| Route | Client JS Chunks | Client JS (Raw) | Client JS (Gzip) |
| --- | ---: | ---: | ---: |
| `/institute/students` | 24 | `2,283,015 B` | `675,655 B` |
| `/employees` | 23 | `1,329,907 B` | `401,134 B` |
| `/attendance` | 22 | `1,285,348 B` | `390,432 B` |
| `/institute/fees` | 22 | `1,281,254 B` | `388,771 B` |
| `/leaves` | 21 | `1,278,627 B` | `389,428 B` |
| `/company-mail` | 20 | `1,275,531 B` | `388,928 B` |
| `/settings/payroll/salary-structures` | 21 | `1,196,028 B` | `351,260 B` |
| `/dashboard` | 21 | `1,138,471 B` | `345,990 B` |
| `/payroll` | 20 | `1,116,323 B` | `338,668 B` |
| `/audit` | 19 | `1,100,446 B` | `336,736 B` |
| `/login` | 11 | `710,615 B` | `220,156 B` |

---

## 2. Baseline API & Loader Query Counts / Payload Sizes

### 2.1 Seeded Baseline (`unihr_test:5433`, median of 3 runs)

| Endpoint / Loader | Queries | DB Time | Total Time | Payload Bytes |
| --- | ---: | ---: | ---: | ---: |
| `loadOwnerDashboardData(SA, all)` | 25 | `57 ms` | `14.27 ms` | `5,853 B` |
| `GET /api/students/directory` | 21 | `69 ms` | `71.91 ms` | `6,536 B` |
| `queryStudentDirectory(null)` | 18 | `19 ms` | `25.32 ms` | `6,517 B` |
| `GET /api/employees/directory` | 15 | `25 ms` | `37.03 ms` | `21,174 B` |
| `queryEmployeeDirectory(SA)` | 12 | `13 ms` | `22.76 ms` | `21,155 B` |
| `GET /api/payroll` | 11 | `0 ms` | `10.34 ms` | `7,568 B` |
| `GET /api/fees/dashboard` | 10 | `9 ms` | `14.93 ms` | `3,455 B` |
| `GET /api/leaves/balance` | 9 | `1 ms` | `12.98 ms` | `1,011 B` |
| `GET /api/students` | 9 | `2 ms` | `16.09 ms` | `13,478 B` |
| `GET /api/assessments` | 8 | `0 ms` | `7.59 ms` | `1,878 B` |
| `GET /api/company-mail/status` | 8 | `0 ms` | `9.57 ms` | `889 B` |
| `GET /api/attendance` | 8 | `2 ms` | `10.22 ms` | `13,963 B` |
| `GET /api/employees` | 7 | `7 ms` | `17.51 ms` | `47,577 B` |
| `GET /api/placements/dashboard` | 7 | `2 ms` | `6.36 ms` | `295 B` |
| `GET /api/dashboard/owner-financials` | 7 | `3 ms` | `8.54 ms` | `1,105 B` |
| `GET /api/fees` | 6 | `5 ms` | `10.07 ms` | `3,975 B` |
| `GET /api/attendance/regularisation` | 6 | `2 ms` | `8.77 ms` | `610 B` |
| `GET /api/audit` | 6 | `1 ms` | `7.76 ms` | `12,376 B` |
| `GET /api/announcements` | 6 | `0 ms` | `7.58 ms` | `1,411 B` |
| `GET /api/notifications` | 5 | `2 ms` | `5.77 ms` | `7,334 B` |
| `GET /api/company-mail/messages` | 5 | `0 ms` | `4.25 ms` | `54 B` |
| `GET /api/auth/mfa` | 5 | `3 ms` | `6.08 ms` | `121 B` |
| `GET /api/attendance/late-punches` | 4 | `0 ms` | `5.89 ms` | `31 B` |

### 2.2 Synthetic `N=150` Scaling Baseline (`opt02_bench_*`, cleaned in `afterAll`)

| Endpoint / Loader (`N=150`) | Queries | DB Time | Total Time | Payload Bytes |
| --- | ---: | ---: | ---: | ---: |
| `GET /api/students` (unbounded) | 11 | `7 ms` | `38.26 ms` | **`407,175 B`** |
| `GET /api/fees` (unbounded) | 9 | `1 ms` | `19.75 ms` | **`141,515 B`** |
| `GET /api/employees` (unbounded) | 8 | `3 ms` | `17.91 ms` | **`119,395 B`** |
| `GET /api/students/directory` | 23 | `24 ms` | `39.57 ms` | `19,964 B` |
| `GET /api/fees/dashboard` | 17 | `21 ms` | `33.22 ms` | `15,564 B` |
| `GET /api/employees/directory` | 13 | `16 ms` | `28.31 ms` | `20,208 B` |
| `loadOwnerDashboardData(SA, benchCo)` | 25 | `49 ms` | `13.16 ms` | `5,675 B` |

---

## 3. Standalone Lab CWV, Network Duplication & Responsive Baseline (`:3005`)

- **All 11 probed routes (`/login` + 10 `(app)` pages):** `200 OK`, `0px` horizontal overflow (`1440x900` & `390x844`), `0` console/page/server errors.
- **Confirmed runtime regressions:**
  - `/company-mail`: fired duplicate `GET /api/company-mail/status` (`x2`) and `GET /api/company-mail/messages?page=1&pageSize=20` (`x2`) on every cold, warm, and mobile mount.
  - `/audit`: fired `GET /api/audit?page=1&pageSize=25` immediately on mount despite SSR `initialLogs` + `initialTotal`, with `CLS = 0.0253` (desktop) / `0.0399` (mobile).
  - `/employees` search + quick-profile interaction: **`CLS = 0.1325`** (above `0.1` target), `maxEventDuration = 72 ms`.
  - Cold desktop LCP highlights: `/institute/students` `496 ms` (`2.69 MB` decoded), `/company-mail` `352 ms`, `/settings/payroll/salary-structures` `292 ms`, `/employees` `280 ms`, `/dashboard` `272 ms` (`500 ms` mobile).
  - JS Heap across 8 route transitions: `27.82 MB` (`/dashboard`) → `57.57 MB` (`/audit`) → `50.16 MB` (`/dashboard`).

---

## 4. Step 3B Read-Only `EXPLAIN (ANALYZE, BUFFERS)` Summary

- **`Notification` (`ORDER BY createdAt DESC LIMIT 10`):** Hit `Bitmap Index Scan` on `Notification_userId_isRead_idx` (`206` index rows) + `Bitmap Heap Scan` (`154` shared buffer pages, `4.623 ms`) + top-N heapsort (`4.688 ms` total) because no `(userId, createdAt)` index exists.
- **`AuditLog` (`10,885+` rows, filtered by `userId ORDER BY createdAt DESC LIMIT 25`):** Uses `AuditLog_userId_idx` followed by an in-memory `Sort` on `createdAt DESC` because no `(userId, createdAt)` composite index exists.
- **Small seeded tables (`Employee=64`, `Student=6`, `LeaveRequest=4`, `DailyWorkReport=16`, `FeePayment=5`):** PostgreSQL planner naturally uses 1–4 page `Seq Scan`s at tiny row counts; composite indexes are justified for production scale (`10k+` rows) and documented with write trade-offs in [`OPT-02-PERFORMANCE-AUDIT.md`](OPT-02-PERFORMANCE-AUDIT.md).

---

*For final OPT-02 before/after bundle, API/DB payload, CWV/CLS, duplicate-call, and heap measurements, see [`OPT-02-PERFORMANCE-AUDIT.md`](OPT-02-PERFORMANCE-AUDIT.md).*
