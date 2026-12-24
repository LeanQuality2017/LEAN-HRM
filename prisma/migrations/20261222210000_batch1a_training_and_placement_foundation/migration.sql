-- AlterTable
ALTER TABLE "Assessment" ADD COLUMN     "passingScore" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "Student" ADD COLUMN     "dropoutReason" TEXT,
ADD COLUMN     "droppedAt" TIMESTAMP(3),
ADD COLUMN     "earlyInterviewApproved" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "earlyInterviewApprovedAt" TIMESTAMP(3),
ADD COLUMN     "earlyInterviewApprovedById" TEXT,
ADD COLUMN     "earlyInterviewReason" TEXT,
ADD COLUMN     "rejoinedAt" TIMESTAMP(3),
ADD COLUMN     "trainingCompletedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "StudentEnrollment" ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "dropReason" TEXT,
ADD COLUMN     "droppedAt" TIMESTAMP(3),
ADD COLUMN     "remarks" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "StudentBatchAttendance" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PRESENT',
    "remarks" TEXT,
    "markedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentBatchAttendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalCandidate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "qualification" TEXT,
    "experienceType" TEXT NOT NULL DEFAULT 'FRESHER',
    "totalExperienceYears" DECIMAL(4,1),
    "skillsSummary" TEXT,
    "resumeDocumentId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalCandidate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlacementReferral" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "studentId" TEXT,
    "externalCandidateId" TEXT,
    "companyName" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "jobLocation" TEXT,
    "status" TEXT NOT NULL DEFAULT 'REFERRED',
    "referredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "referredById" TEXT,
    "rejectionReason" TEXT,
    "withdrawnReason" TEXT,
    "earlyInterviewApproved" BOOLEAN NOT NULL DEFAULT false,
    "earlyInterviewApprovedById" TEXT,
    "earlyInterviewReason" TEXT,
    "actualJoiningDate" TIMESTAMP(3),
    "confirmedBy" TEXT,
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlacementReferral_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlacementInterview" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "referralId" TEXT NOT NULL,
    "studentId" TEXT,
    "externalCandidateId" TEXT,
    "roundNumber" INTEGER NOT NULL DEFAULT 1,
    "roundName" TEXT NOT NULL,
    "scheduledAt" TIMESTAMP(3),
    "mode" TEXT,
    "interviewerName" TEXT,
    "outcome" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "feedback" TEXT,
    "recordedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlacementInterview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlacementOffer" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "referralId" TEXT NOT NULL,
    "studentId" TEXT,
    "externalCandidateId" TEXT,
    "annualCtcInr" DECIMAL(12,2),
    "offerLetterRef" TEXT,
    "offerDate" TIMESTAMP(3),
    "joiningDate" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "acceptedAt" TIMESTAMP(3),
    "declinedAt" TIMESTAMP(3),
    "declineReason" TEXT,
    "actualJoiningDate" TIMESTAMP(3),
    "confirmedBy" TEXT,
    "remarks" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlacementOffer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StudentBatchAttendance_companyId_idx" ON "StudentBatchAttendance"("companyId");

-- CreateIndex
CREATE INDEX "StudentBatchAttendance_batchId_date_idx" ON "StudentBatchAttendance"("batchId", "date");

-- CreateIndex
CREATE INDEX "StudentBatchAttendance_studentId_date_idx" ON "StudentBatchAttendance"("studentId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "StudentBatchAttendance_batchId_studentId_date_key" ON "StudentBatchAttendance"("batchId", "studentId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalCandidate_code_key" ON "ExternalCandidate"("code");

-- CreateIndex
CREATE INDEX "ExternalCandidate_companyId_idx" ON "ExternalCandidate"("companyId");

-- CreateIndex
CREATE INDEX "ExternalCandidate_companyId_status_archivedAt_idx" ON "ExternalCandidate"("companyId", "status", "archivedAt");

-- CreateIndex
CREATE INDEX "PlacementReferral_companyId_idx" ON "PlacementReferral"("companyId");

-- CreateIndex
CREATE INDEX "PlacementReferral_studentId_idx" ON "PlacementReferral"("studentId");

-- CreateIndex
CREATE INDEX "PlacementReferral_externalCandidateId_idx" ON "PlacementReferral"("externalCandidateId");

-- CreateIndex
CREATE INDEX "PlacementReferral_companyId_status_idx" ON "PlacementReferral"("companyId", "status");

-- CreateIndex
CREATE INDEX "PlacementInterview_companyId_idx" ON "PlacementInterview"("companyId");

-- CreateIndex
CREATE INDEX "PlacementInterview_referralId_roundNumber_idx" ON "PlacementInterview"("referralId", "roundNumber");

-- CreateIndex
CREATE INDEX "PlacementInterview_studentId_idx" ON "PlacementInterview"("studentId");

-- CreateIndex
CREATE INDEX "PlacementInterview_externalCandidateId_idx" ON "PlacementInterview"("externalCandidateId");

-- CreateIndex
CREATE INDEX "PlacementOffer_companyId_idx" ON "PlacementOffer"("companyId");

-- CreateIndex
CREATE INDEX "PlacementOffer_referralId_idx" ON "PlacementOffer"("referralId");

-- CreateIndex
CREATE INDEX "PlacementOffer_studentId_idx" ON "PlacementOffer"("studentId");

-- CreateIndex
CREATE INDEX "PlacementOffer_externalCandidateId_idx" ON "PlacementOffer"("externalCandidateId");

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_earlyInterviewApprovedById_fkey" FOREIGN KEY ("earlyInterviewApprovedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentBatchAttendance" ADD CONSTRAINT "StudentBatchAttendance_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentBatchAttendance" ADD CONSTRAINT "StudentBatchAttendance_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentBatchAttendance" ADD CONSTRAINT "StudentBatchAttendance_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentBatchAttendance" ADD CONSTRAINT "StudentBatchAttendance_markedById_fkey" FOREIGN KEY ("markedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalCandidate" ADD CONSTRAINT "ExternalCandidate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalCandidate" ADD CONSTRAINT "ExternalCandidate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalCandidate" ADD CONSTRAINT "ExternalCandidate_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementReferral" ADD CONSTRAINT "PlacementReferral_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementReferral" ADD CONSTRAINT "PlacementReferral_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementReferral" ADD CONSTRAINT "PlacementReferral_externalCandidateId_fkey" FOREIGN KEY ("externalCandidateId") REFERENCES "ExternalCandidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementReferral" ADD CONSTRAINT "PlacementReferral_referredById_fkey" FOREIGN KEY ("referredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementReferral" ADD CONSTRAINT "PlacementReferral_earlyInterviewApprovedById_fkey" FOREIGN KEY ("earlyInterviewApprovedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementInterview" ADD CONSTRAINT "PlacementInterview_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementInterview" ADD CONSTRAINT "PlacementInterview_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "PlacementReferral"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementInterview" ADD CONSTRAINT "PlacementInterview_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementInterview" ADD CONSTRAINT "PlacementInterview_externalCandidateId_fkey" FOREIGN KEY ("externalCandidateId") REFERENCES "ExternalCandidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementInterview" ADD CONSTRAINT "PlacementInterview_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementOffer" ADD CONSTRAINT "PlacementOffer_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementOffer" ADD CONSTRAINT "PlacementOffer_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "PlacementReferral"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementOffer" ADD CONSTRAINT "PlacementOffer_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementOffer" ADD CONSTRAINT "PlacementOffer_externalCandidateId_fkey" FOREIGN KEY ("externalCandidateId") REFERENCES "ExternalCandidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlacementOffer" ADD CONSTRAINT "PlacementOffer_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

