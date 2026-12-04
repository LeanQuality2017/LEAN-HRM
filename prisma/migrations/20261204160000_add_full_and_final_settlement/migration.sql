-- CreateTable
CREATE TABLE "FullAndFinalCase" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "exitDate" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "finalGross" DECIMAL(14,2),
    "finalDeductions" DECIMAL(14,2),
    "finalStatutory" DECIMAL(14,2),
    "finalTds" DECIMAL(14,2),
    "finalNet" DECIMAL(14,2),
    "daysPaid" DECIMAL(5,2),
    "lopDays" DECIMAL(5,2),
    "componentBreakdown" TEXT,
    "salaryMonth" INTEGER,
    "salaryYear" INTEGER,
    "salaryComputedAt" TIMESTAMP(3),
    "blockReason" TEXT,
    "totalAdditions" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalDeductions" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "netPayable" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "recoverableBalance" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "finalSalaryIncluded" BOOLEAN NOT NULL DEFAULT false,
    "overlapReviewRequired" BOOLEAN NOT NULL DEFAULT false,
    "overlapPayrollRunId" TEXT,
    "overlapReviewNote" TEXT,
    "overlapReviewedAt" TIMESTAMP(3),
    "overlapReviewedById" TEXT,
    "preparedById" TEXT,
    "preparedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "paidById" TEXT,
    "paidAt" TIMESTAMP(3),
    "paymentNote" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FullAndFinalCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FullAndFinalLineItem" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FullAndFinalLineItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FullAndFinalCase_employeeId_companyId_exitDate_key" ON "FullAndFinalCase"("employeeId", "companyId", "exitDate");

-- CreateIndex
CREATE INDEX "FullAndFinalCase_companyId_status_idx" ON "FullAndFinalCase"("companyId", "status");

-- CreateIndex
CREATE INDEX "FullAndFinalCase_employeeId_idx" ON "FullAndFinalCase"("employeeId");

-- CreateIndex
CREATE INDEX "FullAndFinalLineItem_caseId_type_idx" ON "FullAndFinalLineItem"("caseId", "type");

-- AddForeignKey
ALTER TABLE "FullAndFinalCase" ADD CONSTRAINT "FullAndFinalCase_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FullAndFinalCase" ADD CONSTRAINT "FullAndFinalCase_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FullAndFinalCase" ADD CONSTRAINT "FullAndFinalCase_overlapPayrollRunId_fkey" FOREIGN KEY ("overlapPayrollRunId") REFERENCES "PayrollRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FullAndFinalCase" ADD CONSTRAINT "FullAndFinalCase_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FullAndFinalCase" ADD CONSTRAINT "FullAndFinalCase_preparedById_fkey" FOREIGN KEY ("preparedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FullAndFinalCase" ADD CONSTRAINT "FullAndFinalCase_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FullAndFinalCase" ADD CONSTRAINT "FullAndFinalCase_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FullAndFinalCase" ADD CONSTRAINT "FullAndFinalCase_overlapReviewedById_fkey" FOREIGN KEY ("overlapReviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FullAndFinalLineItem" ADD CONSTRAINT "FullAndFinalLineItem_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "FullAndFinalCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FullAndFinalLineItem" ADD CONSTRAINT "FullAndFinalLineItem_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
