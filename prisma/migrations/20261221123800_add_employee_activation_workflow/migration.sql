-- Additive migration: E02B employee account activation requests & invitations
CREATE TABLE "EmployeeActivationRequest" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "requestedById" TEXT NOT NULL,
  "reviewedById" TEXT,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "version" INTEGER NOT NULL DEFAULT 1,
  "notes" TEXT,
  "decisionReason" TEXT,
  "submittedAt" TIMESTAMP(3),
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmployeeActivationRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EmployeeActivationInvitation" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "requestId" TEXT,
  "email" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "createdById" TEXT NOT NULL,
  "revokedById" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "sentAt" TIMESTAMP(3),
  "usedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "deliveryError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmployeeActivationInvitation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmployeeActivationRequest_companyId_idx" ON "EmployeeActivationRequest"("companyId");
CREATE INDEX "EmployeeActivationRequest_employeeId_idx" ON "EmployeeActivationRequest"("employeeId");
CREATE INDEX "EmployeeActivationRequest_status_idx" ON "EmployeeActivationRequest"("status");
CREATE INDEX "EmployeeActivationRequest_requestedById_idx" ON "EmployeeActivationRequest"("requestedById");

-- Enforce at most one open activation request per employee at the database level
CREATE UNIQUE INDEX "EmployeeActivationRequest_one_open_per_employee_idx"
  ON "EmployeeActivationRequest"("employeeId")
  WHERE "status" IN ('DRAFT', 'PENDING', 'RETURNED');

CREATE UNIQUE INDEX "EmployeeActivationInvitation_tokenHash_key" ON "EmployeeActivationInvitation"("tokenHash");
CREATE INDEX "EmployeeActivationInvitation_companyId_idx" ON "EmployeeActivationInvitation"("companyId");
CREATE INDEX "EmployeeActivationInvitation_employeeId_idx" ON "EmployeeActivationInvitation"("employeeId");
CREATE INDEX "EmployeeActivationInvitation_status_idx" ON "EmployeeActivationInvitation"("status");
CREATE INDEX "EmployeeActivationInvitation_expiresAt_idx" ON "EmployeeActivationInvitation"("expiresAt");

-- Enforce at most one active invitation per employee at the database level
CREATE UNIQUE INDEX "EmployeeActivationInvitation_one_active_per_employee_idx"
  ON "EmployeeActivationInvitation"("employeeId")
  WHERE "status" IN ('PENDING', 'SENT');

ALTER TABLE "EmployeeActivationRequest"
  ADD CONSTRAINT "EmployeeActivationRequest_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EmployeeActivationRequest"
  ADD CONSTRAINT "EmployeeActivationRequest_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "EmployeeActivationRequest"
  ADD CONSTRAINT "EmployeeActivationRequest_requestedById_fkey"
  FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "EmployeeActivationRequest"
  ADD CONSTRAINT "EmployeeActivationRequest_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "EmployeeActivationInvitation"
  ADD CONSTRAINT "EmployeeActivationInvitation_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EmployeeActivationInvitation"
  ADD CONSTRAINT "EmployeeActivationInvitation_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "EmployeeActivationInvitation"
  ADD CONSTRAINT "EmployeeActivationInvitation_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "EmployeeActivationInvitation"
  ADD CONSTRAINT "EmployeeActivationInvitation_requestId_fkey"
  FOREIGN KEY ("requestId") REFERENCES "EmployeeActivationRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "EmployeeActivationInvitation"
  ADD CONSTRAINT "EmployeeActivationInvitation_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "EmployeeActivationInvitation"
  ADD CONSTRAINT "EmployeeActivationInvitation_revokedById_fkey"
  FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
