import type {
  MissingInfoFilterKey,
  StudentProfileCompletionResult,
} from '@/lib/institute/student-completion'

export const DIRECTORY_TABS = ['active', 'drafts', 'archived'] as const
export type StudentDirectoryTab = (typeof DIRECTORY_TABS)[number]

export const DIRECTORY_PAGE_SIZES = [10, 20, 25, 50, 100] as const
export type StudentDirectoryPageSize = (typeof DIRECTORY_PAGE_SIZES)[number]

export const DIRECTORY_SORT_FIELDS = [
  'registrationDate',
  'name',
  'code',
  'status',
  'completion',
  'updatedAt',
] as const
export type StudentDirectorySortField = (typeof DIRECTORY_SORT_FIELDS)[number]

export const DIRECTORY_COLUMN_KEYS = [
  'phone',
  'course',
  'batch',
  'status',
  'completion',
  'email',
  'registrationDate',
  'registrationSource',
  'education',
  'qualification',
  'resumeStatus',
  'trainingStatus',
  'placementStatus',
  'preferredLocation',
  'experienceType',
  'lastUpdated',
] as const
export type DirectoryOptionalColumnKey = (typeof DIRECTORY_COLUMN_KEYS)[number]

export const DEFAULT_VISIBLE_DIRECTORY_COLUMNS: ReadonlyArray<DirectoryOptionalColumnKey> = [
  'phone',
  'course',
  'batch',
  'status',
  'completion',
]

export interface DirectoryColumnMeta {
  key: DirectoryOptionalColumnKey
  label: string
  defaultVisible: boolean
  sortField?: StudentDirectorySortField
}

export const DIRECTORY_COLUMN_CATALOG: ReadonlyArray<DirectoryColumnMeta> = [
  { key: 'phone', label: 'Mobile Number', defaultVisible: true },
  { key: 'course', label: 'Course', defaultVisible: true },
  { key: 'batch', label: 'Batch', defaultVisible: true },
  { key: 'status', label: 'Status', defaultVisible: true, sortField: 'status' },
  { key: 'completion', label: 'Profile Completion', defaultVisible: true, sortField: 'completion' },
  { key: 'email', label: 'Email', defaultVisible: false },
  { key: 'registrationDate', label: 'Registration Date', defaultVisible: false, sortField: 'registrationDate' },
  { key: 'registrationSource', label: 'Registration Source', defaultVisible: false },
  { key: 'education', label: 'Education', defaultVisible: false },
  { key: 'qualification', label: 'Qualification', defaultVisible: false },
  { key: 'resumeStatus', label: 'Resume Status', defaultVisible: false },
  { key: 'trainingStatus', label: 'Training Status', defaultVisible: false },
  { key: 'placementStatus', label: 'Placement Status', defaultVisible: false },
  { key: 'preferredLocation', label: 'Preferred Location', defaultVisible: false },
  { key: 'experienceType', label: 'Experience Type', defaultVisible: false },
  { key: 'lastUpdated', label: 'Last Updated', defaultVisible: false, sortField: 'updatedAt' },
]

export const DIRECTORY_COLUMN_STORAGE_KEY = 'unihr.studentDirectory.visibleColumns.v1'

export interface StudentDirectoryFilters {
  courseId?: string
  batchId?: string
  trainingStatus?: 'ACTIVE' | 'COMPLETED' | 'DROPPED' | 'UNASSIGNED' | 'IN_TRAINING'
  registrationSource?: string
  regDateFrom?: string
  regDateTo?: string
  qualification?: string
  experienceType?: 'FRESHER' | 'EXPERIENCED'
  preferredLocation?: string
  skill?: string
  hasResume?: 'yes' | 'no'
  completionMin?: number
  completionMax?: number
  missing?: MissingInfoFilterKey[]
  placedJoinedOnly?: boolean
}

export interface StudentDirectoryQueryInput extends StudentDirectoryFilters {
  tab: StudentDirectoryTab
  page: number
  pageSize: StudentDirectoryPageSize
  sortBy: StudentDirectorySortField
  sortDir: 'asc' | 'desc'
  search?: string
}

export interface StudentDirectoryStats {
  totalStudents: number
  inTraining: number
  placedJoined: number
  resumePending: number
}

export interface StudentDirectoryTabCounts {
  active: number
  drafts: number
  archived: number
}

export interface StudentDirectoryRow {
  id: string
  companyId: string
  code: string
  name: string
  gender: string | null
  phone: string | null
  email: string | null
  status: string
  archivedAt: string | null
  registrationDate: string
  registrationSource: string | null
  courseName: string | null
  courseCount: number
  batchName: string | null
  batchCount: number
  trainingStatus: string | null
  placementStatus: string | null
  placementCompanyName: string | null
  educationSummary: string | null
  qualification: string | null
  hasResume: boolean
  preferredLocations: string[]
  experienceType: string | null
  completionPercentage: number
  completedSections: StudentProfileCompletionResult['completedSections']
  incompleteSections: StudentProfileCompletionResult['incompleteSections']
  missingDescriptions: string[]
  updatedAt: string
}

export interface StudentDirectoryDraftRow {
  id: string
  reservedCode: string | null
  fullName: string | null
  primaryMobile: string | null
  email: string | null
  currentStep: string
  updatedAt: string
  updatedByName: string | null
}

export interface StudentDirectoryFilterOptions {
  courses: Array<{ id: string; name: string; code: string }>
  batches: Array<{ id: string; courseId: string; name: string; status: string }>
  qualifications: string[]
}

export interface StudentDirectoryResponse {
  tab: StudentDirectoryTab
  rows: StudentDirectoryRow[]
  drafts: StudentDirectoryDraftRow[]
  total: number
  page: number
  pageSize: StudentDirectoryPageSize
  totalPages: number
  stats: StudentDirectoryStats
  tabCounts: StudentDirectoryTabCounts
  filterOptions: StudentDirectoryFilterOptions
}

export interface StudentQuickPreviewData {
  id: string
  code: string
  name: string
  gender: string | null
  status: string
  archivedAt: string | null
  phone: string | null
  email: string | null
  registrationDate: string
  city: string | null
  state: string | null
  courseName: string | null
  batchSummary: string | null
  enrollments: Array<{
    id: string
    batchName: string
    courseName: string
    status: string
    enrolledAt: string
  }>
  latestEducation: string | null
  experienceType: string | null
  preferredRoles: string[]
  preferredLocations: string[]
  skills: string[]
  hasResume: boolean
  resumeCount: number
  totalDocuments: number
  placementOutcome: string | null
  completion: StudentProfileCompletionResult
}
