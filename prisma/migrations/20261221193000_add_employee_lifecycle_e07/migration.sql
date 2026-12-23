-- E07: Employee Lifecycle Management (safe additive migration)

-- Nullable self-reference for rejoining history chain (new Employee ID preserved)
ALTER TABLE "Employee" ADD COLUMN "previousEmployeeId" TEXT;
CREATE INDEX "Employee_previousEmployeeId_idx" ON "Employee"("previousEmployeeId");
ALTER TABLE "Employee"
    ADD CONSTRAINT "Employee_previousEmployeeId_fkey"
    FOREIGN KEY ("previousEmployeeId") REFERENCES "Employee"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

-- Probation extension / confirmation recommendation requests (CA -> SA approval)
CREATE TABLE "ProbationActionRequest" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "requestType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_SA',
    "proposedEndDate" DATE,
    "proposedConfirmedAt" DATE,
    "effectiveDate" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "requestedById" TEXT NOT NULL,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "decisionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProbationActionRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ProbationActionRequest_employeeId_status_idx"
    ON "ProbationActionRequest"("employeeId", "status");
CREATE INDEX "ProbationActionRequest_status_createdAt_idx"
    ON "ProbationActionRequest"("status", "createdAt");

-- At most one active pending SA request per employee & requestType
CREATE UNIQUE INDEX "ProbationActionRequest_employee_type_pending_key"
    ON "ProbationActionRequest"("employeeId", "requestType")
    WHERE "status" = 'PENDING_SA';

ALTER TABLE "ProbationActionRequest"
    ADD CONSTRAINT "ProbationActionRequest_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProbationActionRequest"
    ADD CONSTRAINT "ProbationActionRequest_requestedById_fkey"
    FOREIGN KEY ("requestedById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProbationActionRequest"
    ADD CONSTRAINT "ProbationActionRequest_reviewedById_fkey"
    FOREIGN KEY ("reviewedById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- Employee resignation requests (Employee -> HR review -> SA approval)
CREATE TABLE "EmployeeResignationRequest" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "companyIds" JSONB NOT NULL,
    "resignationDate" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "proposedLastWorkingDate" DATE NOT NULL,
    "noticePeriodDays" INTEGER NOT NULL,
    "isDuringProbation" BOOLEAN NOT NULL DEFAULT false,
    "remarks" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING_HR',
    "submittedById" TEXT NOT NULL,
    "hrReviewerId" TEXT,
    "hrReviewedAt" TIMESTAMP(3),
    "hrRecommendation" TEXT,
    "hrComments" TEXT,
    "saApproverId" TEXT,
    "saApprovedAt" TIMESTAMP(3),
    "saDecisionReason" TEXT,
    "approvedLastWorkingDate" DATE,
    "actualLastWorkingDate" DATE,
    "noticeShortfallDays" INTEGER,
    "noticeBuyoutRequested" BOOLEAN NOT NULL DEFAULT false,
    "withdrawalReason" TEXT,
    "withdrawalRequestedAt" TIMESTAMP(3),
    "withdrawalRequestedById" TEXT,
    "withdrawalDecidedById" TEXT,
    "withdrawalDecidedAt" TIMESTAMP(3),
    "withdrawalDecisionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeResignationRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmployeeResignationRequest_employeeId_status_idx"
    ON "EmployeeResignationRequest"("employeeId", "status");
CREATE INDEX "EmployeeResignationRequest_status_createdAt_idx"
    ON "EmployeeResignationRequest"("status", "createdAt");

ALTER TABLE "EmployeeResignationRequest"
    ADD CONSTRAINT "EmployeeResignationRequest_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeResignationRequest"
    ADD CONSTRAINT "EmployeeResignationRequest_submittedById_fkey"
    FOREIGN KEY ("submittedById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmployeeResignationRequest"
    ADD CONSTRAINT "EmployeeResignationRequest_hrReviewerId_fkey"
    FOREIGN KEY ("hrReviewerId") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmployeeResignationRequest"
    ADD CONSTRAINT "EmployeeResignationRequest_saApproverId_fkey"
    FOREIGN KEY ("saApproverId") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmployeeResignationRequest"
    ADD CONSTRAINT "EmployeeResignationRequest_withdrawalRequestedById_fkey"
    FOREIGN KEY ("withdrawalRequestedById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmployeeResignationRequest"
    ADD CONSTRAINT "EmployeeResignationRequest_withdrawalDecidedById_fkey"
    FOREIGN KEY ("withdrawalDecidedById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- Employee exit records (clearance checklist & letter issuance tracking)
CREATE TABLE "EmployeeExitRecord" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "resignationRequestId" TEXT,
    "exitType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "companyIds" JSONB NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "actualLastWorkingDate" DATE,
    "appliedAt" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "remarks" TEXT,
    "createdById" TEXT NOT NULL,
    "workHandoverDone" BOOLEAN NOT NULL DEFAULT false,
    "assetReturnDone" BOOLEAN NOT NULL DEFAULT false,
    "hrClearanceDone" BOOLEAN NOT NULL DEFAULT false,
    "accountsClearanceDone" BOOLEAN NOT NULL DEFAULT false,
    "itClearanceDone" BOOLEAN NOT NULL DEFAULT false,
    "exitInterviewDone" BOOLEAN NOT NULL DEFAULT false,
    "exitInterviewNotes" TEXT,
    "clearanceRemarks" TEXT,
    "relievingLetterStatus" TEXT NOT NULL DEFAULT 'NOT_ISSUED',
    "relievingLetterIssuedAt" TIMESTAMP(3),
    "relievingLetterOverrideReason" TEXT,
    "relievingLetterAuthorizedById" TEXT,
    "experienceLetterStatus" TEXT NOT NULL DEFAULT 'NOT_ISSUED',
    "experienceLetterIssuedAt" TIMESTAMP(3),
    "experienceLetterAuthorizedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeExitRecord_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EmployeeExitRecord_resignationRequestId_key"
    ON "EmployeeExitRecord"("resignationRequestId");
CREATE INDEX "EmployeeExitRecord_employeeId_status_idx"
    ON "EmployeeExitRecord"("employeeId", "status");
CREATE INDEX "EmployeeExitRecord_status_effectiveDate_idx"
    ON "EmployeeExitRecord"("status", "effectiveDate");

ALTER TABLE "EmployeeExitRecord"
    ADD CONSTRAINT "EmployeeExitRecord_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeExitRecord"
    ADD CONSTRAINT "EmployeeExitRecord_resignationRequestId_fkey"
    FOREIGN KEY ("resignationRequestId") REFERENCES "EmployeeResignationRequest"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmployeeExitRecord"
    ADD CONSTRAINT "EmployeeExitRecord_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmployeeExitRecord"
    ADD CONSTRAINT "EmployeeExitRecord_relievingLetterAuthorizedById_fkey"
    FOREIGN KEY ("relievingLetterAuthorizedById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmployeeExitRecord"
    ADD CONSTRAINT "EmployeeExitRecord_experienceLetterAuthorizedById_fkey"
    FOREIGN KEY ("experienceLetterAuthorizedById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
