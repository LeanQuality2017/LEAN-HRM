-- Batch 2B: Placement management persistence (additive only)

-- AlterTable (legacy Placement: explicit confirmation fields + soft archive; no backfill)
ALTER TABLE "Placement" ADD COLUMN "actualJoiningDate" TIMESTAMP(3),
ADD COLUMN "confirmedBy" TEXT,
ADD COLUMN "archivedAt" TIMESTAMP(3),
ADD COLUMN "createdById" TEXT,
ADD COLUMN "updatedById" TEXT,
ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable (PlacementReferral: hiring partner relationship + follow-up)
ALTER TABLE "PlacementReferral" ADD COLUMN "hiringCompanyId" TEXT,
ADD COLUMN "recruiterId" TEXT,
ADD COLUMN "nextFollowUpAt" TIMESTAMP(3);

-- AlterTable (PlacementInterview: explicit status/result aligned to domain contract)
ALTER TABLE "PlacementInterview" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
ADD COLUMN "result" TEXT NOT NULL DEFAULT 'PENDING';

-- Align existing offer status values to the placement domain contract (no data loss)
UPDATE "PlacementOffer"
SET "status" = CASE "status"
    WHEN 'PENDING' THEN 'OFFER_RECEIVED'
    WHEN 'ACCEPTED' THEN 'OFFER_ACCEPTED'
    WHEN 'DECLINED' THEN 'OFFER_DECLINED'
    WHEN 'JOINED' THEN 'OFFER_ACCEPTED'
    ELSE "status"
END;

ALTER TABLE "PlacementOffer" ALTER COLUMN "status" SET DEFAULT 'OFFER_RECEIVED';

-- CreateTable HiringCompany
CREATE TABLE "HiringCompany" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "website" TEXT,
    "location" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HiringCompany_pkey" PRIMARY KEY ("id")
);

-- CreateTable Recruiter
CREATE TABLE "Recruiter" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "hiringCompanyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Recruiter_pkey" PRIMARY KEY ("id")
);

-- CreateTable PlacementFollowUp
CREATE TABLE "PlacementFollowUp" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "referralId" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "completedAt" TIMESTAMP(3),
    "remindedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlacementFollowUp_pkey" PRIMARY KEY ("id")
);

-- Indexes
CREATE INDEX "Placement_companyId_archivedAt_idx" ON "Placement"("companyId", "archivedAt");
CREATE INDEX "PlacementReferral_hiringCompanyId_idx" ON "PlacementReferral"("hiringCompanyId");
CREATE INDEX "PlacementReferral_recruiterId_idx" ON "PlacementReferral"("recruiterId");
CREATE INDEX "PlacementReferral_companyId_nextFollowUpAt_idx" ON "PlacementReferral"("companyId", "nextFollowUpAt");
CREATE INDEX "PlacementReferral_companyId_hiringCompanyId_status_idx" ON "PlacementReferral"("companyId", "hiringCompanyId", "status");
CREATE INDEX "PlacementOffer_companyId_status_idx" ON "PlacementOffer"("companyId", "status");
CREATE UNIQUE INDEX "HiringCompany_companyId_normalizedName_key" ON "HiringCompany"("companyId", "normalizedName");
CREATE INDEX "HiringCompany_companyId_archivedAt_idx" ON "HiringCompany"("companyId", "archivedAt");
CREATE INDEX "Recruiter_companyId_idx" ON "Recruiter"("companyId");
CREATE INDEX "Recruiter_hiringCompanyId_idx" ON "Recruiter"("hiringCompanyId");
CREATE INDEX "Recruiter_companyId_archivedAt_idx" ON "Recruiter"("companyId", "archivedAt");
CREATE INDEX "PlacementFollowUp_companyId_dueAt_idx" ON "PlacementFollowUp"("companyId", "dueAt");
CREATE INDEX "PlacementFollowUp_referralId_completedAt_idx" ON "PlacementFollowUp"("referralId", "completedAt");

-- Replace non-unique interview round index with unique concurrency protection
DROP INDEX IF EXISTS "PlacementInterview_referralId_roundNumber_idx";
CREATE UNIQUE INDEX "PlacementInterview_referralId_roundNumber_key" ON "PlacementInterview"("referralId", "roundNumber");

-- Concurrency protection: one active offer per referral
CREATE UNIQUE INDEX "PlacementOffer_one_active_per_referral_key"
ON "PlacementOffer"("referralId")
WHERE "status" IN ('OFFER_RECEIVED', 'OFFER_ACCEPTED');

-- Concurrency protection: no duplicate active referrals for the same candidate, hiring company and normalized role
CREATE UNIQUE INDEX "PlacementReferral_active_student_identity_key"
ON "PlacementReferral"("companyId", "studentId", "hiringCompanyId", lower(btrim("role")))
WHERE "studentId" IS NOT NULL
  AND "hiringCompanyId" IS NOT NULL
  AND "status" NOT IN ('REJECTED', 'WITHDRAWN');

CREATE UNIQUE INDEX "PlacementReferral_active_external_identity_key"
ON "PlacementReferral"("companyId", "externalCandidateId", "hiringCompanyId", lower(btrim("role")))
WHERE "externalCandidateId" IS NOT NULL
  AND "hiringCompanyId" IS NOT NULL
  AND "status" NOT IN ('REJECTED', 'WITHDRAWN');

-- Foreign keys
ALTER TABLE "HiringCompany" ADD CONSTRAINT "HiringCompany_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HiringCompany" ADD CONSTRAINT "HiringCompany_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "HiringCompany" ADD CONSTRAINT "HiringCompany_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Recruiter" ADD CONSTRAINT "Recruiter_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Recruiter" ADD CONSTRAINT "Recruiter_hiringCompanyId_fkey" FOREIGN KEY ("hiringCompanyId") REFERENCES "HiringCompany"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Recruiter" ADD CONSTRAINT "Recruiter_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PlacementFollowUp" ADD CONSTRAINT "PlacementFollowUp_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PlacementFollowUp" ADD CONSTRAINT "PlacementFollowUp_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "PlacementReferral"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PlacementFollowUp" ADD CONSTRAINT "PlacementFollowUp_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PlacementReferral" ADD CONSTRAINT "PlacementReferral_hiringCompanyId_fkey" FOREIGN KEY ("hiringCompanyId") REFERENCES "HiringCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PlacementReferral" ADD CONSTRAINT "PlacementReferral_recruiterId_fkey" FOREIGN KEY ("recruiterId") REFERENCES "Recruiter"("id") ON DELETE SET NULL ON UPDATE CASCADE;
