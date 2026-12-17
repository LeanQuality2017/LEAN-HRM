-- CreateTable: LeaveAccrualRun
CREATE TABLE "LeaveAccrualRun" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "dryRun" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "totalEmployees" INTEGER NOT NULL DEFAULT 0,
    "processedRecords" INTEGER NOT NULL DEFAULT 0,
    "creditedRecords" INTEGER NOT NULL DEFAULT 0,
    "skippedRecords" INTEGER NOT NULL DEFAULT 0,
    "writtenRecords" INTEGER NOT NULL DEFAULT 0,
    "errorSummary" TEXT,
    "startedById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "LeaveAccrualRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable: LeaveAccrualLedger
CREATE TABLE "LeaveAccrualLedger" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "entryType" TEXT NOT NULL,
    "deltaDays" DECIMAL(6,2) NOT NULL,
    "ruleSnapshot" TEXT,
    "reason" TEXT,
    "runId" TEXT,
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeaveAccrualLedger_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LeaveAccrualRun_companyId_year_month_idx" ON "LeaveAccrualRun"("companyId", "year", "month");
CREATE INDEX "LeaveAccrualRun_companyId_status_idx" ON "LeaveAccrualRun"("companyId", "status");

CREATE INDEX "LeaveAccrualLedger_companyId_year_month_idx" ON "LeaveAccrualLedger"("companyId", "year", "month");
CREATE INDEX "LeaveAccrualLedger_employeeId_leaveTypeId_year_month_idx" ON "LeaveAccrualLedger"("employeeId", "leaveTypeId", "year", "month");
CREATE INDEX "LeaveAccrualLedger_runId_idx" ON "LeaveAccrualLedger"("runId");

-- Partial unique indexes (V1 ledger idempotency & one opening snapshot per balance)
CREATE UNIQUE INDEX "LeaveAccrualLedger_accrual_period_unique"
    ON "LeaveAccrualLedger"("employeeId", "leaveTypeId", "year", "month")
    WHERE "entryType" = 'ACCRUAL';

CREATE UNIQUE INDEX "LeaveAccrualLedger_opening_legacy_unique"
    ON "LeaveAccrualLedger"("employeeId", "leaveTypeId", "year")
    WHERE "entryType" = 'OPENING_LEGACY';

-- Database check constraints
ALTER TABLE "LeaveAccrualRun"
    ADD CONSTRAINT "LeaveAccrualRun_status_check"
        CHECK ("status" IN ('RUNNING', 'COMPLETED', 'PARTIAL_FAILED', 'FAILED')),
    ADD CONSTRAINT "LeaveAccrualRun_month_check"
        CHECK ("month" BETWEEN 1 AND 12),
    ADD CONSTRAINT "LeaveAccrualRun_year_check"
        CHECK ("year" BETWEEN 2000 AND 2100);

ALTER TABLE "LeaveAccrualLedger"
    ADD CONSTRAINT "LeaveAccrualLedger_entryType_check"
        CHECK ("entryType" IN ('ACCRUAL', 'OPENING_LEGACY')),
    ADD CONSTRAINT "LeaveAccrualLedger_month_check"
        CHECK (
            ("entryType" = 'ACCRUAL' AND "month" BETWEEN 1 AND 12)
            OR ("entryType" = 'OPENING_LEGACY' AND "month" = 0)
        ),
    ADD CONSTRAINT "LeaveAccrualLedger_year_check"
        CHECK ("year" BETWEEN 2000 AND 2100),
    ADD CONSTRAINT "LeaveAccrualLedger_runId_check"
        CHECK (
            ("entryType" = 'ACCRUAL' AND "runId" IS NOT NULL)
            OR ("entryType" = 'OPENING_LEGACY' AND "runId" IS NULL)
        );

-- AddForeignKey
ALTER TABLE "LeaveAccrualRun"
    ADD CONSTRAINT "LeaveAccrualRun_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "LeaveAccrualRun_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "LeaveAccrualLedger"
    ADD CONSTRAINT "LeaveAccrualLedger_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "LeaveAccrualLedger_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "LeaveAccrualLedger_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "LeaveType"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "LeaveAccrualLedger_runId_fkey" FOREIGN KEY ("runId") REFERENCES "LeaveAccrualRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "LeaveAccrualLedger_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
