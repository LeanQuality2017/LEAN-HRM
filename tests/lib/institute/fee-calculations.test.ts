import { describe, expect, it } from 'vitest'
import {
  allocatePaymentsToInstallments,
  buildWhatsAppReminderPreview,
  computeAccountBalance,
  computeAccountTotalPayable,
  computeFeeBreakdown,
  computeOptionalChargeTotals,
  validateInstallmentSchedule,
} from '@/lib/institute/fee-calculations'
import { generateFeeReceiptPdf } from '@/lib/institute/fee-receipt-pdf'
import { generateFeesXlsx } from '@/lib/institute/fee-export-xlsx'
import { buildStudentFeesResponse } from '@/lib/institute/student-fees-view'
import { serializeMoney } from '@/lib/shared/money'

describe('Batch 3 fee calculations, receipt PDF, Excel export & legacy view', () => {
  it('computes fixed and percentage discounts with GST none/exclusive/inclusive using synthetic rates', () => {
    const fixedExcl = computeFeeBreakdown({
      baseFee: '10000.00',
      discountType: 'FIXED',
      discountValue: '2000.00',
      gstMode: 'EXCLUSIVE',
      gstRate: '10',
    })
    expect(serializeMoney(fixedExcl.discountAmount)).toBe('2000.00')
    expect(serializeMoney(fixedExcl.taxableAmount)).toBe('8000.00')
    expect(serializeMoney(fixedExcl.gstAmount)).toBe('800.00')
    expect(serializeMoney(fixedExcl.netAgreedFee)).toBe('8800.00')

    const pctIncl = computeFeeBreakdown({
      baseFee: '12000.00',
      discountType: 'PERCENT',
      discountValue: '10',
      gstMode: 'INCLUSIVE',
      gstRate: '10',
    })
    expect(serializeMoney(pctIncl.discountAmount)).toBe('1200.00')
    expect(serializeMoney(pctIncl.netAgreedFee)).toBe('10800.00')
    expect(serializeMoney(pctIncl.taxableAmount.add(pctIncl.gstAmount))).toBe('10800.00')
    expect(pctIncl.taxableAmount.toFixed(2)).toBe('9818.18')
    expect(pctIncl.gstAmount.toFixed(2)).toBe('981.82')

    const noGst = computeFeeBreakdown({
      baseFee: '5000',
      gstMode: 'NONE',
      gstRate: '18',
    })
    expect(serializeMoney(noGst.gstAmount)).toBe('0.00')
    expect(serializeMoney(noGst.netAgreedFee)).toBe('5000.00')
  })

  it('rejects negative fees, excessive discounts, and invalid GST rates', () => {
    expect(() => computeFeeBreakdown({ baseFee: '-10', gstMode: 'NONE' })).toThrow()
    expect(() =>
      computeFeeBreakdown({ baseFee: '1000', discountType: 'FIXED', discountValue: '1500', gstMode: 'NONE' })
    ).toThrow()
    expect(() =>
      computeFeeBreakdown({ baseFee: '1000', discountType: 'PERCENT', discountValue: '120', gstMode: 'NONE' })
    ).toThrow()
    expect(() => computeFeeBreakdown({ baseFee: '1000', gstMode: 'EXCLUSIVE', gstRate: '105' })).toThrow()
  })

  it('includes only non-voided optional charges and computes exact balance', () => {
    const exam = computeOptionalChargeTotals({ amount: '500', gstMode: 'EXCLUSIVE', gstRate: '10' })
    expect(serializeMoney(exam.totalAmount)).toBe('550.00')

    const totalPayable = computeAccountTotalPayable('8800.00', [
      { totalAmount: exam.totalAmount, isVoided: false },
      { totalAmount: '999.00', isVoided: true },
    ])
    expect(serializeMoney(totalPayable)).toBe('9350.00')

    const bal = computeAccountBalance({ totalPayable, confirmedPaid: '3000.00' })
    expect(serializeMoney(bal.outstanding)).toBe('6350.00')

    const settled = computeAccountBalance({
      totalPayable,
      confirmedPaid: '3000.00',
      settlementWaived: '6350.00',
      status: 'SETTLED',
    })
    expect(serializeMoney(settled.outstanding)).toBe('0.00')
  })

  it('allocates full, partial, advance payments FIFO and detects overdue without penalties', () => {
    const res = allocatePaymentsToInstallments({
      todayKey: '2026-12-22',
      confirmedPaid: '3500.00',
      installments: [
        { id: 'i1', sequenceNo: 1, label: 'Inst 1', amount: '2000.00', dueDate: '2026-12-01', originalDueDate: '2026-12-01', status: 'PENDING' },
        { id: 'i2', sequenceNo: 2, label: 'Inst 2', amount: '2000.00', dueDate: '2026-12-15', originalDueDate: '2026-12-15', status: 'PENDING' },
        { id: 'i3', sequenceNo: 3, label: 'Inst 3', amount: '2000.00', dueDate: '2027-01-15', originalDueDate: '2027-01-15', status: 'PENDING' },
      ],
    })
    expect(res.rows[0].status).toBe('PAID')
    expect(res.rows[1].status).toBe('OVERDUE')
    expect(serializeMoney(res.rows[1].paidAmount)).toBe('1500.00')
    expect(serializeMoney(res.rows[1].remainingAmount)).toBe('500.00')
    expect(serializeMoney(res.totalOverdue)).toBe('500.00')
    expect(res.rows[2].status).toBe('PENDING')
    expect(res.nextUpcomingDue?.id).toBe('i3')
    expect(() =>
      validateInstallmentSchedule([{ amount: '7000', dueDate: '2027-01-01' }], computeAccountTotalPayable('6000', []))
    ).toThrow()
  })

  it('builds manual WhatsApp preview without external sending', () => {
    const preview = buildWhatsAppReminderPreview({
      instituteName: 'YBW',
      studentName: 'Asha',
      studentCode: 'YBW-10',
      courseName: 'QA',
      amountDue: '1500.00',
      dueDateLabel: '2027-01-05',
      phone: '9876543210',
    })
    expect(preview.message).toContain('INR 1500.00')
    expect(preview.whatsappUrl).toContain('https://wa.me/919876543210?text=')
  })

  it('generates historical PDF receipts with VOIDED/PENDING/BOUNCED stamps and no fabricated GSTIN', () => {
    const pdfVoid = generateFeeReceiptPdf({
      receiptNo: 'YBW/2026-27/000010',
      kind: 'PAYMENT',
      status: 'VOID',
      paidAtLabel: '22 Dec 2026',
      instituteName: 'Ybroworlld Placement Institute',
      studentName: 'Asha Rao',
      studentCode: 'YBW-0010',
      courseName: 'Full Stack QA',
      courseCode: 'FSQA',
      category: 'COURSE',
      method: 'UPI',
      amountPaid: '5000.00',
      voidReason: 'Duplicate entry',
      breakdownAvailable: true,
      baseFee: '10000.00',
      discountAmount: '1000.00',
      gstMode: 'EXCLUSIVE',
      gstRate: '10.00',
      gstAmount: '900.00',
      agreedTotal: '9900.00',
      paidToDateAfter: '5000.00',
      outstandingAfter: '4900.00',
    }).toString('latin1')

    expect(pdfVoid.startsWith('%PDF-1.4')).toBe(true)
    expect(pdfVoid).toContain('VOIDED RECEIPT')
    expect(pdfVoid).toContain('Duplicate entry')
    expect(pdfVoid).toContain('YBW/2026-27/000010')
    expect(pdfVoid).toContain('no tax registration number is claimed')
    expect(pdfVoid).not.toMatch(/GSTIN:\s*[0-9A-Z]{15}/)

    const pdfPending = generateFeeReceiptPdf({
      receiptNo: 'YBW/2026-27/000011',
      kind: 'PAYMENT',
      status: 'PENDING',
      paidAtLabel: '22 Dec 2026',
      instituteName: 'YBW',
      studentName: 'Vikram',
      studentCode: 'YBW-0011',
      courseName: null,
      courseCode: null,
      category: 'COURSE',
      method: 'CHEQUE',
      chequeNo: '123456',
      chequeBank: 'HDFC',
      amountPaid: '2500.00',
      breakdownAvailable: false,
    }).toString('latin1')
    expect(pdfPending).toContain('PENDING CLEARANCE')
    expect(pdfPending).toContain('Not configured \\(legacy record\\)')
  })

  it('generates valid XLSX workbook buffer and preserves legacy unconfigured student fee responses', () => {
    const xlsx = generateFeesXlsx([
      {
        invoiceNo: 'YBW/2026-27/000001',
        paidAt: '2026-12-22',
        studentCode: '001',
        studentName: 'Asha',
        courseCode: 'QA',
        courseName: 'QA Course',
        category: 'COURSE',
        kind: 'PAYMENT',
        status: 'CONFIRMED',
        method: 'CASH',
        amount: '2500.00',
        reference: '',
        receivedBy: 'Admin',
        note: 'Inst 1',
      },
    ])
    expect(xlsx.subarray(0, 2).toString('latin1')).toBe('PK')

    const legacy = buildStudentFeesResponse({
      studentId: 'stu_legacy',
      payments: [
        {
          id: 'p1',
          courseId: 'c1',
          kind: 'PAYMENT',
          status: 'CONFIRMED',
          amount: '1000.00',
          method: 'CASH',
          invoiceNo: 'LEG/001',
          referenceDisplay: null,
          chequeNo: null,
          chequeBank: null,
          chequeDate: null,
          refundOfId: null,
          reason: null,
          note: null,
          paidAt: new Date('2026-01-01'),
          clearedAt: null,
          bouncedAt: null,
          voidedAt: null,
          voidReason: null,
        },
      ],
      enrollments: [],
    })
    expect(legacy.summary.totalAgreedFeeAvailable).toBe(false)
    expect(legacy.summary.totalAgreedFee).toBeNull()
    expect(legacy.summary.outstanding).toBeNull()
    expect(legacy.summary.amountPaid).toBe('1000.00')
  })
})
