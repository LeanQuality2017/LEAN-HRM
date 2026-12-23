# Training Batch 2A Handover & Schema Notes

**Owner:** Students & Training Management (Batch 2A)  
**Target for Schema Owner (OpenCode):** `prisma/schema.prisma` (not modified in Batch 2A)

---

## 1. Schema Adjustment Needed for Same-Batch Rejoining & Transfer History

- **Current constraint:** `StudentEnrollment` in `prisma/schema.prisma` has `@@unique([studentId, batchId])`.
- **Impact:**
  - When a student drops out of a batch (`status = 'DROPPED'`) and later rejoins the **exact same batch**, or transfers `Batch A -> Batch B -> Batch A`, PostgreSQL's `@@unique([studentId, batchId])` prevents inserting a second `StudentEnrollment` row for `(studentId, batchId)`.
  - Currently, `enrollStudentInBatchTx` / `updateStudentEnrollmentTx` in `src/lib/institute/student-training.ts` reactivates the existing row while preserving prior `dropReason` in `remarks` and logging permanent `AuditLog` entries (`STUDENT_ENROLLMENT_CREATE` / `STUDENT_ENROLLMENT_UPDATE` with `fromEnrollmentId`, `fromBatchId`, `toBatchId`).
- **Recommended schema change (for OpenCode when editing `prisma/schema.prisma`):**
  1. Replace `@@unique([studentId, batchId])` with a non-unique `@@index([studentId, batchId])` in `prisma/schema.prisma`.
  2. Add a PostgreSQL partial unique index in the next migration:
     ```sql
     CREATE UNIQUE INDEX "StudentEnrollment_studentId_batchId_active_key"
     ON "StudentEnrollment"("studentId", "batchId")
     WHERE "status" = 'ACTIVE';
     ```
  3. Optionally add `transferredFromEnrollmentId String?` on `StudentEnrollment` for direct relational linking between transfer hops.
  4. Once applied, `enrollStudentInBatchTx` / `updateStudentEnrollmentTx` can insert a fresh `ACTIVE` row instead of updating the historical `DROPPED` row.

---

## 2. Shared Files Modified in Batch 2A (Training & Fee Permissions Only)
- `src/app/api/enroll/route.ts`: Legacy `POST /api/enroll` now delegates to `enrollStudentInBatchTx` for consistent capacity, scope, `COMPLETED` batch, `DROPPED` student, and `AuditLog` protections.
- `src/app/api/export/[type]/route.ts`: `type === 'fees'` now returns `403` for `ROLES.HR`, preserving `SUPER_ADMIN` and scoped `COMPANY_ADMIN` fee exports.
- `src/app/(app)/institute/fees/page.tsx`: `canExport` changed from `HR_ROLES` to `ADMIN_ROLES` so `HR` can view fee details only without seeing the `Export CSV` button.
- `src/app/(app)/institute/assessments/actions.tsx` & `page.tsx`: Added optional `passingScore` UI input and display (never blocks manual course completion).
- `src/lib/institute/student-certificate.ts` & `src/app/api/students/[id]/enrollments/[enrollmentId]/certificate/route.ts`: Optional PDF course completion certificate for `COMPLETED` enrollments (reuses `PdfDocument` from `src/lib/payroll/pdf-builder.ts`, no fee clearance required).
