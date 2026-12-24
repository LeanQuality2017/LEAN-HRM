import {
  EMPLOYMENT_TYPE_LABELS,
  PROBATION_STATUS_LABELS,
  WORK_MODE_LABELS,
  type EmploymentType,
  type ProbationStatus,
  type WorkMode,
} from '@/lib/constants'
import { generateXlsxBuffer, type XlsxColumnDef } from '@/lib/shared/xlsx'

export interface EmployeeExportRow {
  employeeCode: string
  name: string
  email: string
  phone: string | null
  companyCodes: string[]
  departmentName: string | null
  designation: string
  managerName: string | null
  employmentType: string | null
  locationName: string | null
  workMode: string | null
  joinedAtIso: string
  probationStatus: string
  status: string
  loginLabel: string
  profileCompletionPct: number
}

const EMPLOYEE_EXPORT_COLUMNS: ReadonlyArray<XlsxColumnDef<EmployeeExportRow>> = [
  { key: 'employeeCode', header: 'Employee ID', type: 'text', getValue: (r) => r.employeeCode },
  { key: 'name', header: 'Employee Name', type: 'text', getValue: (r) => r.name },
  { key: 'email', header: 'Official Email', type: 'text', getValue: (r) => r.email },
  { key: 'phone', header: 'Mobile', type: 'text', getValue: (r) => r.phone ?? '' },
  {
    key: 'company',
    header: 'Company',
    type: 'text',
    getValue: (r) => r.companyCodes.join(', '),
  },
  {
    key: 'department',
    header: 'Department',
    type: 'text',
    getValue: (r) => r.departmentName ?? '',
  },
  { key: 'designation', header: 'Designation', type: 'text', getValue: (r) => r.designation },
  {
    key: 'manager',
    header: 'Reporting Manager',
    type: 'text',
    getValue: (r) => r.managerName ?? '',
  },
  {
    key: 'employmentType',
    header: 'Employment Type',
    type: 'text',
    getValue: (r) =>
      r.employmentType
        ? (EMPLOYMENT_TYPE_LABELS[r.employmentType as EmploymentType] ?? r.employmentType)
        : '',
  },
  {
    key: 'location',
    header: 'Work Location',
    type: 'text',
    getValue: (r) => r.locationName ?? '',
  },
  {
    key: 'workMode',
    header: 'Work Mode',
    type: 'text',
    getValue: (r) =>
      r.workMode ? (WORK_MODE_LABELS[r.workMode as WorkMode] ?? r.workMode) : '',
  },
  { key: 'joinedAt', header: 'Joining Date', type: 'text', getValue: (r) => r.joinedAtIso },
  {
    key: 'probationStatus',
    header: 'Probation Status',
    type: 'text',
    getValue: (r) =>
      PROBATION_STATUS_LABELS[r.probationStatus as ProbationStatus] ?? r.probationStatus,
  },
  { key: 'status', header: 'Employment Status', type: 'text', getValue: (r) => r.status },
  { key: 'loginStatus', header: 'Login Status', type: 'text', getValue: (r) => r.loginLabel },
  {
    key: 'profileCompletion',
    header: 'Profile Completion',
    type: 'text',
    getValue: (r) => `${r.profileCompletionPct}%`,
  },
]

export function generateEmployeesXlsx(rows: ReadonlyArray<EmployeeExportRow>): Buffer {
  return generateXlsxBuffer(rows, EMPLOYEE_EXPORT_COLUMNS, 'Employees')
}
