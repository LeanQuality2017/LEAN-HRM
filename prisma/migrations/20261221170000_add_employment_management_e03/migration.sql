-- E03 Employment Management (additive, legacy-compatible migration)
-- Preserves all existing Department, Employee, and EmployeeCompanyAssignment rows.

-- 1. Extend Department master
ALTER TABLE "Department" ADD COLUMN "normalizedName" TEXT;
ALTER TABLE "Department" ADD COLUMN "code" TEXT;
ALTER TABLE "Department" ADD COLUMN "description" TEXT;
ALTER TABLE "Department" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Department" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX "Department_companyId_normalizedName_key" ON "Department"("companyId", "normalizedName");
CREATE INDEX "Department_companyId_isActive_idx" ON "Department"("companyId", "isActive");

-- 2. Company-specific Designation master
CREATE TABLE "Designation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "code" TEXT,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Designation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Designation_companyId_normalizedName_key" ON "Designation"("companyId", "normalizedName");
CREATE INDEX "Designation_companyId_isActive_idx" ON "Designation"("companyId", "isActive");

ALTER TABLE "Designation" ADD CONSTRAINT "Designation_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 3. Company-specific OfficeLocation master
CREATE TABLE "OfficeLocation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "code" TEXT,
    "city" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "country" TEXT NOT NULL DEFAULT 'India',
    "address" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeLocation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OfficeLocation_companyId_normalizedName_key" ON "OfficeLocation"("companyId", "normalizedName");
CREATE INDEX "OfficeLocation_companyId_isActive_idx" ON "OfficeLocation"("companyId", "isActive");

ALTER TABLE "OfficeLocation" ADD CONSTRAINT "OfficeLocation_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 4. Additive Employee fields (group joining date & manual flexible probation)
ALTER TABLE "Employee" ADD COLUMN "groupJoinedAt" TIMESTAMP(3);
ALTER TABLE "Employee" ADD COLUMN "probationStatus" TEXT NOT NULL DEFAULT 'UNKNOWN';
ALTER TABLE "Employee" ADD COLUMN "probationStartDate" TIMESTAMP(3);
ALTER TABLE "Employee" ADD COLUMN "probationEndDate" TIMESTAMP(3);
ALTER TABLE "Employee" ADD COLUMN "probationConfirmedAt" TIMESTAMP(3);
ALTER TABLE "Employee" ADD COLUMN "probationNotes" TEXT;

-- 5. Extend EmployeeCompanyAssignment with company-specific employment fields
ALTER TABLE "EmployeeCompanyAssignment" ADD COLUMN "departmentId" TEXT;
ALTER TABLE "EmployeeCompanyAssignment" ADD COLUMN "designationId" TEXT;
ALTER TABLE "EmployeeCompanyAssignment" ADD COLUMN "managerId" TEXT;
ALTER TABLE "EmployeeCompanyAssignment" ADD COLUMN "joinedAt" TIMESTAMP(3);
ALTER TABLE "EmployeeCompanyAssignment" ADD COLUMN "employmentType" TEXT;
ALTER TABLE "EmployeeCompanyAssignment" ADD COLUMN "locationId" TEXT;
ALTER TABLE "EmployeeCompanyAssignment" ADD COLUMN "workMode" TEXT;
ALTER TABLE "EmployeeCompanyAssignment" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "EmployeeCompanyAssignment" ADD COLUMN "endedAt" TIMESTAMP(3);
ALTER TABLE "EmployeeCompanyAssignment" ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "EmployeeCompanyAssignment" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "EmployeeCompanyAssignment_companyId_isActive_idx" ON "EmployeeCompanyAssignment"("companyId", "isActive");
CREATE INDEX "EmployeeCompanyAssignment_departmentId_idx" ON "EmployeeCompanyAssignment"("departmentId");
CREATE INDEX "EmployeeCompanyAssignment_designationId_idx" ON "EmployeeCompanyAssignment"("designationId");
CREATE INDEX "EmployeeCompanyAssignment_locationId_idx" ON "EmployeeCompanyAssignment"("locationId");
CREATE INDEX "EmployeeCompanyAssignment_managerId_idx" ON "EmployeeCompanyAssignment"("managerId");

-- Enforce at most one primary company among active assignments
CREATE UNIQUE INDEX "EmployeeCompanyAssignment_one_active_primary_idx"
    ON "EmployeeCompanyAssignment"("employeeId")
    WHERE "isPrimary" = true AND "isActive" = true;

ALTER TABLE "EmployeeCompanyAssignment" ADD CONSTRAINT "EmployeeCompanyAssignment_departmentId_fkey"
    FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EmployeeCompanyAssignment" ADD CONSTRAINT "EmployeeCompanyAssignment_designationId_fkey"
    FOREIGN KEY ("designationId") REFERENCES "Designation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EmployeeCompanyAssignment" ADD CONSTRAINT "EmployeeCompanyAssignment_locationId_fkey"
    FOREIGN KEY ("locationId") REFERENCES "OfficeLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EmployeeCompanyAssignment" ADD CONSTRAINT "EmployeeCompanyAssignment_managerId_fkey"
    FOREIGN KEY ("managerId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 6. Effective-dated EmploymentChangeRecord
CREATE TABLE "EmploymentChangeRecord" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "companyId" TEXT,
    "assignmentId" TEXT,
    "changeType" TEXT NOT NULL,
    "previousValue" JSONB,
    "newValue" JSONB,
    "effectiveDate" TIMESTAMP(3) NOT NULL,
    "appliedAt" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmploymentChangeRecord_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmploymentChangeRecord_employeeId_effectiveDate_idx" ON "EmploymentChangeRecord"("employeeId", "effectiveDate");
CREATE INDEX "EmploymentChangeRecord_companyId_effectiveDate_idx" ON "EmploymentChangeRecord"("companyId", "effectiveDate");
CREATE INDEX "EmploymentChangeRecord_assignmentId_idx" ON "EmploymentChangeRecord"("assignmentId");
CREATE INDEX "EmploymentChangeRecord_actorUserId_idx" ON "EmploymentChangeRecord"("actorUserId");

ALTER TABLE "EmploymentChangeRecord" ADD CONSTRAINT "EmploymentChangeRecord_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmploymentChangeRecord" ADD CONSTRAINT "EmploymentChangeRecord_assignmentId_fkey"
    FOREIGN KEY ("assignmentId") REFERENCES "EmployeeCompanyAssignment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EmploymentChangeRecord" ADD CONSTRAINT "EmploymentChangeRecord_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 7. Manual flexible EmployeeProbationHistory
CREATE TABLE "EmployeeProbationHistory" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "previousStatus" TEXT,
    "newStatus" TEXT NOT NULL,
    "previousStartDate" TIMESTAMP(3),
    "newStartDate" TIMESTAMP(3),
    "previousEndDate" TIMESTAMP(3),
    "newEndDate" TIMESTAMP(3),
    "effectiveDate" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeProbationHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmployeeProbationHistory_employeeId_effectiveDate_idx" ON "EmployeeProbationHistory"("employeeId", "effectiveDate");
CREATE INDEX "EmployeeProbationHistory_actorUserId_idx" ON "EmployeeProbationHistory"("actorUserId");

ALTER TABLE "EmployeeProbationHistory" ADD CONSTRAINT "EmployeeProbationHistory_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeProbationHistory" ADD CONSTRAINT "EmployeeProbationHistory_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
