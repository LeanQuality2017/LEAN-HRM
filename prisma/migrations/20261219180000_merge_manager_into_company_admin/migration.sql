BEGIN;
LOCK TABLE "User", "Employee", "EmployeeCompanyAssignment", "UserCompanyScope" IN SHARE ROW EXCLUSIVE MODE;

-- An employment link is not blanket authorization across companies.
-- Stop before any writes if an account needs a scope decision.
DO $$
BEGIN
  IF EXISTS (
    SELECT u.id FROM "User" u
    LEFT JOIN "Employee" e ON e."userId" = u.id
    LEFT JOIN "EmployeeCompanyAssignment" a ON a."employeeId" = e.id
    WHERE u.role = 'MANAGER'
    GROUP BY u.id HAVING count(a.id) <> 1
  ) THEN
    RAISE EXCEPTION 'Resolve managers with missing or multiple company assignments before conversion';
  END IF;
END $$;

DELETE FROM "UserCompanyScope" s USING "User" u
WHERE s."userId" = u.id AND u.role = 'MANAGER';

INSERT INTO "UserCompanyScope" (id, "userId", "companyId")
SELECT gen_random_uuid()::text, u.id, a."companyId"
FROM "User" u
JOIN "Employee" e ON e."userId" = u.id
JOIN "EmployeeCompanyAssignment" a ON a."employeeId" = e.id
WHERE u.role = 'MANAGER';

UPDATE "User" SET role = 'COMPANY_ADMIN', "tokenVersion" = "tokenVersion" + 1, "updatedAt" = CURRENT_TIMESTAMP WHERE role = 'MANAGER';
COMMIT;
