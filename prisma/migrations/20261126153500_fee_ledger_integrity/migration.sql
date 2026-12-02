-- CreateTable
CREATE TABLE "DocumentSequence" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "lastValue" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "DocumentSequence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DocumentSequence_companyId_key_key" ON "DocumentSequence"("companyId", "key");

-- AddForeignKey
ALTER TABLE "DocumentSequence" ADD CONSTRAINT "DocumentSequence_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable: add new nullable/defaulted columns on FeePayment
ALTER TABLE "FeePayment"
    ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'PAYMENT',
    ADD COLUMN "status" TEXT NOT NULL DEFAULT 'CONFIRMED',
    ADD COLUMN "courseId" TEXT,
    ADD COLUMN "reference" TEXT,
    ADD COLUMN "referenceDisplay" TEXT,
    ADD COLUMN "chequeNo" TEXT,
    ADD COLUMN "chequeBank" TEXT,
    ADD COLUMN "chequeDate" TIMESTAMP(3),
    ADD COLUMN "idempotencyKey" TEXT,
    ADD COLUMN "refundOfId" TEXT,
    ADD COLUMN "reason" TEXT,
    ADD COLUMN "clearedAt" TIMESTAMP(3),
    ADD COLUMN "clearedById" TEXT,
    ADD COLUMN "bouncedAt" TIMESTAMP(3),
    ADD COLUMN "bouncedById" TEXT,
    ADD COLUMN "voidedAt" TIMESTAMP(3),
    ADD COLUMN "voidedById" TEXT,
    ADD COLUMN "voidReason" TEXT;

-- Normalize legacy method BANK -> BANK_TRANSFER (keep CARD for legacy rows)
UPDATE "FeePayment" SET "method" = 'BANK_TRANSFER' WHERE "method" = 'BANK';

-- Backfill courseId ONLY when student has exactly one enrollment; otherwise leave NULL
UPDATE "FeePayment" fp
SET "courseId" = sub."courseId"
FROM (
    SELECT se."studentId", MIN(b."courseId") AS "courseId"
    FROM "StudentEnrollment" se
    JOIN "Batch" b ON b."id" = se."batchId"
    GROUP BY se."studentId"
    HAVING COUNT(*) = 1
) sub
WHERE fp."studentId" = sub."studentId"
  AND fp."courseId" IS NULL;

-- Seed DocumentSequence per company & FY (Apr-Mar in Asia/Kolkata) without renumbering legacy rows
INSERT INTO "DocumentSequence" ("id", "companyId", "key", "lastValue")
SELECT
    'seq_' || md5(s."companyId" || ':RECEIPT:' || s."fy"),
    s."companyId",
    'RECEIPT:' || s."fy",
    GREATEST(MAX(s."parsedSeq"), COUNT(*)::int)
FROM (
    SELECT
        fp."companyId",
        CASE
            WHEN EXTRACT(MONTH FROM (fp."paidAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) >= 4
            THEN EXTRACT(YEAR FROM (fp."paidAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata'))::int::text
                 || '-' || LPAD(((EXTRACT(YEAR FROM (fp."paidAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata'))::int + 1) % 100)::text, 2, '0')
            ELSE (EXTRACT(YEAR FROM (fp."paidAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata'))::int - 1)::text
                 || '-' || LPAD((EXTRACT(YEAR FROM (fp."paidAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata'))::int % 100)::text, 2, '0')
        END AS "fy",
        CASE
            WHEN fp."invoiceNo" ~ '[0-9]+$'
            THEN substring(fp."invoiceNo" FROM '([0-9]+)$')::int
            ELSE 0
        END AS "parsedSeq"
    FROM "FeePayment" fp
) s
GROUP BY s."companyId", s."fy"
ON CONFLICT ("companyId", "key") DO NOTHING;

-- CreateIndex
CREATE INDEX "FeePayment_courseId_idx" ON "FeePayment"("courseId");
CREATE INDEX "FeePayment_refundOfId_idx" ON "FeePayment"("refundOfId");
CREATE INDEX "FeePayment_companyId_status_kind_idx" ON "FeePayment"("companyId", "status", "kind");

-- AddForeignKey
ALTER TABLE "FeePayment" ADD CONSTRAINT "FeePayment_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "FeePayment" ADD CONSTRAINT "FeePayment_refundOfId_fkey" FOREIGN KEY ("refundOfId") REFERENCES "FeePayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FeePayment" ADD CONSTRAINT "FeePayment_clearedById_fkey" FOREIGN KEY ("clearedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "FeePayment" ADD CONSTRAINT "FeePayment_bouncedById_fkey" FOREIGN KEY ("bouncedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "FeePayment" ADD CONSTRAINT "FeePayment_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Partial unique indexes (cannot be expressed in Prisma schema)
CREATE UNIQUE INDEX "FeePayment_upi_bank_ref_unique"
    ON "FeePayment" ("companyId", "method", "reference")
    WHERE "method" IN ('UPI', 'BANK_TRANSFER') AND "status" <> 'VOID' AND "reference" IS NOT NULL;

CREATE UNIQUE INDEX "FeePayment_cheque_unique"
    ON "FeePayment" ("companyId", "chequeBank", "chequeNo")
    WHERE "method" = 'CHEQUE' AND "status" <> 'VOID' AND "chequeBank" IS NOT NULL AND "chequeNo" IS NOT NULL;

CREATE UNIQUE INDEX "FeePayment_idempotency_unique"
    ON "FeePayment" ("companyId", "idempotencyKey")
    WHERE "idempotencyKey" IS NOT NULL;

-- Check constraints
ALTER TABLE "FeePayment" ADD CONSTRAINT "FeePayment_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "FeePayment" ADD CONSTRAINT "FeePayment_kind_check" CHECK ("kind" IN ('PAYMENT', 'REFUND'));
ALTER TABLE "FeePayment" ADD CONSTRAINT "FeePayment_status_check" CHECK ("status" IN ('PENDING', 'CONFIRMED', 'BOUNCED', 'VOID'));
ALTER TABLE "FeePayment" ADD CONSTRAINT "FeePayment_method_check" CHECK ("method" IN ('CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'CARD'));
ALTER TABLE "FeePayment" ADD CONSTRAINT "FeePayment_refund_link_check" CHECK (("kind" = 'REFUND') = ("refundOfId" IS NOT NULL));

