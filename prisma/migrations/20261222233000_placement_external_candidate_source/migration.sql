-- Batch 2B follow-up: persist external candidate source additively.

ALTER TABLE "ExternalCandidate" ADD COLUMN "source" TEXT;
