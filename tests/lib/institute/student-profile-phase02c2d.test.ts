import { describe, expect, it } from 'vitest'
import { Prisma } from '@prisma/client'
import { AUDIT_ACTIONS } from '@/lib/constants'
import {
  STUDENT_PROFILE_TABS,
  buildStudentProfileSearch,
  resolveStudentProfileTab,
} from '@/lib/institute/student-profile-view'
import { buildStudentFeesResponse } from '@/lib/institute/student-fees-view'
import { buildStudentAssessmentsResponse } from '@/lib/institute/student-assessments-view'
import { buildStudentHistoryResponse } from '@/lib/institute/student-history-view'

describe('Phase 02C.2D: Student Profile Tabs, Fees, Assessments & History pure builders', () => {
  it('defines all 8 tabs in canonical order and preserves URL persistence', () => {
    expect(STUDENT_PROFILE_TABS.map((t) => t.id)).toEqual([
      'overview',
      'education',
      'training',
      'career-skills',
      'documents',
      'fees',
      'assessments',
      'history',
    ])
    expect(resolveStudentProfileTab('fees')).toBe('fees')
    expect(resolveStudentProfileTab('assessments')).toBe('assessments')
    expect(resolveStudentProfileTab('history')).toBe('history')
    expect(resolveStudentProfileTab('invalid-tab')).toBe('overview')

    expect(buildStudentProfileSearch('?returnTo=%2Finstitute%2Fstudents', 'fees')).toBe(
      '?returnTo=%2Finstitute%2Fstudents&tab=fees'
    )
    expect(buildStudentProfileSearch('?returnTo=%2Finstitute%2Fstudents&tab=fees', 'overview')).toBe(
      '?returnTo=%2Finstitute%2Fstudents'
    )
  })

  it('computes student fee summary accurately across partial payments, refunds, voids, cheques, and multiple enrollments without double-counting', () => {
    const courseA = {
      id: 'crs_a',
      code: 'CHM101',
      name: 'Analytical Chemistry',
      fee: new Prisma.Decimal('36000.00'),
    }
    const courseB = {
      id: 'crs_b',
      code: 'CHM202',
      name: 'Spectroscopy Lab',
      fee: new Prisma.Decimal('24000.00'),
    }

    const res = buildStudentFeesResponse({
      studentId: 'stu_1',
      enrollments: [
        { id: 'en_1', status: 'ACTIVE', batch: { id: 'b1', name: 'Batch Alpha', course: courseA } },
        // Second batch of the same course must NOT double-count courseA
        { id: 'en_2', status: 'COMPLETED', batch: { id: 'b2', name: 'Batch Beta', course: courseA } },
        { id: 'en_3', status: 'ACTIVE', batch: { id: 'b3', name: 'Batch Gamma', course: courseB } },
        { id: 'en_4', status: 'DROPPED', batch: { id: 'b4', name: 'Dropped Batch', course: { id: 'crs_d', code: 'DRP', name: 'Dropped', fee: new Prisma.Decimal('10000.00') } } },
      ],
      payments: [
        {
          id: 'fp_1',
          courseId: 'crs_a',
          kind: 'PAYMENT',
          status: 'CONFIRMED',
          amount: new Prisma.Decimal('15000.55'),
          method: 'UPI',
          invoiceNo: 'YBW/2026-27/000001',
          referenceDisplay: 'UPI123456',
          chequeNo: null,
          chequeBank: null,
          chequeDate: null,
          refundOfId: null,
          reason: null,
          note: 'Installment 1',
          paidAt: new Date('2026-12-01T10:00:00Z'),
          clearedAt: null,
          bouncedAt: null,
          voidedAt: null,
          voidReason: null,
          course: courseA,
          receivedBy: { name: 'Neon HR' },
        },
        {
          id: 'fp_2',
          courseId: 'crs_a',
          kind: 'PAYMENT',
          status: 'CONFIRMED',
          amount: new Prisma.Decimal('5000.45'),
          method: 'CASH',
          invoiceNo: 'YBW/2026-27/000002',
          referenceDisplay: null,
          chequeNo: null,
          chequeBank: null,
          chequeDate: null,
          refundOfId: null,
          reason: null,
          note: 'Installment 2',
          paidAt: new Date('2026-12-05T10:00:00Z'),
          clearedAt: null,
          bouncedAt: null,
          voidedAt: null,
          voidReason: null,
          course: courseA,
          receivedBy: { name: 'Neon HR' },
        },
        {
          id: 'fp_3',
          courseId: 'crs_a',
          kind: 'REFUND',
          status: 'CONFIRMED',
          amount: new Prisma.Decimal('2500.00'),
          method: 'BANK_TRANSFER',
          invoiceNo: 'YBW/R/2026-27/000001',
          referenceDisplay: 'NEFT998877',
          chequeNo: null,
          chequeBank: null,
          chequeDate: null,
          refundOfId: 'fp_1',
          reason: 'Scholarship adjustment',
          note: null,
          paidAt: new Date('2026-12-06T10:00:00Z'),
          clearedAt: null,
          bouncedAt: null,
          voidedAt: null,
          voidReason: null,
          course: courseA,
          receivedBy: { name: 'Neon HR' },
        },
        {
          id: 'fp_4',
          courseId: 'crs_a',
          kind: 'REFUND',
          status: 'VOID',
          amount: new Prisma.Decimal('1000.00'),
          method: 'CASH',
          invoiceNo: 'YBW/R/2026-27/000002',
          referenceDisplay: null,
          chequeNo: null,
          chequeBank: null,
          chequeDate: null,
          refundOfId: 'fp_1',
          reason: 'Duplicate entry',
          note: null,
          paidAt: new Date('2026-12-07T10:00:00Z'),
          clearedAt: null,
          bouncedAt: null,
          voidedAt: new Date('2026-12-07T11:00:00Z'),
          voidReason: 'Entered in error',
          course: courseA,
          receivedBy: { name: 'Neon HR' },
        },
        {
          id: 'fp_5',
          courseId: 'crs_b',
          kind: 'PAYMENT',
          status: 'PENDING',
          amount: new Prisma.Decimal('8000.00'),
          method: 'CHEQUE',
          invoiceNo: 'YBW/2026-27/000003',
          referenceDisplay: null,
          chequeNo: '445566',
          chequeBank: 'SBI',
          chequeDate: new Date('2026-12-15T00:00:00Z'),
          refundOfId: null,
          reason: null,
          note: 'Pending cheque',
          paidAt: new Date('2026-12-10T10:00:00Z'),
          clearedAt: null,
          bouncedAt: null,
          voidedAt: null,
          voidReason: null,
          course: courseB,
          receivedBy: { name: 'Neon HR' },
        },
        {
          id: 'fp_6',
          courseId: 'crs_b',
          kind: 'PAYMENT',
          status: 'BOUNCED',
          amount: new Prisma.Decimal('4000.00'),
          method: 'CHEQUE',
          invoiceNo: 'YBW/2026-27/000004',
          referenceDisplay: null,
          chequeNo: '112233',
          chequeBank: 'HDFC',
          chequeDate: new Date('2026-12-02T00:00:00Z'),
          refundOfId: null,
          reason: 'Insufficient funds',
          note: null,
          paidAt: new Date('2026-12-02T10:00:00Z'),
          clearedAt: null,
          bouncedAt: new Date('2026-12-04T10:00:00Z'),
          voidedAt: null,
          voidReason: null,
          course: courseB,
          receivedBy: { name: 'Neon HR' },
        },
      ],
    })

    // 15000.55 + 5000.45 - 2500.00 = 17501.00 (excludes VOID refund, PENDING cheque, BOUNCED cheque)
    expect(res.summary.amountPaid).toBe('17501.00')
    expect(res.summary.pendingChequeAmount).toBe('8000.00')
    expect(res.summary.confirmedPaymentCount).toBe(2)
    expect(res.summary.confirmedRefundCount).toBe(1)
    expect(res.summary.pendingChequeCount).toBe(1)
    expect(res.summary.bouncedCount).toBe(1)
    expect(res.summary.voidCount).toBe(1)
    // Authoritative agreed fee & outstanding are unavailable (never fabricated from list price)
    expect(res.summary.totalAgreedFee).toBeNull()
    expect(res.summary.totalAgreedFeeAvailable).toBe(false)
    expect(res.summary.outstanding).toBeNull()
    expect(res.summary.outstandingAvailable).toBe(false)
    // Deduplicated courses (courseA appears once even with 2 batch enrollments)
    expect(res.summary.enrolledCourses.map((c) => c.courseId)).toEqual(['crs_a', 'crs_b'])
    expect(res.summary.enrolledCourses[0]?.batchNames).toEqual(['Batch Alpha', 'Batch Beta'])
  })

  it('handles students without enrollment or payment records without fabricating zero balances', () => {
    const res = buildStudentFeesResponse({
      studentId: 'stu_empty',
      enrollments: [],
      payments: [],
    })

    expect(res.summary.totalAgreedFee).toBeNull()
    expect(res.summary.outstanding).toBeNull()
    expect(res.summary.amountPaid).toBe('0.00')
    expect(res.summary.enrolledCourses).toEqual([])
    expect(res.payments).toEqual([])
  })

  it('builds assessments with weighted overall score, pending results, absent zero score, and historical/retake preservation', () => {
    const course = { id: 'crs_1', code: 'CHM1', name: 'Organic Chemistry' }
    const batch1 = { id: 'bat_1', name: 'Sodium Batch', status: 'ONGOING', course }
    const batchDropped = { id: 'bat_2', name: 'Old Batch', status: 'COMPLETED', course }

    const res = buildStudentAssessmentsResponse({
      studentId: 'stu_1',
      enrollments: [
        {
          id: 'en_1',
          status: 'ACTIVE',
          batch: {
            ...batch1,
            assessments: [
              { id: 'asm_1', title: 'Module 1 Exam', date: '2026-12-01T00:00:00Z', maxScore: 100 },
              { id: 'asm_2', title: 'Lab Practical', date: '2026-12-05T00:00:00Z', maxScore: 50 },
              { id: 'asm_3', title: 'Final Evaluation', date: '2026-12-15T00:00:00Z', maxScore: 100 },
            ],
          },
        },
        {
          id: 'en_2',
          status: 'DROPPED',
          batch: {
            ...batchDropped,
            assessments: [
              { id: 'asm_old_graded', title: 'Prior Diagnostic', date: '2026-11-01T00:00:00Z', maxScore: 50 },
              { id: 'asm_old_ungraded', title: 'Dropped Batch Post Test', date: '2026-11-20T00:00:00Z', maxScore: 100 },
            ],
          },
        },
      ],
      results: [
        {
          id: 'r1',
          assessmentId: 'asm_1',
          score: 80,
          remarks: 'Strong theory',
          assessment: { id: 'asm_1', title: 'Module 1 Exam', date: '2026-12-01T00:00:00Z', maxScore: 100, batch: batch1 },
        },
        {
          id: 'r2',
          assessmentId: 'asm_2',
          score: 0,
          remarks: 'Absent',
          assessment: { id: 'asm_2', title: 'Lab Practical', date: '2026-12-05T00:00:00Z', maxScore: 50, batch: batch1 },
        },
        {
          id: 'r3',
          assessmentId: 'asm_old_graded',
          score: 40,
          remarks: 'Retake cleared',
          assessment: { id: 'asm_old_graded', title: 'Prior Diagnostic', date: '2026-11-01T00:00:00Z', maxScore: 50, batch: batchDropped },
        },
      ],
    })

    expect(res.summary.totalCount).toBe(4) // excludes ungraded assessment from DROPPED batch
    expect(res.summary.completedCount).toBe(3)
    expect(res.summary.pendingCount).toBe(1)
    expect(res.summary.passedCount).toBeNull()
    expect(res.summary.passingRuleAvailable).toBe(false)
    // Weighted overall: (80 + 0 + 40) / (100 + 50 + 50) = 120 / 200 = 60%
    expect(res.summary.overallPercentage).toBe(60)
    expect(res.summary.totalObtainedScore).toBe(120)
    expect(res.summary.totalMaxScore).toBe(200)

    const pendingRow = res.assessments.find((a) => a.assessmentId === 'asm_3')
    expect(pendingRow?.obtainedScore).toBeNull()
    expect(pendingRow?.percentage).toBeNull()
    expect(pendingRow?.resultStatus).toBe('PENDING')

    const absentRow = res.assessments.find((a) => a.assessmentId === 'asm_2')
    expect(absentRow?.obtainedScore).toBe(0)
    expect(absentRow?.percentage).toBe(0)
    expect(absentRow?.remarks).toBe('Absent')
  })

  it('orders history newest-first, isolates other students/companies, deduplicates draft submit, and strips raw JSON/IDs', () => {
    const res = buildStudentHistoryResponse({
      studentId: 'stu_target',
      companyId: 'cmp_ybw',
      convertedDraftId: 'drf_1',
      ownedEducationIds: new Set(['edu_1']),
      ownedSkillIds: new Set(),
      ownedCertificationIds: new Set(),
      ownedDocumentIds: new Set(['doc_1']),
      ownedPaymentIds: new Set(['pay_1']),
      includeFees: true,
      page: 1,
      pageSize: 20,
      enrollments: [
        {
          id: 'en_1',
          status: 'ACTIVE',
          enrolledAt: new Date('2026-12-18T05:00:00Z'),
          batch: { name: 'Cohort A', course: { code: 'CHM1', name: 'Chemistry' } },
        },
      ],
      payments: [
        {
          id: 'pay_1',
          invoiceNo: 'YBW/2026-27/000001',
          kind: 'PAYMENT',
          status: 'CONFIRMED',
          amount: '10000.00',
          method: 'UPI',
          paidAt: new Date('2026-12-18T06:00:00Z'),
        },
      ],
      auditLogs: [
        {
          id: 'aud_1',
          action: AUDIT_ACTIONS.STUDENT_CREATE,
          entity: 'Student',
          entityId: 'stu_target',
          meta: JSON.stringify({ companyId: 'cmp_ybw', code: 'YBW-001', name: 'Sodium' }),
          createdAt: new Date('2026-12-18T04:00:00Z'),
          user: { name: 'Neon HR', role: 'HR' },
        },
        {
          id: 'aud_2',
          action: AUDIT_ACTIONS.STUDENT_DRAFT_SUBMIT,
          entity: 'StudentDraft',
          entityId: 'drf_1',
          meta: JSON.stringify({ companyId: 'cmp_ybw', studentId: 'stu_target', code: 'YBW-001' }),
          createdAt: new Date('2026-12-18T04:00:00Z'),
          user: { name: 'Neon HR', role: 'HR' },
        },
        {
          id: 'aud_other_student',
          action: AUDIT_ACTIONS.STUDENT_EDUCATION_CREATE,
          entity: 'StudentEducation',
          entityId: 'edu_other',
          meta: JSON.stringify({ companyId: 'cmp_ybw', studentId: 'stu_other', level: 'UG' }),
          createdAt: new Date('2026-12-18T07:00:00Z'),
          user: { name: 'Neon HR', role: 'HR' },
        },
        {
          id: 'aud_other_company',
          action: AUDIT_ACTIONS.FEE_CREATE,
          entity: 'FeePayment',
          entityId: 'pay_other',
          meta: JSON.stringify({ companyId: 'cmp_other', studentId: 'stu_target', invoiceNo: 'BAD' }),
          createdAt: new Date('2026-12-18T08:00:00Z'),
          user: { name: 'Other HR', role: 'HR' },
        },
        {
          id: 'aud_doc_upload',
          action: AUDIT_ACTIONS.DOCUMENT_UPLOAD,
          entity: 'Document',
          entityId: 'doc_1',
          meta: JSON.stringify({
            ownerType: 'STUDENT',
            ownerId: 'stu_target',
            type: 'RESUME',
            fileName: 'sodium-resume.pdf',
            fileKey: 'private/secret/key.pdf',
          }),
          createdAt: new Date('2026-12-18T09:00:00Z'),
          user: { name: 'Neon HR', role: 'HR' },
        },
        {
          id: 'aud_fee_create',
          action: AUDIT_ACTIONS.FEE_CREATE,
          entity: 'FeePayment',
          entityId: 'pay_1',
          meta: JSON.stringify({
            companyId: 'cmp_ybw',
            studentId: 'stu_target',
            amount: '10000.00',
            method: 'UPI',
            invoiceNo: 'YBW/2026-27/000001',
          }),
          createdAt: new Date('2026-12-18T06:00:00Z'),
          user: { name: 'Neon HR', role: 'HR' },
        },
      ],
    })

    // Expect: doc_upload (09:00), fee_create (06:00, deduplicated against pay_1), enrollment (05:00), student_create (04:00, deduplicated against draft_submit)
    expect(res.items.map((i) => i.title)).toEqual([
      'Resume uploaded',
      'Fee payment recorded',
      'Training batch enrollment',
      'Student registered',
    ])
    expect(JSON.stringify(res)).not.toContain('private/secret/key.pdf')
    expect(JSON.stringify(res)).not.toContain('stu_other')
    expect(JSON.stringify(res)).not.toContain('cmp_other')
  })
})
