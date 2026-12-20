-- Phase 08B.4F: Optimize payroll and salary database indexes.
-- 1. Drop exact duplicate ordinary index on CompanyPayRuleVersion (covered by UNIQUE CompanyPayRuleVersion_companyId_effectiveFrom_key).
-- 2. Drop redundant left-prefix ordinary index on SalaryProposalComponent (covered by UNIQUE SalaryProposalComponent_proposalId_code_key).
-- 3. Drop redundant left-prefix ordinary index on SalaryTemplate (covered by UNIQUE SalaryTemplate_companyId_name_key and SalaryTemplate_companyId_archivedAt_idx).
-- 4. Add missing FK index on SalaryStructureProposal.submittedById (ON DELETE SET NULL to User), matching createdById and reviewedById.
--
-- Production rollout note: For large live tables, execute equivalent DROP INDEX CONCURRENTLY / CREATE INDEX CONCURRENTLY
-- statements outside a transaction block, then mark the migration applied via `prisma migrate resolve --applied`.

-- DropIndex
DROP INDEX "CompanyPayRuleVersion_companyId_effectiveFrom_idx";

-- DropIndex
DROP INDEX "SalaryProposalComponent_proposalId_idx";

-- DropIndex
DROP INDEX "SalaryTemplate_companyId_idx";

-- CreateIndex
CREATE INDEX "SalaryStructureProposal_submittedById_idx" ON "SalaryStructureProposal"("submittedById");
