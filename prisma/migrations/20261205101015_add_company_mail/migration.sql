-- CreateTable
CREATE TABLE "CompanyMailOAuthState" (
    "id" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "zohoRegion" TEXT NOT NULL,
    "disclosureAcceptedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyMailOAuthState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyMailAccount" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "zohoAccountId" TEXT NOT NULL,
    "zohoRegion" TEXT NOT NULL,
    "mailboxEmail" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CONNECTED',
    "accessTokenEnc" TEXT,
    "refreshTokenEnc" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "scopes" TEXT NOT NULL,
    "disclosureAcceptedAt" TIMESTAMP(3) NOT NULL,
    "connectedAt" TIMESTAMP(3) NOT NULL,
    "lastSyncedAt" TIMESTAMP(3),
    "lastSyncStatus" TEXT NOT NULL DEFAULT 'IDLE',
    "lastSyncError" TEXT,
    "disconnectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyMailAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyMailMessage" (
    "id" TEXT NOT NULL,
    "mailAccountId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "zohoMessageId" TEXT NOT NULL,
    "zohoFolderId" TEXT NOT NULL,
    "folder" TEXT NOT NULL,
    "fromAddress" TEXT NOT NULL,
    "toAddresses" TEXT[],
    "ccAddresses" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "subject" TEXT NOT NULL,
    "hasAttachments" BOOLEAN NOT NULL DEFAULT false,
    "messageDate" TIMESTAMP(3) NOT NULL,
    "syncStatus" TEXT NOT NULL DEFAULT 'SYNCED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyMailMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CompanyMailOAuthState_stateHash_key" ON "CompanyMailOAuthState"("stateHash");

-- CreateIndex
CREATE INDEX "CompanyMailOAuthState_userId_expiresAt_idx" ON "CompanyMailOAuthState"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "CompanyMailOAuthState_expiresAt_idx" ON "CompanyMailOAuthState"("expiresAt");

-- CreateIndex
CREATE INDEX "CompanyMailAccount_companyId_status_idx" ON "CompanyMailAccount"("companyId", "status");

-- CreateIndex
CREATE INDEX "CompanyMailAccount_userId_idx" ON "CompanyMailAccount"("userId");

-- CreateIndex
CREATE INDEX "CompanyMailAccount_mailboxEmail_idx" ON "CompanyMailAccount"("mailboxEmail");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyMailAccount_employeeId_companyId_key" ON "CompanyMailAccount"("employeeId", "companyId");

-- CreateIndex
CREATE INDEX "CompanyMailMessage_companyId_messageDate_idx" ON "CompanyMailMessage"("companyId", "messageDate");

-- CreateIndex
CREATE INDEX "CompanyMailMessage_employeeId_messageDate_idx" ON "CompanyMailMessage"("employeeId", "messageDate");

-- CreateIndex
CREATE INDEX "CompanyMailMessage_mailAccountId_folder_messageDate_idx" ON "CompanyMailMessage"("mailAccountId", "folder", "messageDate");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyMailMessage_mailAccountId_zohoMessageId_key" ON "CompanyMailMessage"("mailAccountId", "zohoMessageId");

-- AddForeignKey
ALTER TABLE "CompanyMailOAuthState" ADD CONSTRAINT "CompanyMailOAuthState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyMailOAuthState" ADD CONSTRAINT "CompanyMailOAuthState_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyMailOAuthState" ADD CONSTRAINT "CompanyMailOAuthState_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyMailAccount" ADD CONSTRAINT "CompanyMailAccount_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyMailAccount" ADD CONSTRAINT "CompanyMailAccount_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyMailAccount" ADD CONSTRAINT "CompanyMailAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyMailMessage" ADD CONSTRAINT "CompanyMailMessage_mailAccountId_fkey" FOREIGN KEY ("mailAccountId") REFERENCES "CompanyMailAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyMailMessage" ADD CONSTRAINT "CompanyMailMessage_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyMailMessage" ADD CONSTRAINT "CompanyMailMessage_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
