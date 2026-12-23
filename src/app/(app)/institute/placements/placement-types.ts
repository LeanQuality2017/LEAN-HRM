export type PlacementStudentOption = {
  id: string
  name: string
  code: string
  status?: string
  hasResume?: boolean
}

export type PaginatedResponse<T> = {
  ok: true
  data: T[]
  page: number
  pageSize: number
  total: number
}

export type Recruiter = {
  id: string
  companyId: string
  hiringCompanyId: string
  name: string
  email: string | null
  phone: string | null
  archivedAt: string | null
  hiringCompany?: { id: string; name: string; archivedAt: string | null } | null
}

export type HiringCompany = {
  id: string
  companyId: string
  name: string
  website: string | null
  location: string | null
  archivedAt: string | null
  recruiters?: Recruiter[]
  _count?: { recruiters: number; referrals: number }
}

export type ExternalCandidate = {
  id: string
  companyId: string
  code: string
  name: string
  email: string | null
  phone: string | null
  qualification: string | null
  experienceType: string
  totalExperienceYears: string | null
  skillsSummary: string | null
  source: string | null
  resumeDocumentId: string | null
  resumeReady?: boolean
  status: string
  archivedAt: string | null
  possibleMatches?: string[]
  matchNote?: string | null
  _count?: { referrals: number; offers: number }
}

export type PlacementInterview = {
  id: string
  companyId: string
  referralId: string
  roundNumber: number
  roundName: string
  scheduledAt: string | null
  mode: string | null
  interviewerName: string | null
  status: string
  result: string
  outcome: string
  feedback: string | null
  createdAt: string
}

export type PlacementOffer = {
  id: string
  companyId: string
  referralId: string
  annualCtcInr: string | null
  salaryVisible: boolean
  offerLetterRef: string | null
  offerDate: string | null
  joiningDate: string | null
  status: string
  acceptedAt: string | null
  declinedAt: string | null
  declineReason: string | null
  actualJoiningDate: string | null
  confirmedBy: string | null
  remarks: string | null
  createdAt: string
}

export type PlacementFollowUp = {
  id: string
  companyId: string
  referralId: string
  dueAt: string
  note: string | null
  completedAt: string | null
  remindedAt: string | null
  createdAt: string
  referral?: {
    id: string
    role: string
    companyName: string
    status: string
    student: { id: string; code: string; name: string } | null
    externalCandidate: { id: string; code: string; name: string } | null
    hiringCompany: { id: string; name: string } | null
  }
}

export type PlacementReferral = {
  id: string
  companyId: string
  studentId: string | null
  externalCandidateId: string | null
  hiringCompanyId: string | null
  recruiterId: string | null
  companyName: string
  role: string
  jobLocation: string | null
  status: string
  referredAt: string
  rejectionReason: string | null
  withdrawnReason: string | null
  earlyInterviewApproved: boolean
  earlyInterviewReason: string | null
  nextFollowUpAt: string | null
  actualJoiningDate: string | null
  confirmedBy: string | null
  remarks: string | null
  student: {
    id: string
    code: string
    name: string
    qualification: string | null
    status: string
    trainingCompletedAt: string | null
    earlyInterviewApproved: boolean
  } | null
  externalCandidate: {
    id: string
    code: string
    name: string
    email: string | null
    phone: string | null
    resumeDocumentId: string | null
    status: string
  } | null
  hiringCompany: { id: string; name: string; website: string | null; location: string | null } | null
  recruiter: { id: string; name: string; email: string | null; phone: string | null } | null
  referredBy: { id: string; name: string } | null
  earlyInterviewApprovedBy: { id: string; name: string } | null
  interviews: PlacementInterview[]
  offers: PlacementOffer[]
  followUps: PlacementFollowUp[]
  annualCtcInr: string | null
  salaryVisible: boolean
  offerStatus: string | null
  latestInterviewResult: string | null
  latestInterviewStatus: string | null
  interviewCount: number
  followUpStatus: string
}

export type PlacementDashboard = {
  stats: {
    totalReferrals: number
    confirmedJoined: number
    activeReferrals: number
    withdrawn: number
    rejected: number
    averageAnnualCtcInr: string | null
    placementRatePercent: number | null
  }
  counts: {
    totalReferrals: number
    hiringCompanies: number
    recruiters: number
    externalCandidates: number
  }
  statusCounts: Record<string, number>
  dueReminders: Array<{
    referralId: string
    dueAt: string
    status: string
    role: string | null
    companyName: string | null
    candidateName: string | null
    referralStatus: string | null
  }>
}

export type PlacementApiError = {
  error?: string
  code?: string
  field?: string
}

export async function placementRequestJson<T>(
  url: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(url, {
    cache: 'no-store',
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  })
  const json = (await res.json().catch(() => ({}))) as T & PlacementApiError
  if (!res.ok) {
    throw new Error(json.error || 'Request failed')
  }
  return json
}

export function formatPlacementDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '—'
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

export function formatPlacementDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '—'
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatInr(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—'
  const amount = Number(value)
  if (!Number.isFinite(amount)) return '—'
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)
}

export function toDateInputValue(date: Date = new Date()): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}
