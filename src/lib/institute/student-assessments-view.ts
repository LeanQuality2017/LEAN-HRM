export interface StudentAssessmentRecordInput {
  id: string
  title: string
  date: Date | string
  maxScore: number
  batch: {
    id: string
    name: string
    status: string
    course: {
      id: string
      code: string
      name: string
    }
  }
}

export interface StudentAssessmentResultInput {
  id: string
  assessmentId: string
  score: number
  remarks: string | null
  assessment: StudentAssessmentRecordInput
}

export interface StudentAssessmentEnrollmentInput {
  id: string
  status: string
  batch: {
    id: string
    name: string
    status: string
    course: {
      id: string
      code: string
      name: string
    }
    assessments: ReadonlyArray<{
      id: string
      title: string
      date: Date | string
      maxScore: number
    }>
  }
}

export interface StudentAssessmentRow {
  assessmentId: string
  title: string
  date: string
  assessmentType: string | null
  course: {
    id: string
    code: string
    name: string
  }
  batch: {
    id: string
    name: string
    status: string
  }
  maxScore: number | null
  obtainedScore: number | null
  percentage: number | null
  resultStatus: 'RECORDED' | 'PENDING'
  remarks: string | null
}

export interface StudentAssessmentsSummary {
  totalCount: number
  completedCount: number
  pendingCount: number
  /** Passing threshold/rules are not stored in the schema; never fabricated. */
  passedCount: null
  passingRuleAvailable: false
  overallPercentage: number | null
  totalObtainedScore: number | null
  totalMaxScore: number | null
}

export interface StudentAssessmentsResponseData {
  studentId: string
  timeZone: string
  summary: StudentAssessmentsSummary
  assessments: StudentAssessmentRow[]
}

function toIsoString(val: Date | string): string {
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? new Date(0).toISOString() : val.toISOString()
  }
  const d = new Date(val)
  return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString()
}

function roundPercentage(score: number, maxScore: number): number | null {
  if (!Number.isFinite(score) || !Number.isFinite(maxScore) || maxScore <= 0) {
    return null
  }
  return Math.round((score / maxScore) * 10000) / 100
}

/**
 * Pure builder for the read-only Student Assessments view.
 * - Preserves historical results across all enrollments and retakes.
 * - Never turns missing/pending results into zero.
 * - Computes weighted aggregate percentage (sum(score) / sum(maxScore)) across valid recorded results.
 * - Never invents passing thresholds or grades when not present in the schema.
 */
export function buildStudentAssessmentsResponse(params: {
  studentId: string
  timeZone?: string
  enrollments: ReadonlyArray<StudentAssessmentEnrollmentInput>
  results: ReadonlyArray<StudentAssessmentResultInput>
}): StudentAssessmentsResponseData {
  const { studentId, timeZone = 'Asia/Kolkata', enrollments, results } = params

  const resultByAssessmentId = new Map<string, StudentAssessmentResultInput>()
  for (const res of results) {
    resultByAssessmentId.set(res.assessmentId, res)
  }

  const assessmentById = new Map<string, StudentAssessmentRecordInput>()

  // Include all assessments from active or completed enrollments (pending if ungraded)
  for (const en of enrollments) {
    if (en.status === 'DROPPED') continue
    for (const a of en.batch.assessments) {
      if (!assessmentById.has(a.id)) {
        assessmentById.set(a.id, {
          id: a.id,
          title: a.title,
          date: a.date,
          maxScore: a.maxScore,
          batch: {
            id: en.batch.id,
            name: en.batch.name,
            status: en.batch.status,
            course: en.batch.course,
          },
        })
      }
    }
  }

  // Always preserve historical AssessmentResults (including dropped/prior batches or retakes)
  for (const res of results) {
    if (!assessmentById.has(res.assessmentId)) {
      assessmentById.set(res.assessmentId, res.assessment)
    }
  }

  const rows: StudentAssessmentRow[] = Array.from(assessmentById.values())
    .map((a) => {
      const res = resultByAssessmentId.get(a.id) ?? null
      const validMax = Number.isFinite(a.maxScore) && a.maxScore > 0 ? a.maxScore : null
      const validObtained =
        res !== null && Number.isFinite(res.score) ? res.score : null

      return {
        assessmentId: a.id,
        title: a.title,
        date: toIsoString(a.date),
        assessmentType: null,
        course: a.batch.course,
        batch: {
          id: a.batch.id,
          name: a.batch.name,
          status: a.batch.status,
        },
        maxScore: validMax,
        obtainedScore: validObtained,
        percentage:
          validObtained !== null && validMax !== null
            ? roundPercentage(validObtained, validMax)
            : null,
        resultStatus: (validObtained !== null ? 'RECORDED' : 'PENDING') as 'RECORDED' | 'PENDING',
        remarks: res?.remarks ?? null,
      }
    })
    .sort((a, b) => {
      const timeDiff = new Date(b.date).getTime() - new Date(a.date).getTime()
      if (timeDiff !== 0) return timeDiff
      return a.title.localeCompare(b.title)
    })

  let completedCount = 0
  let pendingCount = 0
  let totalObtained = 0
  let totalMax = 0
  let hasValidScorePair = false

  for (const row of rows) {
    if (row.resultStatus === 'RECORDED') {
      completedCount++
      if (row.obtainedScore !== null && row.maxScore !== null && row.maxScore > 0) {
        totalObtained += row.obtainedScore
        totalMax += row.maxScore
        hasValidScorePair = true
      }
    } else {
      pendingCount++
    }
  }

  const overallPercentage =
    hasValidScorePair && totalMax > 0 ? roundPercentage(totalObtained, totalMax) : null

  return {
    studentId,
    timeZone,
    summary: {
      totalCount: rows.length,
      completedCount,
      pendingCount,
      passedCount: null,
      passingRuleAvailable: false,
      overallPercentage,
      totalObtainedScore: hasValidScorePair ? Math.round(totalObtained * 100) / 100 : null,
      totalMaxScore: hasValidScorePair ? Math.round(totalMax * 100) / 100 : null,
    },
    assessments: rows,
  }
}
