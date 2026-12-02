-- Step 1: Add nullable companyId columns
ALTER TABLE "Student" ADD COLUMN "companyId" TEXT;
ALTER TABLE "Course" ADD COLUMN "companyId" TEXT;
ALTER TABLE "Batch" ADD COLUMN "companyId" TEXT;
ALTER TABLE "StudentEnrollment" ADD COLUMN "companyId" TEXT;
ALTER TABLE "FeePayment" ADD COLUMN "companyId" TEXT;
ALTER TABLE "Assessment" ADD COLUMN "companyId" TEXT;
ALTER TABLE "AssessmentResult" ADD COLUMN "companyId" TEXT;
ALTER TABLE "Placement" ADD COLUMN "companyId" TEXT;

-- Step 2: Deterministic backfill (never guesses if >1 or 0 INSTITUTE companies exist when rows exist)
DO $$
DECLARE
  inst_count INTEGER;
  inst_id TEXT;
  root_rows INTEGER;
BEGIN
  SELECT COUNT(*) INTO root_rows FROM (
    SELECT 1 FROM "Student"
    UNION ALL
    SELECT 1 FROM "Course"
  ) t;

  IF root_rows > 0 THEN
    SELECT COUNT(*) INTO inst_count FROM "Company" WHERE "type" = 'INSTITUTE';
    IF inst_count <> 1 THEN
      RAISE EXCEPTION 'Cannot deterministically backfill Student/Course: expected exactly 1 INSTITUTE company, found %', inst_count;
    END IF;
    SELECT "id" INTO inst_id FROM "Company" WHERE "type" = 'INSTITUTE' LIMIT 1;

    UPDATE "Student" SET "companyId" = inst_id WHERE "companyId" IS NULL;
    UPDATE "Course" SET "companyId" = inst_id WHERE "companyId" IS NULL;
  END IF;
END $$;

-- Child tables backfill deterministically via their parent FK
UPDATE "Batch" b
SET "companyId" = c."companyId"
FROM "Course" c
WHERE b."courseId" = c."id" AND b."companyId" IS NULL;

UPDATE "StudentEnrollment" e
SET "companyId" = s."companyId"
FROM "Student" s
WHERE e."studentId" = s."id" AND e."companyId" IS NULL;

UPDATE "FeePayment" f
SET "companyId" = s."companyId"
FROM "Student" s
WHERE f."studentId" = s."id" AND f."companyId" IS NULL;

UPDATE "Assessment" a
SET "companyId" = b."companyId"
FROM "Batch" b
WHERE a."batchId" = b."id" AND a."companyId" IS NULL;

UPDATE "AssessmentResult" ar
SET "companyId" = a."companyId"
FROM "Assessment" a
WHERE ar."assessmentId" = a."id" AND ar."companyId" IS NULL;

UPDATE "Placement" p
SET "companyId" = s."companyId"
FROM "Student" s
WHERE p."studentId" = s."id" AND p."companyId" IS NULL;

-- Step 3: Enforce NOT NULL
ALTER TABLE "Student" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "Course" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "Batch" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "StudentEnrollment" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "FeePayment" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "Assessment" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "AssessmentResult" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "Placement" ALTER COLUMN "companyId" SET NOT NULL;

-- Step 4: Create Indexes
CREATE INDEX "Student_companyId_idx" ON "Student"("companyId");
CREATE INDEX "Course_companyId_idx" ON "Course"("companyId");
CREATE INDEX "Batch_companyId_idx" ON "Batch"("companyId");
CREATE INDEX "StudentEnrollment_companyId_idx" ON "StudentEnrollment"("companyId");
CREATE INDEX "FeePayment_companyId_idx" ON "FeePayment"("companyId");
CREATE INDEX "Assessment_companyId_idx" ON "Assessment"("companyId");
CREATE INDEX "AssessmentResult_companyId_idx" ON "AssessmentResult"("companyId");
CREATE INDEX "Placement_companyId_idx" ON "Placement"("companyId");

-- Step 5: Add Foreign Keys
ALTER TABLE "Student" ADD CONSTRAINT "Student_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Course" ADD CONSTRAINT "Course_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Batch" ADD CONSTRAINT "Batch_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentEnrollment" ADD CONSTRAINT "StudentEnrollment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FeePayment" ADD CONSTRAINT "FeePayment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AssessmentResult" ADD CONSTRAINT "AssessmentResult_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Placement" ADD CONSTRAINT "Placement_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
