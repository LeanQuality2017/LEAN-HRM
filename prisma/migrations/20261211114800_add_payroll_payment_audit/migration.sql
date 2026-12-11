ALTER TABLE "Payroll" ADD COLUMN "paidByUserId" TEXT, ADD COLUMN "paymentMode" TEXT, ADD COLUMN "paymentReference" TEXT;
ALTER TABLE "PayrollRun" ADD COLUMN "paidByUserId" TEXT, ADD COLUMN "paymentMode" TEXT, ADD COLUMN "paymentReference" TEXT;
ALTER TABLE "Payroll" ADD CONSTRAINT "Payroll_paidByUserId_fkey" FOREIGN KEY ("paidByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PayrollRun" ADD CONSTRAINT "PayrollRun_paidByUserId_fkey" FOREIGN KEY ("paidByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
