-- AlterTable
ALTER TABLE "FeePayment" ADD COLUMN     "category" TEXT NOT NULL DEFAULT 'COURSE',
ADD COLUMN     "feeAccountId" TEXT,
ADD COLUMN     "receiptSnapshot" JSONB;

-- CreateTable
CREATE TABLE "StudentFeeAccount" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "baseFee" DECIMAL(12,2) NOT NULL,
    "discountType" TEXT,
    "discountValue" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "discountReason" TEXT,
    "taxableAmount" DECIMAL(12,2) NOT NULL,
    "gstMode" TEXT NOT NULL DEFAULT 'NONE',
    "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "gstAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "netAgreedFee" DECIMAL(12,2) NOT NULL,
    "paymentPlan" TEXT NOT NULL DEFAULT 'FULL',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "settledAt" TIMESTAMP(3),
    "settledById" TEXT,
    "settlementWaivedAmount" DECIMAL(12,2),
    "settlementReason" TEXT,
    "remarks" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentFeeAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentFeeCharge" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "feeAccountId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "gstMode" TEXT NOT NULL DEFAULT 'NONE',
    "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "gstAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalAmount" DECIMAL(12,2) NOT NULL,
    "note" TEXT,
    "isVoided" BOOLEAN NOT NULL DEFAULT false,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentFeeCharge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentFeeInstallment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "feeAccountId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "sequenceNo" INTEGER NOT NULL,
    "label" TEXT,
    "amount" DECIMAL(12,2) NOT NULL,
    "dueDate" DATE NOT NULL,
    "originalDueDate" DATE NOT NULL,
    "rescheduleHistory" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentFeeInstallment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentFeeReminder" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "feeAccountId" TEXT,
    "studentId" TEXT NOT NULL,
    "installmentId" TEXT,
    "channel" TEXT NOT NULL DEFAULT 'INTERNAL',
    "followUpDate" DATE NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "completedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentFeeReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StudentFeeAccount_companyId_idx" ON "StudentFeeAccount"("companyId");

-- CreateIndex
CREATE INDEX "StudentFeeAccount_companyId_status_idx" ON "StudentFeeAccount"("companyId", "status");

-- CreateIndex
CREATE INDEX "StudentFeeAccount_studentId_idx" ON "StudentFeeAccount"("studentId");

-- CreateIndex
CREATE INDEX "StudentFeeAccount_courseId_idx" ON "StudentFeeAccount"("courseId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentFeeAccount_studentId_courseId_key" ON "StudentFeeAccount"("studentId", "courseId");

-- CreateIndex
CREATE INDEX "StudentFeeCharge_companyId_idx" ON "StudentFeeCharge"("companyId");

-- CreateIndex
CREATE INDEX "StudentFeeCharge_feeAccountId_idx" ON "StudentFeeCharge"("feeAccountId");

-- CreateIndex
CREATE INDEX "StudentFeeCharge_studentId_courseId_idx" ON "StudentFeeCharge"("studentId", "courseId");

-- CreateIndex
CREATE INDEX "StudentFeeInstallment_companyId_idx" ON "StudentFeeInstallment"("companyId");

-- CreateIndex
CREATE INDEX "StudentFeeInstallment_companyId_dueDate_idx" ON "StudentFeeInstallment"("companyId", "dueDate");

-- CreateIndex
CREATE INDEX "StudentFeeInstallment_feeAccountId_sequenceNo_idx" ON "StudentFeeInstallment"("feeAccountId", "sequenceNo");

-- CreateIndex
CREATE INDEX "StudentFeeInstallment_studentId_idx" ON "StudentFeeInstallment"("studentId");

-- CreateIndex
CREATE INDEX "StudentFeeReminder_companyId_status_followUpDate_idx" ON "StudentFeeReminder"("companyId", "status", "followUpDate");

-- CreateIndex
CREATE INDEX "StudentFeeReminder_studentId_idx" ON "StudentFeeReminder"("studentId");

-- CreateIndex
CREATE INDEX "StudentFeeReminder_feeAccountId_idx" ON "StudentFeeReminder"("feeAccountId");

-- CreateIndex
CREATE INDEX "FeePayment_feeAccountId_idx" ON "FeePayment"("feeAccountId");

-- CreateIndex
CREATE INDEX "FeePayment_companyId_paidAt_idx" ON "FeePayment"("companyId", "paidAt");

-- AddForeignKey
ALTER TABLE "FeePayment" ADD CONSTRAINT "FeePayment_feeAccountId_fkey" FOREIGN KEY ("feeAccountId") REFERENCES "StudentFeeAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeAccount" ADD CONSTRAINT "StudentFeeAccount_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeAccount" ADD CONSTRAINT "StudentFeeAccount_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeAccount" ADD CONSTRAINT "StudentFeeAccount_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeAccount" ADD CONSTRAINT "StudentFeeAccount_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeAccount" ADD CONSTRAINT "StudentFeeAccount_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeAccount" ADD CONSTRAINT "StudentFeeAccount_settledById_fkey" FOREIGN KEY ("settledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeCharge" ADD CONSTRAINT "StudentFeeCharge_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeCharge" ADD CONSTRAINT "StudentFeeCharge_feeAccountId_fkey" FOREIGN KEY ("feeAccountId") REFERENCES "StudentFeeAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeCharge" ADD CONSTRAINT "StudentFeeCharge_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeCharge" ADD CONSTRAINT "StudentFeeCharge_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeCharge" ADD CONSTRAINT "StudentFeeCharge_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeCharge" ADD CONSTRAINT "StudentFeeCharge_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeInstallment" ADD CONSTRAINT "StudentFeeInstallment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeInstallment" ADD CONSTRAINT "StudentFeeInstallment_feeAccountId_fkey" FOREIGN KEY ("feeAccountId") REFERENCES "StudentFeeAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeInstallment" ADD CONSTRAINT "StudentFeeInstallment_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeInstallment" ADD CONSTRAINT "StudentFeeInstallment_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeInstallment" ADD CONSTRAINT "StudentFeeInstallment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeInstallment" ADD CONSTRAINT "StudentFeeInstallment_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeReminder" ADD CONSTRAINT "StudentFeeReminder_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeReminder" ADD CONSTRAINT "StudentFeeReminder_feeAccountId_fkey" FOREIGN KEY ("feeAccountId") REFERENCES "StudentFeeAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeReminder" ADD CONSTRAINT "StudentFeeReminder_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeReminder" ADD CONSTRAINT "StudentFeeReminder_installmentId_fkey" FOREIGN KEY ("installmentId") REFERENCES "StudentFeeInstallment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFeeReminder" ADD CONSTRAINT "StudentFeeReminder_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

