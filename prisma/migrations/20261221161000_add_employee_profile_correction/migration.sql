-- Additive migration for E02D.2 restricted EmployeeProfileCorrection records
-- Persists mandatory Super Admin correction reasons without placing raw sensitive
-- field values or reason text into general AuditLog metadata.

CREATE TABLE "EmployeeProfileCorrection" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "changedFields" TEXT[] NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeProfileCorrection_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmployeeProfileCorrection_employeeId_createdAt_idx"
    ON "EmployeeProfileCorrection"("employeeId", "createdAt");

CREATE INDEX "EmployeeProfileCorrection_actorUserId_idx"
    ON "EmployeeProfileCorrection"("actorUserId");

ALTER TABLE "EmployeeProfileCorrection"
    ADD CONSTRAINT "EmployeeProfileCorrection_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EmployeeProfileCorrection"
    ADD CONSTRAINT "EmployeeProfileCorrection_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
