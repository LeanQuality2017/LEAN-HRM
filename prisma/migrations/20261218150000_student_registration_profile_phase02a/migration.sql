-- Phase 02A: Student Registration & Complete Profile Data Architecture + Draft Foundation
-- All changes are strictly additive; existing Student, Enrollment, Fee, Assessment, and Placement records are preserved.

-- AlterTable
ALTER TABLE "Student" ADD COLUMN     "addressLine1" TEXT,
ADD COLUMN     "addressLine2" TEXT,
ADD COLUMN     "alternatePhone" TEXT,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "country" TEXT,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "dateOfBirth" DATE,
ADD COLUMN     "district" TEXT,
ADD COLUMN     "emergencyContactName" TEXT,
ADD COLUMN     "emergencyContactPhone" TEXT,
ADD COLUMN     "emergencyContactRelation" TEXT,
ADD COLUMN     "gender" TEXT,
ADD COLUMN     "githubUrl" TEXT,
ADD COLUMN     "intendedCourseId" TEXT,
ADD COLUMN     "intendedTrainingMode" TEXT,
ADD COLUMN     "internalRemarks" TEXT,
ADD COLUMN     "languagesKnown" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "linkedinUrl" TEXT,
ADD COLUMN     "portfolioUrl" TEXT,
ADD COLUMN     "postalCode" TEXT,
ADD COLUMN     "registrationDate" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "registrationSource" TEXT,
ADD COLUMN     "registrationSourceOther" TEXT,
ADD COLUMN     "state" TEXT,
ADD COLUMN     "updatedById" TEXT;

-- AlterTable
ALTER TABLE "StudentEnrollment" ADD COLUMN     "trainingMode" TEXT;

-- CreateTable
CREATE TABLE "StudentEducation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "degreeName" TEXT,
    "specialization" TEXT,
    "institution" TEXT,
    "boardOrUniversity" TEXT,
    "startYear" INTEGER,
    "passingYear" INTEGER,
    "academicStatus" TEXT,
    "gradingSystem" TEXT,
    "scoreValue" DECIMAL(6,2),
    "maxScale" DECIMAL(5,2),
    "activeBacklogs" INTEGER,
    "remarks" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentEducation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentCareerPreference" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "experienceType" TEXT NOT NULL DEFAULT 'FRESHER',
    "totalExperienceYears" DECIMAL(4,1),
    "previousCompany" TEXT,
    "previousDesignation" TEXT,
    "currentCtcAmount" DECIMAL(12,2),
    "currentCtcFrequency" TEXT,
    "expectedCtcAmount" DECIMAL(12,2),
    "expectedCtcFrequency" TEXT,
    "preferredJobRoles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "preferredLocations" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "willingToRelocate" BOOLEAN,
    "availabilityStatus" TEXT,
    "noticePeriodDays" INTEGER,
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentCareerPreference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentSkill" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "category" TEXT,
    "proficiencyLevel" TEXT,
    "duration" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentSkill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentCertification" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "provider" TEXT,
    "completionDate" DATE,
    "credentialId" TEXT,
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentCertification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentDraft" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "currentStep" TEXT NOT NULL DEFAULT 'PERSONAL',
    "reservedCode" TEXT,
    "fullName" TEXT,
    "primaryMobile" TEXT,
    "email" TEXT,
    "payload" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "convertedStudentId" TEXT,
    "submittedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StudentEducation_companyId_idx" ON "StudentEducation"("companyId");

-- CreateIndex
CREATE INDEX "StudentEducation_studentId_sortOrder_idx" ON "StudentEducation"("studentId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "StudentCareerPreference_studentId_key" ON "StudentCareerPreference"("studentId");

-- CreateIndex
CREATE INDEX "StudentCareerPreference_companyId_idx" ON "StudentCareerPreference"("companyId");

-- CreateIndex
CREATE INDEX "StudentSkill_companyId_idx" ON "StudentSkill"("companyId");

-- CreateIndex
CREATE INDEX "StudentSkill_studentId_idx" ON "StudentSkill"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentSkill_studentId_normalizedName_key" ON "StudentSkill"("studentId", "normalizedName");

-- CreateIndex
CREATE INDEX "StudentCertification_companyId_idx" ON "StudentCertification"("companyId");

-- CreateIndex
CREATE INDEX "StudentCertification_studentId_idx" ON "StudentCertification"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentDraft_convertedStudentId_key" ON "StudentDraft"("convertedStudentId");

-- CreateIndex
CREATE INDEX "StudentDraft_companyId_status_updatedAt_idx" ON "StudentDraft"("companyId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "StudentDraft_reservedCode_idx" ON "StudentDraft"("reservedCode");

-- CreateIndex
CREATE INDEX "StudentDraft_createdById_idx" ON "StudentDraft"("createdById");

-- Partial unique index: active registration drafts cannot reserve the same manual Student ID simultaneously.
CREATE UNIQUE INDEX "StudentDraft_active_reservedCode_key"
  ON "StudentDraft"("reservedCode")
  WHERE "status" = 'DRAFT' AND "reservedCode" IS NOT NULL;

-- CreateIndex
CREATE INDEX "Student_companyId_status_archivedAt_idx" ON "Student"("companyId", "status", "archivedAt");

-- CreateIndex
CREATE INDEX "Student_intendedCourseId_idx" ON "Student"("intendedCourseId");

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_intendedCourseId_fkey" FOREIGN KEY ("intendedCourseId") REFERENCES "Course"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentEducation" ADD CONSTRAINT "StudentEducation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentEducation" ADD CONSTRAINT "StudentEducation_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentCareerPreference" ADD CONSTRAINT "StudentCareerPreference_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentCareerPreference" ADD CONSTRAINT "StudentCareerPreference_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentSkill" ADD CONSTRAINT "StudentSkill_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentSkill" ADD CONSTRAINT "StudentSkill_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentCertification" ADD CONSTRAINT "StudentCertification_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentCertification" ADD CONSTRAINT "StudentCertification_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentDraft" ADD CONSTRAINT "StudentDraft_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentDraft" ADD CONSTRAINT "StudentDraft_convertedStudentId_fkey" FOREIGN KEY ("convertedStudentId") REFERENCES "Student"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentDraft" ADD CONSTRAINT "StudentDraft_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentDraft" ADD CONSTRAINT "StudentDraft_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
