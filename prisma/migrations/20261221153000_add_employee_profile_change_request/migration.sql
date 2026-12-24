-- Additive migration for E02D Employee Profile Change Requests
-- Preserves all existing Employee and User records without backfill or breaking changes.

CREATE TABLE "EmployeeProfileChangeRequest" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "reviewedById" TEXT,
    "section" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "proposedData" JSONB NOT NULL,
    "baselineData" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "decisionReason" TEXT,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeProfileChangeRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmployeeProfileChangeRequest_employeeId_status_idx"
    ON "EmployeeProfileChangeRequest"("employeeId", "status");

CREATE INDEX "EmployeeProfileChangeRequest_companyId_status_idx"
    ON "EmployeeProfileChangeRequest"("companyId", "status");

CREATE INDEX "EmployeeProfileChangeRequest_requestedById_idx"
    ON "EmployeeProfileChangeRequest"("requestedById");

CREATE INDEX "EmployeeProfileChangeRequest_status_createdAt_idx"
    ON "EmployeeProfileChangeRequest"("status", "createdAt");

-- Enforce at most one active PENDING change request per employee per section
CREATE UNIQUE INDEX "EmployeeProfileChangeRequest_employee_section_pending_idx"
    ON "EmployeeProfileChangeRequest"("employeeId", "section")
    WHERE "status" = 'PENDING';

ALTER TABLE "EmployeeProfileChangeRequest"
    ADD CONSTRAINT "EmployeeProfileChangeRequest_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EmployeeProfileChangeRequest"
    ADD CONSTRAINT "EmployeeProfileChangeRequest_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "EmployeeProfileChangeRequest"
    ADD CONSTRAINT "EmployeeProfileChangeRequest_requestedById_fkey"
    FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "EmployeeProfileChangeRequest"
    ADD CONSTRAINT "EmployeeProfileChangeRequest_reviewedById_fkey"
    FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
