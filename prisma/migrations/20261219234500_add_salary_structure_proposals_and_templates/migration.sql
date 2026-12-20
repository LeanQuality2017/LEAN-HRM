-- Phase 08B.4D.1: Employee Salary Structure Management — Backend Foundation, Versioning and Calculation
-- Strictly additive, non-destructive migration. Existing legacy SalaryStructure and SalaryComponent rows remain untouched.
-- Legacy SalaryStructure.companyId stays NULL; ownership is NEVER inferred for ambiguous historical records.

-- AlterTable: SalaryStructure
ALTER TABLE "SalaryStructure" ADD COLUMN "companyId" TEXT;
ALTER TABLE "SalaryStructure" ADD COLUMN "sourceProposalId" TEXT;
ALTER TABLE "SalaryStructure" ADD COLUMN "approvedById" TEXT;
ALTER TABLE "SalaryStructure" ADD COLUMN "approvedAt" TIMESTAMP(3);
ALTER TABLE "SalaryStructure" ADD COLUMN "changeReason" TEXT;
ALTER TABLE "SalaryStructure" ADD COLUMN "versionNumber" INTEGER NOT NULL DEFAULT 1;

-- AlterTable: SalaryComponent
ALTER TABLE "SalaryComponent" ADD COLUMN "code" TEXT;
ALTER TABLE "SalaryComponent" ADD COLUMN "displayName" TEXT;
ALTER TABLE "SalaryComponent" ADD COLUMN "calculationType" TEXT NOT NULL DEFAULT 'FIXED_AMOUNT';
ALTER TABLE "SalaryComponent" ADD COLUMN "percentageValue" DECIMAL(7,4);
ALTER TABLE "SalaryComponent" ADD COLUMN "percentageBasis" TEXT;

-- CreateTable: SalaryStructureProposal
CREATE TABLE "SalaryStructureProposal" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "isInitialSetup" BOOLEAN NOT NULL DEFAULT false,
    "changeReason" TEXT,
    "previousStructureId" TEXT,
    "approvedStructureId" TEXT,
    "createdById" TEXT,
    "submittedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewComment" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "monthlyBasic" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "monthlyGross" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "monthlyFixedDeductions" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "annualizedGross" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "preStatutoryBalance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalaryStructureProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable: SalaryProposalComponent
CREATE TABLE "SalaryProposalComponent" (
    "id" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "calculationType" TEXT NOT NULL,
    "fixedAmount" DECIMAL(12,2),
    "percentageValue" DECIMAL(7,4),
    "percentageBasis" TEXT,
    "resolvedAmount" DECIMAL(12,2) NOT NULL,
    "isTaxable" BOOLEAN NOT NULL DEFAULT true,
    "isStatutory" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalaryProposalComponent_pkey" PRIMARY KEY ("id")
);

-- CreateTable: SalaryTemplate
CREATE TABLE "SalaryTemplate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "componentsJson" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalaryTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SalaryStructure_sourceProposalId_key" ON "SalaryStructure"("sourceProposalId");
CREATE INDEX "SalaryStructure_companyId_employeeId_effectiveFrom_idx" ON "SalaryStructure"("companyId", "employeeId", "effectiveFrom");
CREATE INDEX "SalaryStructure_approvedById_idx" ON "SalaryStructure"("approvedById");

CREATE INDEX "SalaryComponent_structureId_code_idx" ON "SalaryComponent"("structureId", "code");

CREATE UNIQUE INDEX "SalaryStructureProposal_approvedStructureId_key" ON "SalaryStructureProposal"("approvedStructureId");
CREATE INDEX "SalaryStructureProposal_companyId_status_idx" ON "SalaryStructureProposal"("companyId", "status");
CREATE INDEX "SalaryStructureProposal_companyId_employeeId_status_idx" ON "SalaryStructureProposal"("companyId", "employeeId", "status");
CREATE INDEX "SalaryStructureProposal_employeeId_effectiveFrom_idx" ON "SalaryStructureProposal"("employeeId", "effectiveFrom");
CREATE INDEX "SalaryStructureProposal_previousStructureId_idx" ON "SalaryStructureProposal"("previousStructureId");
CREATE INDEX "SalaryStructureProposal_createdById_idx" ON "SalaryStructureProposal"("createdById");
CREATE INDEX "SalaryStructureProposal_reviewedById_idx" ON "SalaryStructureProposal"("reviewedById");

CREATE UNIQUE INDEX "SalaryProposalComponent_proposalId_code_key" ON "SalaryProposalComponent"("proposalId", "code");
CREATE INDEX "SalaryProposalComponent_proposalId_idx" ON "SalaryProposalComponent"("proposalId");

CREATE UNIQUE INDEX "SalaryTemplate_companyId_name_key" ON "SalaryTemplate"("companyId", "name");
CREATE INDEX "SalaryTemplate_companyId_idx" ON "SalaryTemplate"("companyId");
CREATE INDEX "SalaryTemplate_createdById_idx" ON "SalaryTemplate"("createdById");

-- AddForeignKey
ALTER TABLE "SalaryStructure" ADD CONSTRAINT "SalaryStructure_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalaryStructure" ADD CONSTRAINT "SalaryStructure_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SalaryStructureProposal" ADD CONSTRAINT "SalaryStructureProposal_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalaryStructureProposal" ADD CONSTRAINT "SalaryStructureProposal_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalaryStructureProposal" ADD CONSTRAINT "SalaryStructureProposal_previousStructureId_fkey" FOREIGN KEY ("previousStructureId") REFERENCES "SalaryStructure"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SalaryStructureProposal" ADD CONSTRAINT "SalaryStructureProposal_approvedStructureId_fkey" FOREIGN KEY ("approvedStructureId") REFERENCES "SalaryStructure"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SalaryStructureProposal" ADD CONSTRAINT "SalaryStructureProposal_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SalaryStructureProposal" ADD CONSTRAINT "SalaryStructureProposal_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SalaryStructureProposal" ADD CONSTRAINT "SalaryStructureProposal_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SalaryProposalComponent" ADD CONSTRAINT "SalaryProposalComponent_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "SalaryStructureProposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SalaryTemplate" ADD CONSTRAINT "SalaryTemplate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalaryTemplate" ADD CONSTRAINT "SalaryTemplate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
