BEGIN;
CREATE UNIQUE INDEX "StudentEnrollment_active_key" ON "StudentEnrollment" ("studentId", "batchId") WHERE "status" = 'ACTIVE';
CREATE INDEX "StudentEnrollment_studentId_batchId_idx" ON "StudentEnrollment" ("studentId", "batchId");
DROP INDEX "StudentEnrollment_studentId_batchId_key";
COMMIT;
