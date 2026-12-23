-- Additive E02C migration: employee registration fields (nullable for legacy compatibility)
-- and EmployeeRegistrationDraft table. No existing rows are modified or backfilled.

ALTER TABLE "Employee"
  ADD COLUMN "firstName" TEXT,
  ADD COLUMN "middleName" TEXT,
  ADD COLUMN "lastName" TEXT,
  ADD COLUMN "preferredName" TEXT,
  ADD COLUMN "dateOfBirth" TIMESTAMP(3),
  ADD COLUMN "gender" TEXT,
  ADD COLUMN "maritalStatus" TEXT,
  ADD COLUMN "bloodGroup" TEXT,
  ADD COLUMN "personalEmail" TEXT,
  ADD COLUMN "alternatePhone" TEXT,
  ADD COLUMN "permanentAddress" JSONB,
  ADD COLUMN "currentAddress" JSONB,
  ADD COLUMN "sameAsPermanent" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "emergencyContacts" JSONB,
  ADD COLUMN "photoFileKey" TEXT,
  ADD COLUMN "photoMime" TEXT;

CREATE TABLE "EmployeeRegistrationDraft" (
  "id" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "currentStep" INTEGER NOT NULL DEFAULT 1,
  "reservedCode" TEXT,
  "officialEmail" TEXT,
  "primaryMobile" TEXT,
  "displayName" TEXT,
  "payload" JSONB NOT NULL,
  "photoFileKey" TEXT,
  "photoMime" TEXT,
  "photoSize" INTEGER,
  "version" INTEGER NOT NULL DEFAULT 1,
  "convertedEmployeeId" TEXT,
  "submittedAt" TIMESTAMP(3),
  "createdById" TEXT NOT NULL,
  "updatedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "EmployeeRegistrationDraft_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EmployeeRegistrationDraft_convertedEmployeeId_key"
  ON "EmployeeRegistrationDraft"("convertedEmployeeId");

CREATE INDEX "EmployeeRegistrationDraft_status_updatedAt_idx"
  ON "EmployeeRegistrationDraft"("status", "updatedAt");

CREATE INDEX "EmployeeRegistrationDraft_reservedCode_idx"
  ON "EmployeeRegistrationDraft"("reservedCode");

CREATE INDEX "EmployeeRegistrationDraft_officialEmail_idx"
  ON "EmployeeRegistrationDraft"("officialEmail");

CREATE INDEX "EmployeeRegistrationDraft_primaryMobile_idx"
  ON "EmployeeRegistrationDraft"("primaryMobile");

CREATE INDEX "EmployeeRegistrationDraft_createdById_idx"
  ON "EmployeeRegistrationDraft"("createdById");

ALTER TABLE "EmployeeRegistrationDraft"
  ADD CONSTRAINT "EmployeeRegistrationDraft_convertedEmployeeId_fkey"
  FOREIGN KEY ("convertedEmployeeId") REFERENCES "Employee"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "EmployeeRegistrationDraft"
  ADD CONSTRAINT "EmployeeRegistrationDraft_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "EmployeeRegistrationDraft"
  ADD CONSTRAINT "EmployeeRegistrationDraft_updatedById_fkey"
  FOREIGN KEY ("updatedById") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
