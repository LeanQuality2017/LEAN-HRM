-- OPT-03B.4D: Additive Document soft-delete columns preserving storage objects and historical metadata
-- No rows are deleted; existing records remain active with deletedAt = NULL.

ALTER TABLE "Document"
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "deletedById" TEXT,
  ADD COLUMN IF NOT EXISTS "deleteReason" TEXT,
  ADD COLUMN IF NOT EXISTS "replacedById" TEXT;

CREATE INDEX IF NOT EXISTS "Document_ownerType_ownerId_deletedAt_idx" ON "Document"("ownerType", "ownerId", "deletedAt");
CREATE INDEX IF NOT EXISTS "Document_deletedAt_idx" ON "Document"("deletedAt");
