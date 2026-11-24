-- AlterTable
ALTER TABLE "LatePunchQueue" ADD COLUMN "punchDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE UNIQUE INDEX "LatePunchQueue_employeeId_punchDate_key" ON "LatePunchQueue"("employeeId", "punchDate");

-- AlterTable
ALTER TABLE "PayrollAdjustment" ADD COLUMN "creditDays" DECIMAL(4,2),
ADD COLUMN "sourceLatePunchId" TEXT,
ALTER COLUMN "amount" SET DEFAULT 0;

-- CreateIndex
CREATE UNIQUE INDEX "PayrollAdjustment_sourceLatePunchId_key" ON "PayrollAdjustment"("sourceLatePunchId");

-- AddForeignKey
ALTER TABLE "PayrollAdjustment" ADD CONSTRAINT "PayrollAdjustment_sourceLatePunchId_fkey" FOREIGN KEY ("sourceLatePunchId") REFERENCES "LatePunchQueue"("id") ON DELETE SET NULL ON UPDATE CASCADE;
