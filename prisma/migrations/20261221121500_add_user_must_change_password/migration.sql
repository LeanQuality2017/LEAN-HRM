-- Additive migration: track mandatory password change after initial bootstrap login
ALTER TABLE "User" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
