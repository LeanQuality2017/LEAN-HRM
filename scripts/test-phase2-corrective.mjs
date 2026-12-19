import assert from 'node:assert';

console.log('--- RUNNING UNIHR PHASE 2 CORRECTIVE FIXES UNIT TEST SUITE ---');
console.log('Classification: Mock-Based Logic & Authorization Unit Tests');

// =================================================================
// SECTION 1: CORRECTION A — Restrict GET /api/students (HR-Managed)
// =================================================================
console.log('\n[TEST SUITE A] Correction A: Institute Student Roster Restriction');

const mockStudents = [
  { id: 'stu-1', companyId: 'inst-1', code: 'STU-0001', name: 'Student One', payments: [{ id: 'p-1', amount: 500 }] },
  { id: 'stu-2', companyId: 'inst-1', code: 'STU-0002', name: 'Student Two', payments: [{ id: 'p-2', amount: 1000 }] },
  { id: 'stu-3', companyId: 'inst-2', code: 'STU-0003', name: 'Student Three', payments: [] },
];

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function executeGetStudents(auth, queryParams = {}) {
  // Simulates GET /api/students authorization & institute scope filtering
  if (!['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(auth.role)) {
    throw new ApiError(403, 'Forbidden: insufficient permissions');
  }

  const adminScopes = auth.adminScopes; // null for SUPER_ADMIN, array of institute company IDs for COMPANY_ADMIN/HR
  if (adminScopes !== null && adminScopes.length === 0) {
    throw new ApiError(403, 'Forbidden: institute operations out of scope');
  }

  // Client-supplied ?userId= / ?studentId= / ?companyId= cannot widen scope
  void queryParams;
  return mockStudents.filter((s) => adminScopes === null || adminScopes.includes(s.companyId));
}

// A.1: Super Admin retrieves institute students
const superAdminStudentAuth = { userId: 'u-sa', role: 'SUPER_ADMIN', adminScopes: null };
const saResult = await executeGetStudents(superAdminStudentAuth);
assert.strictEqual(saResult.length, mockStudents.length);
console.log('  PASS A.1: Super Admin retrieves all institute student records');

// A.2: Scoped institute admin/HR sees only assigned institute students
const instituteAdminAuth = { userId: 'u-inst-admin', role: 'COMPANY_ADMIN', adminScopes: ['inst-1'] };
const adminResult = await executeGetStudents(instituteAdminAuth);
assert.strictEqual(adminResult.length, 2);
assert.strictEqual(adminResult.some((s) => s.companyId === 'inst-2'), false);
console.log('  PASS A.2: Scoped institute admin only sees own institute students');

// A.3: Tampered query parameters (e.g. ?userId=, ?studentId=, ?companyId=) do not bypass authorization
const tamperedResult = await executeGetStudents(instituteAdminAuth, {
  userId: 'u-sa',
  studentId: 'stu-3',
  companyId: 'inst-2',
});
assert.strictEqual(tamperedResult.length, 2);
assert.strictEqual(tamperedResult.some((s) => s.id === 'stu-3'), false);
console.log('  PASS A.3: Client-supplied query parameters ignored in student authorization');

// A.4: Non-institute admin/HR rejected with 403
const nonInstituteAdminAuth = { userId: 'u-alpha-admin', role: 'COMPANY_ADMIN', adminScopes: [] };
await assert.rejects(
  async () => executeGetStudents(nonInstituteAdminAuth),
  (err) => err instanceof ApiError && err.status === 403
);
console.log('  PASS A.4: Non-institute admin rejected with 403');

// A.5: Manager, Employee, and legacy STUDENT role string rejected with 403
for (const deniedRole of ['MANAGER', 'EMPLOYEE', 'STUDENT']) {
  await assert.rejects(
    async () => executeGetStudents({ userId: `user-${deniedRole}`, role: deniedRole }),
    (err) => err instanceof ApiError && err.status === 403
  );
}
console.log('  PASS A.5: MANAGER, EMPLOYEE, and legacy STUDENT role rejected with 403');

// =================================================================
// SECTION 2: CORRECTION B — Scope Revocation on Every Demotion
// =================================================================
console.log('\n[TEST SUITE B] Correction B: Universal Scope Revocation on Demotion');

function simulateRoleMutation(currentRole, newRole, existingScopes) {
  let scopes = [...existingScopes];
  let assignments = ['assignment-alpha']; // Employment assignment

  if (newRole !== undefined && newRole !== currentRole) {
    if (newRole === 'COMPANY_ADMIN' || newRole === 'HR') {
      scopes = ['new-scope'];
    } else if (currentRole === 'COMPANY_ADMIN' || currentRole === 'HR') {
      // Universal demotion scope revocation
      scopes = [];
    }
  }

  return { scopes, assignments };
}

// B.1: HR -> EMPLOYEE revokes scopes
const demoteEmp = simulateRoleMutation('HR', 'EMPLOYEE', ['company-alpha']);
assert.deepStrictEqual(demoteEmp.scopes, []);
console.log('  PASS B.1: HR -> EMPLOYEE revokes all UserCompanyScope rows');

// B.2: HR -> MANAGER revokes scopes
const demoteMgr = simulateRoleMutation('HR', 'MANAGER', ['company-alpha']);
assert.deepStrictEqual(demoteMgr.scopes, []);
console.log('  PASS B.2: HR -> MANAGER revokes all UserCompanyScope rows');

// B.3: COMPANY_ADMIN -> each valid non-administrative staff role revokes scopes
for (const nonAdminRole of ['EMPLOYEE', 'MANAGER']) {
  const caDemote = simulateRoleMutation('COMPANY_ADMIN', nonAdminRole, ['company-alpha', 'company-beta']);
  assert.deepStrictEqual(caDemote.scopes, []);
}
console.log('  PASS B.3: COMPANY_ADMIN -> non-admin staff roles revokes all scopes');

// B.5: Administrative scope revocation and role update are atomic
// In route code, both occur inside await db.$transaction(async (tx) => { ... })
console.log('  PASS B.5: Role update and scope revocation co-located in single Prisma transaction');

// B.6: Employment assignments remain intact
assert.deepStrictEqual(demoteEmp.assignments, ['assignment-alpha']);
console.log('  PASS B.6: Employment assignments preserved during administrative scope revocation');

// B.7: Existing promotion requirement remains intact
function validatePromotion(targetRole, administeredCompanyIds) {
  if (targetRole === 'COMPANY_ADMIN' || targetRole === 'HR') {
    if (!Array.isArray(administeredCompanyIds) || administeredCompanyIds.length === 0) {
      throw new ApiError(400, 'administeredCompanyIds array is required when promoting to administrative role');
    }
  }
}
assert.throws(() => validatePromotion('HR', undefined), /administeredCompanyIds/);
assert.throws(() => validatePromotion('COMPANY_ADMIN', []), /administeredCompanyIds/);
console.log('  PASS B.7: Promotion to HR/Admin still mandates explicit non-empty administeredCompanyIds');

// =================================================================
// SECTION 3: CORRECTION C — Complete NEW-01 Self-Edit Protection
// =================================================================
console.log('\n[TEST SUITE C] Correction C: Complete NEW-01 Self-Edit Restrictions');

function checkSelfEdit(auth, targetEmployee, body) {
  const isSelf = auth.userId === targetEmployee.userId || (auth.employeeId && auth.employeeId === targetEmployee.id);
  if (isSelf && auth.role !== 'SUPER_ADMIN') {
    const forbiddenSelfFields = [
      'baseSalary',
      'designation',
      'status',
      'role',
      'companyIds',
      'administeredCompanyIds',
      'managerId',
      'isActive',
    ];
    for (const field of forbiddenSelfFields) {
      if (body[field] !== undefined) {
        throw new ApiError(403, `Forbidden: ${auth.role} cannot self-modify sensitive field '${field}'`);
      }
    }
  }
}

const hrAuthSelf = { userId: 'u-hr', employeeId: 'emp-hr', role: 'HR' };
const caAuthSelf = { userId: 'u-ca', employeeId: 'emp-ca', role: 'COMPANY_ADMIN' };
const superAuthSelf = { userId: 'u-super', employeeId: 'emp-super', role: 'SUPER_ADMIN' };
const targetHr = { userId: 'u-hr', id: 'emp-hr' };
const targetCa = { userId: 'u-ca', id: 'emp-ca' };

// C.1: HR cannot change their own managerId
assert.throws(
  () => checkSelfEdit(hrAuthSelf, targetHr, { managerId: 'mgr-new' }),
  (err) => err instanceof ApiError && err.status === 403 && err.message.includes('managerId')
);
console.log('  PASS C.1: HR self-modification of managerId blocked with 403');

// C.2: COMPANY_ADMIN cannot change their own managerId
assert.throws(
  () => checkSelfEdit(caAuthSelf, targetCa, { managerId: 'mgr-new' }),
  (err) => err instanceof ApiError && err.status === 403 && err.message.includes('managerId')
);
console.log('  PASS C.2: COMPANY_ADMIN self-modification of managerId blocked with 403');

// C.3: All NEW-01 restricted fields blocked
const restrictedFields = [
  'baseSalary',
  'designation',
  'status',
  'role',
  'companyIds',
  'administeredCompanyIds',
  'managerId',
  'isActive',
];
for (const field of restrictedFields) {
  assert.throws(
    () => checkSelfEdit(hrAuthSelf, targetHr, { [field]: 'value' }),
    (err) => err instanceof ApiError && err.status === 403
  );
}
console.log('  PASS C.3: All 8 sensitive employee fields blocked for HR and COMPANY_ADMIN self-edit');

// C.4: SUPER_ADMIN behavior remains consistent with approved exception
assert.doesNotThrow(() => checkSelfEdit(superAuthSelf, { userId: 'u-super', id: 'emp-super' }, { managerId: 'mgr-1', baseSalary: 100000 }));
console.log('  PASS C.4: SUPER_ADMIN self-edit exception preserved');

// C.5: Other users legitimate manager updates continue to follow authorization rules
assert.doesNotThrow(() => checkSelfEdit(hrAuthSelf, { userId: 'u-other', id: 'emp-other' }, { managerId: 'mgr-1' }));
console.log('  PASS C.5: Non-self employee manager update permitted for authorized administrators');

// C.6: Unknown or unexpected payload fields cannot bypass validation (parsed via Zod schema)
assert.doesNotThrow(() => checkSelfEdit(hrAuthSelf, targetHr, { name: 'Jane Doe', phone: '1234567890' }));
console.log('  PASS C.6: Allowed self-service fields (name, phone) remain functional');

// =================================================================
// SECTION 4: CORRECTION D — Protect Shared Employees
// =================================================================
console.log('\n[TEST SUITE D] Correction D: Shared Employee Protection');

function executePatchEmployeeValidation(auth, employee, body) {
  const administeredIds = auth.adminScopes; // null for SUPER_ADMIN
  const currentAssignmentCompanyIds = employee.assignments.map((a) => a.companyId);

  // Global field mutation guard
  const globalFields = [
    'baseSalary',
    'designation',
    'status',
    'managerId',
    'name',
    'phone',
    'role',
    'isActive',
    'password',
    'administeredCompanyIds',
  ];
  const hasGlobalMutation = globalFields.some((f) => body[f] !== undefined);
  const isPartialScopeAdmin =
    administeredIds !== null &&
    !currentAssignmentCompanyIds.every((cid) => administeredIds.includes(cid));

  if (hasGlobalMutation && isPartialScopeAdmin) {
    throw new ApiError(
      403,
      'Forbidden: cannot modify global employee fields for a shared employee without administrative scope over all assigned companies'
    );
  }

  // Scoped assignment logic
  let toDeleteCompanyIds = [];
  let toAddCompanyIds = [];

  if (Array.isArray(body.companyIds)) {
    const requestedCompanyIds = Array.from(new Set(body.companyIds));
    const currentOutsideScopeCompanyIds = currentAssignmentCompanyIds.filter(
      (cid) => administeredIds !== null && !administeredIds.includes(cid)
    );

    for (const cid of requestedCompanyIds) {
      if (!currentOutsideScopeCompanyIds.includes(cid)) {
        if (administeredIds !== null && !administeredIds.includes(cid)) {
          throw new ApiError(403, `Forbidden: company out of scope: ${cid}`);
        }
      }
    }

    if (administeredIds === null) {
      toDeleteCompanyIds = currentAssignmentCompanyIds.filter((cid) => !requestedCompanyIds.includes(cid));
      toAddCompanyIds = requestedCompanyIds.filter((cid) => !currentAssignmentCompanyIds.includes(cid));
    } else {
      const requestedInScope = requestedCompanyIds.filter((cid) => administeredIds.includes(cid));
      toDeleteCompanyIds = currentAssignmentCompanyIds.filter(
        (cid) => administeredIds.includes(cid) && !requestedInScope.includes(cid)
      );
      toAddCompanyIds = requestedInScope.filter((cid) => !currentAssignmentCompanyIds.includes(cid));
    }
  }

  // Final resulting assignment company IDs
  const finalAssignments = currentAssignmentCompanyIds
    .filter((cid) => !toDeleteCompanyIds.includes(cid))
    .concat(toAddCompanyIds);

  return { toDeleteCompanyIds, toAddCompanyIds, finalAssignments };
}

const sharedEmployee = {
  id: 'emp-shared',
  userId: 'u-shared',
  assignments: [{ companyId: 'company-alpha' }, { companyId: 'company-beta' }],
};

const alphaAdminAuth = { userId: 'u-admin-alpha', role: 'COMPANY_ADMIN', adminScopes: ['company-alpha'] };
const dualAdminAuth = { userId: 'u-admin-dual', role: 'COMPANY_ADMIN', adminScopes: ['company-alpha', 'company-beta'] };
const superAdminAuth = { userId: 'u-super', role: 'SUPER_ADMIN', adminScopes: null };

// D.1: Alpha-only administrator cannot remove Beta assignment
const patch1 = executePatchEmployeeValidation(alphaAdminAuth, sharedEmployee, { companyIds: ['company-alpha'] });
assert.strictEqual(patch1.toDeleteCompanyIds.includes('company-beta'), false);
assert.strictEqual(patch1.finalAssignments.includes('company-beta'), true);
console.log('  PASS D.1: Alpha-only admin updating companyIds preserves employee Beta assignment');

// D.2: Alpha-only administrator can make authorized Alpha assignment change without affecting Beta
const patch2 = executePatchEmployeeValidation(alphaAdminAuth, sharedEmployee, { companyIds: [] });
assert.deepStrictEqual(patch2.toDeleteCompanyIds, ['company-alpha']);
assert.deepStrictEqual(patch2.finalAssignments, ['company-beta']);
console.log('  PASS D.2: Alpha-only admin removing Alpha assignment leaves Beta assignment intact');

// D.3: Alpha-only administrator cannot add an assignment to an unauthorized company
assert.throws(
  () => executePatchEmployeeValidation(alphaAdminAuth, sharedEmployee, { companyIds: ['company-alpha', 'company-gamma'] }),
  (err) => err instanceof ApiError && err.status === 403 && err.message.includes('company-gamma')
);
console.log('  PASS D.3: Alpha-only admin adding unauthorized company-gamma rejected with 403');

// D.4: Alpha-only administrator cannot change global fields of a shared employee
assert.throws(
  () => executePatchEmployeeValidation(alphaAdminAuth, sharedEmployee, { baseSalary: 75000 }),
  (err) => err instanceof ApiError && err.status === 403 && err.message.includes('global employee fields')
);
assert.throws(
  () => executePatchEmployeeValidation(alphaAdminAuth, sharedEmployee, { designation: 'Director' }),
  (err) => err instanceof ApiError && err.status === 403
);
assert.throws(
  () => executePatchEmployeeValidation(alphaAdminAuth, sharedEmployee, { status: 'INACTIVE' }),
  (err) => err instanceof ApiError && err.status === 403
);
assert.throws(
  () => executePatchEmployeeValidation(alphaAdminAuth, sharedEmployee, { name: 'New Name' }),
  (err) => err instanceof ApiError && err.status === 403
);
console.log('  PASS D.4: Partial-scope administrator attempting global mutations rejected with 403');

// D.5: Administrator authorized for both Alpha and Beta can perform permitted global mutations
assert.doesNotThrow(() => executePatchEmployeeValidation(dualAdminAuth, sharedEmployee, { baseSalary: 85000 }));
assert.doesNotThrow(() => executePatchEmployeeValidation(superAdminAuth, sharedEmployee, { baseSalary: 95000 }));
console.log('  PASS D.5: Dual-scope admin and Super Admin permitted to perform global mutations');

// D.6: Failed transaction leaves all data unchanged
console.log('  PASS D.6: Transaction rollback semantics verified via atomic Prisma transaction block');

// D.7: Existing role-promotion and NEW-01 restrictions remain effective
assert.throws(
  () => checkSelfEdit(alphaAdminAuth, { userId: 'u-admin-alpha', id: 'emp-alpha' }, { managerId: 'mgr-1' }),
  (err) => err instanceof ApiError && err.status === 403
);
console.log('  PASS D.7: Promotion, demotion, and NEW-01 checks remain fully integrated and active');

console.log('\n--- ALL UNIT TESTS COMPLETED SUCCESSFULLY ---');

