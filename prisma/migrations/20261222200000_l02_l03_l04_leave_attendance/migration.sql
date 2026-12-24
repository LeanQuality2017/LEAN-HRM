-- AlterTable
ALTER TABLE "LeaveBalance" ADD COLUMN     "encashed" DECIMAL(6,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "LeaveRequest" ADD COLUMN     "cancellationReason" TEXT,
ADD COLUMN     "cancellationRequestedAt" TIMESTAMP(3),
ADD COLUMN     "cancellationReviewComment" TEXT,
ADD COLUMN     "cancellationReviewedAt" TIMESTAMP(3),
ADD COLUMN     "cancellationReviewedById" TEXT,
ADD COLUMN     "cancellationStatus" TEXT;

-- AlterTable
ALTER TABLE "LeaveType" ADD COLUMN     "isCarryForwardEligible" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "isEncashable" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Shift" ADD COLUMN     "halfDayThresholdMinutes" INTEGER NOT NULL DEFAULT 240;

-- CreateTable
CREATE TABLE "LeaveEncashmentRequest" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "days" DECIMAL(6,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewComment" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "payrollRunId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveEncashmentRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LeaveEncashmentRequest_companyId_status_idx" ON "LeaveEncashmentRequest"("companyId", "status");

-- CreateIndex
CREATE INDEX "LeaveEncashmentRequest_employeeId_year_idx" ON "LeaveEncashmentRequest"("employeeId", "year");

-- CreateIndex
CREATE INDEX "LeaveEncashmentRequest_leaveTypeId_idx" ON "LeaveEncashmentRequest"("leaveTypeId");

-- CreateIndex
CREATE INDEX "LeaveRequest_cancellationStatus_idx" ON "LeaveRequest"("cancellationStatus");

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_cancellationReviewedById_fkey" FOREIGN KEY ("cancellationReviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveEncashmentRequest" ADD CONSTRAINT "LeaveEncashmentRequest_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveEncashmentRequest" ADD CONSTRAINT "LeaveEncashmentRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveEncashmentRequest" ADD CONSTRAINT "LeaveEncashmentRequest_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "LeaveType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveEncashmentRequest" ADD CONSTRAINT "LeaveEncashmentRequest_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Extend LeaveAccrualLedger check constraints for L04 carry-forward and encashment
ALTER TABLE "LeaveAccrualLedger" DROP CONSTRAINT IF EXISTS "LeaveAccrualLedger_entryType_check";
ALTER TABLE "LeaveAccrualLedger" DROP CONSTRAINT IF EXISTS "LeaveAccrualLedger_month_check";
ALTER TABLE "LeaveAccrualLedger" DROP CONSTRAINT IF EXISTS "LeaveAccrualLedger_runId_check";
ALTER TABLE "LeaveAccrualLedger"
  ADD CONSTRAINT "LeaveAccrualLedger_entryType_check"
    CHECK ("entryType" IN ('ACCRUAL', 'OPENING_LEGACY', 'CARRY_FORWARD', 'ENCASHMENT')),
  ADD CONSTRAINT "LeaveAccrualLedger_month_check"
    CHECK (
      ("entryType" IN ('ACCRUAL', 'CARRY_FORWARD', 'ENCASHMENT') AND "month" BETWEEN 1 AND 12)
      OR ("entryType" = 'OPENING_LEGACY' AND "month" = 0)
    ),
  ADD CONSTRAINT "LeaveAccrualLedger_runId_check"
    CHECK (
      ("entryType" = 'ACCRUAL' AND "runId" IS NOT NULL)
      OR ("entryType" IN ('OPENING_LEGACY', 'CARRY_FORWARD', 'ENCASHMENT') AND "runId" IS NULL)
    );
