-- SA-05: Company Mail support for independent SUPER_ADMIN mailboxes.
-- Additive and backward-compatible: existing employee-linked OAuth states,
-- mailboxes, encrypted tokens, and historical messages remain unchanged.
ALTER TABLE "CompanyMailOAuthState" ALTER COLUMN "employeeId" DROP NOT NULL;
ALTER TABLE "CompanyMailAccount" ALTER COLUMN "employeeId" DROP NOT NULL;
ALTER TABLE "CompanyMailMessage" ALTER COLUMN "employeeId" DROP NOT NULL;

-- Background sync lease so manual/background jobs never overlap per mailbox.
ALTER TABLE "CompanyMailAccount" ADD COLUMN "syncLockToken" TEXT;
ALTER TABLE "CompanyMailAccount" ADD COLUMN "syncLockedAt" TIMESTAMP(3);

-- Per-message unread state for mailbox owner badges. Legacy rows default read.
ALTER TABLE "CompanyMailMessage" ADD COLUMN "isRead" BOOLEAN NOT NULL DEFAULT true;

-- One mailbox per User per company (covers independent owners with employeeId NULL).
CREATE UNIQUE INDEX "CompanyMailAccount_userId_companyId_key" ON "CompanyMailAccount"("userId", "companyId");
CREATE INDEX "CompanyMailAccount_status_lastSyncedAt_idx" ON "CompanyMailAccount"("status", "lastSyncedAt");
CREATE INDEX "CompanyMailMessage_mailAccountId_isRead_idx" ON "CompanyMailMessage"("mailAccountId", "isRead");
