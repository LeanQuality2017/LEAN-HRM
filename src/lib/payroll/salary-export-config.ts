export const SALARY_EXPORT_FORMATS = ['xlsx', 'csv'] as const
export type SalaryExportFormat = (typeof SALARY_EXPORT_FORMATS)[number]

export const SALARY_EXPORT_VERSIONS = ['ACTIVE', 'SCHEDULED', 'HISTORICAL'] as const
export type SalaryExportVersion = (typeof SALARY_EXPORT_VERSIONS)[number]

export const SALARY_EXPORT_SCOPES = ['filtered', 'selected'] as const
export type SalaryExportScope = (typeof SALARY_EXPORT_SCOPES)[number]

export const SALARY_EXPORT_MODES = ['review', 'download'] as const
export type SalaryExportMode = (typeof SALARY_EXPORT_MODES)[number]

export const SALARY_EXPORT_COLUMN_GROUPS = [
  {
    id: 'employee',
    label: 'Employee Information',
    columns: [
      { key: 'employeeCode', label: 'Employee ID', defaultSelected: true, monetary: false },
      { key: 'employeeName', label: 'Employee Name', defaultSelected: true, monetary: false },
      { key: 'company', label: 'Company', defaultSelected: true, monetary: false },
      { key: 'designation', label: 'Designation', defaultSelected: true, monetary: false },
    ],
  },
  {
    id: 'salary',
    label: 'Salary Information',
    columns: [
      { key: 'monthlyBasic', label: 'Basic Salary', defaultSelected: true, monetary: true },
      { key: 'earningComponents', label: 'Earning Components', defaultSelected: true, monetary: true },
      { key: 'fixedDeductions', label: 'Fixed Deductions', defaultSelected: true, monetary: true },
      { key: 'monthlyGross', label: 'Monthly Gross', defaultSelected: true, monetary: true },
      { key: 'annualizedGross', label: 'Annualized Gross', defaultSelected: false, monetary: true },
      { key: 'preStatutoryBalance', label: 'Pre-Statutory Balance', defaultSelected: false, monetary: true },
    ],
  },
  {
    id: 'additional',
    label: 'Additional Information',
    columns: [
      { key: 'effectiveFrom', label: 'Effective Date', defaultSelected: true, monetary: false },
      { key: 'salaryVersion', label: 'Salary Version', defaultSelected: true, monetary: false },
      { key: 'status', label: 'Status', defaultSelected: true, monetary: false },
      { key: 'approvedDate', label: 'Approved Date', defaultSelected: false, monetary: false },
    ],
  },
] as const

export type SalaryExportColumnKey =
  (typeof SALARY_EXPORT_COLUMN_GROUPS)[number]['columns'][number]['key']

export const ALL_SALARY_EXPORT_COLUMNS: ReadonlyArray<SalaryExportColumnKey> =
  SALARY_EXPORT_COLUMN_GROUPS.flatMap((g) => g.columns.map((c) => c.key))

export const DEFAULT_SALARY_EXPORT_COLUMNS: ReadonlyArray<SalaryExportColumnKey> =
  SALARY_EXPORT_COLUMN_GROUPS.flatMap((g) =>
    g.columns.filter((c) => c.defaultSelected).map((c) => c.key)
  )

export const SALARY_EXPORT_COLUMN_LABELS: Record<SalaryExportColumnKey, string> =
  Object.fromEntries(
    SALARY_EXPORT_COLUMN_GROUPS.flatMap((g) => g.columns.map((c) => [c.key, c.label]))
  ) as Record<SalaryExportColumnKey, string>
