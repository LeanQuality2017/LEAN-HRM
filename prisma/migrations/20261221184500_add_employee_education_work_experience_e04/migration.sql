-- E04: Employee Education & Previous Work Experience (safe additive migration)

-- Nullable experience type on Employee (no backfill forced for legacy employees)
ALTER TABLE "Employee" ADD COLUMN "experienceType" TEXT;

-- Multiple education records per employee
CREATE TABLE "EmployeeEducation" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "qualification" TEXT NOT NULL,
    "specialization" TEXT,
    "institution" TEXT NOT NULL,
    "yearOfPassing" INTEGER NOT NULL,
    "isHighest" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeEducation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmployeeEducation_employeeId_idx" ON "EmployeeEducation"("employeeId");

-- Enforce at most one highest qualification per employee at the database level
CREATE UNIQUE INDEX "EmployeeEducation_employeeId_isHighest_key"
    ON "EmployeeEducation"("employeeId")
    WHERE "isHighest" = true;

ALTER TABLE "EmployeeEducation"
    ADD CONSTRAINT "EmployeeEducation_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- Multiple previous work experience records per employee
CREATE TABLE "EmployeeWorkExperience" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "companyName" TEXT NOT NULL,
    "designation" TEXT NOT NULL,
    "joiningDate" DATE NOT NULL,
    "lastWorkingDate" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeWorkExperience_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmployeeWorkExperience_employeeId_joiningDate_idx"
    ON "EmployeeWorkExperience"("employeeId", "joiningDate");

ALTER TABLE "EmployeeWorkExperience"
    ADD CONSTRAINT "EmployeeWorkExperience_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
