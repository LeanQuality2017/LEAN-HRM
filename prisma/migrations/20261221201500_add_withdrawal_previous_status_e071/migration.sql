-- E07.1: Lifecycle hardening (safe additive migration)

-- Preserve exact resignation workflow status before a withdrawal request
ALTER TABLE "EmployeeResignationRequest"
    ADD COLUMN "withdrawalPreviousStatus" TEXT;

-- Prevent concurrent duplicate active rejoin records for the same previous employee
CREATE UNIQUE INDEX "Employee_previousEmployeeId_active_key"
    ON "Employee"("previousEmployeeId")
    WHERE "previousEmployeeId" IS NOT NULL AND "status" = 'ACTIVE';
