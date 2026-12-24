import { PdfDocument } from '@/lib/payroll/pdf-builder'

export interface FeeReceiptSnapshot {
  receiptNo: string
  kind: string
  status: string
  paidAtLabel: string
  instituteName: string
  instituteCode?: string | null
  studentName: string
  studentCode: string
  courseName: string | null
  courseCode: string | null
  category: string
  method: string
  referenceDisplay?: string | null
  chequeNo?: string | null
  chequeBank?: string | null
  chequeDateLabel?: string | null
  amountPaid: string
  receivedByName?: string | null
  note?: string | null
  voidReason?: string | null
  breakdownAvailable: boolean
  baseFee?: string | null
  discountAmount?: string | null
  gstMode?: string | null
  gstRate?: string | null
  gstAmount?: string | null
  agreedTotal?: string | null
  paidToDateAfter?: string | null
  outstandingAfter?: string | null
}

/**
 * Zero-dependency Adobe PDF 1.4 receipt generator reusing PdfDocument.
 * Does NOT invent tax registration numbers (GSTIN).
 * Clearly stamps VOIDED, PENDING CLEARANCE, and BOUNCED receipts.
 */
export function generateFeeReceiptPdf(snapshot: FeeReceiptSnapshot): Buffer {
  const width = 595.28
  const height = 841.89
  const doc = new PdfDocument(width, height)

  // Header band
  doc.setFillColor(0.08, 0.08, 0.1).drawRect(0, height - 105, width, 105, true, false)
  doc.drawText(snapshot.instituteName.toUpperCase(), 40, height - 48, {
    font: 'Helvetica-Bold',
    size: 16,
    color: [1, 1, 1],
  })
  doc.drawText('LEAN CUBE TRAINING & PLACEMENT INSTITUTE', 40, height - 68, {
    size: 9,
    color: [0.8, 0.78, 0.75],
  })
  doc.drawText(
    snapshot.kind === 'REFUND' ? 'REFUND VOUCHER' : 'FEE PAYMENT RECEIPT',
    355,
    height - 50,
    {
      font: 'Helvetica-Bold',
      size: 13,
      color: [0.95, 0.72, 0.25],
      align: 'right',
      width: 200,
    }
  )
  doc.drawText(`Receipt No: ${snapshot.receiptNo}`, 355, height - 70, {
    size: 9.5,
    color: [1, 1, 1],
    align: 'right',
    width: 200,
  })

  // Status banner for non-confirmed records
  let y = height - 135
  if (snapshot.status === 'VOID') {
    doc.setFillColor(0.99, 0.9, 0.9).drawRect(40, y - 24, width - 80, 28, true, false)
    doc.setStrokeColor(0.72, 0.12, 0.12).setLineWidth(1).drawRect(40, y - 24, width - 80, 28, false, true)
    doc.drawText(
      `VOIDED RECEIPT${snapshot.voidReason ? ` - ${snapshot.voidReason}` : ''}`,
      52,
      y - 14,
      { font: 'Helvetica-Bold', size: 10, color: [0.72, 0.12, 0.12] }
    )
    y -= 44
  } else if (snapshot.status === 'PENDING') {
    doc.setFillColor(1, 0.96, 0.85).drawRect(40, y - 24, width - 80, 28, true, false)
    doc.setStrokeColor(0.72, 0.45, 0.05).setLineWidth(1).drawRect(40, y - 24, width - 80, 28, false, true)
    doc.drawText('PENDING CLEARANCE (CHEQUE NOT YET CLEARED)', 52, y - 14, {
      font: 'Helvetica-Bold',
      size: 10,
      color: [0.6, 0.35, 0.02],
    })
    y -= 44
  } else if (snapshot.status === 'BOUNCED') {
    doc.setFillColor(0.99, 0.9, 0.9).drawRect(40, y - 24, width - 80, 28, true, false)
    doc.setStrokeColor(0.72, 0.12, 0.12).setLineWidth(1).drawRect(40, y - 24, width - 80, 28, false, true)
    doc.drawText('CHEQUE BOUNCED - AMOUNT NOT CREDITED', 52, y - 14, {
      font: 'Helvetica-Bold',
      size: 10,
      color: [0.72, 0.12, 0.12],
    })
    y -= 44
  }

  // Student & payment metadata block
  doc.setStrokeColor(0.86, 0.86, 0.88).setLineWidth(0.75).drawRect(40, y - 108, width - 80, 108, false, true)

  const leftX = 54
  const rightX = 310
  doc.drawText('STUDENT DETAILS', leftX, y - 20, { font: 'Helvetica-Bold', size: 8.5, color: [0.45, 0.45, 0.48] })
  doc.drawText(snapshot.studentName, leftX, y - 38, { font: 'Helvetica-Bold', size: 12, color: [0.06, 0.06, 0.08] })
  doc.drawText(`Student ID: ${snapshot.studentCode}`, leftX, y - 55, { size: 10, color: [0.25, 0.25, 0.28] })
  doc.drawText(
    `Course: ${snapshot.courseName ? `${snapshot.courseName}${snapshot.courseCode ? ` (${snapshot.courseCode})` : ''}` : 'Legacy / General'}`,
    leftX,
    y - 72,
    { size: 9.5, color: [0.25, 0.25, 0.28] }
  )
  doc.drawText(`Category: ${snapshot.category}`, leftX, y - 89, { size: 9.5, color: [0.25, 0.25, 0.28] })

  doc.drawText('PAYMENT DETAILS', rightX, y - 20, { font: 'Helvetica-Bold', size: 8.5, color: [0.45, 0.45, 0.48] })
  doc.drawText(`Date: ${snapshot.paidAtLabel}`, rightX, y - 38, { size: 10, color: [0.1, 0.1, 0.12] })
  doc.drawText(`Mode: ${snapshot.method.replaceAll('_', ' ')}`, rightX, y - 55, { size: 10, color: [0.1, 0.1, 0.12] })
  doc.drawText(`Status: ${snapshot.status}`, rightX, y - 72, {
    font: 'Helvetica-Bold',
    size: 9.5,
    color: snapshot.status === 'CONFIRMED' ? [0.05, 0.45, 0.28] : [0.65, 0.15, 0.15],
  })
  if (snapshot.method === 'CHEQUE' && snapshot.chequeNo) {
    doc.drawText(
      `Cheque: #${snapshot.chequeNo}${snapshot.chequeBank ? ` (${snapshot.chequeBank})` : ''}`,
      rightX,
      y - 89,
      { size: 9, color: [0.25, 0.25, 0.28] }
    )
  } else if (snapshot.referenceDisplay) {
    doc.drawText(`Ref: ${snapshot.referenceDisplay}`, rightX, y - 89, { size: 9, color: [0.25, 0.25, 0.28] })
  }

  y -= 136

  // Amount highlight box
  doc.setFillColor(0.96, 0.96, 0.97).drawRect(40, y - 48, width - 80, 48, true, false)
  doc.setStrokeColor(0.82, 0.82, 0.85).setLineWidth(0.75).drawRect(40, y - 48, width - 80, 48, false, true)
  doc.drawText(snapshot.kind === 'REFUND' ? 'Refund Amount' : 'Amount Received', 54, y - 28, {
    font: 'Helvetica-Bold',
    size: 11,
    color: [0.2, 0.2, 0.22],
  })
  doc.drawText(`INR ${snapshot.amountPaid}`, 350, y - 30, {
    font: 'Helvetica-Bold',
    size: 16,
    color: [0.05, 0.05, 0.08],
    align: 'right',
    width: 190,
  })

  y -= 76

  // Fee breakdown snapshot
  doc.drawText('FEE BREAKDOWN & BALANCE', 40, y, {
    font: 'Helvetica-Bold',
    size: 10,
    color: [0.2, 0.2, 0.22],
  })
  y -= 10
  doc.setStrokeColor(0.82, 0.82, 0.84).setLineWidth(0.75).drawLine(40, y, width - 40, y)
  y -= 20

  const drawRow = (label: string, value: string, bold = false) => {
    doc.drawText(label, 50, y, {
      font: bold ? 'Helvetica-Bold' : 'Helvetica',
      size: 10,
      color: [0.2, 0.2, 0.22],
    })
    doc.drawText(value, 360, y, {
      font: bold ? 'Helvetica-Bold' : 'Helvetica',
      size: 10,
      color: [0.05, 0.05, 0.08],
      align: 'right',
      width: 185,
    })
    y -= 20
  }

  if (snapshot.breakdownAvailable) {
    if (snapshot.baseFee) drawRow('Base Course Fee', `INR ${snapshot.baseFee}`)
    if (snapshot.discountAmount && snapshot.discountAmount !== '0.00') {
      drawRow('Discount Applied', `- INR ${snapshot.discountAmount}`)
    }
    if (snapshot.gstMode && snapshot.gstMode !== 'NONE' && snapshot.gstAmount) {
      drawRow(
        `GST (${snapshot.gstMode}, ${snapshot.gstRate ?? '0.00'}%)`,
        `INR ${snapshot.gstAmount}`
      )
    }
    if (snapshot.agreedTotal) drawRow('Agreed Total Payable', `INR ${snapshot.agreedTotal}`, true)
    if (snapshot.paidToDateAfter) drawRow('Net Cleared Paid (After This Receipt)', `INR ${snapshot.paidToDateAfter}`)
    if (snapshot.outstandingAfter) drawRow('Outstanding Balance', `INR ${snapshot.outstandingAfter}`, true)
  } else {
    drawRow('Agreed Fee Configuration', 'Not configured (legacy record)')
    drawRow('Outstanding Balance', 'Not available (legacy record)')
  }

  if (snapshot.note) {
    y -= 10
    doc.drawText(`Note: ${snapshot.note}`, 40, y, { size: 9, color: [0.35, 0.35, 0.38] })
    y -= 18
  }

  if (snapshot.receivedByName) {
    doc.drawText(`Received By: ${snapshot.receivedByName}`, 40, y - 6, {
      size: 9,
      color: [0.4, 0.4, 0.44],
    })
  }

  // Footer
  doc.setStrokeColor(0.86, 0.86, 0.88).setLineWidth(0.5).drawLine(40, 72, width - 40, 72)
  doc.drawText(
    'This is a computer-generated receipt. Historical figures reflect the state at issuance.',
    40,
    54,
    { size: 8.5, color: [0.5, 0.5, 0.52] }
  )
  doc.drawText(
    'GST rates and tax details are subject to CA confirmation; no tax registration number is claimed.',
    40,
    40,
    { size: 8, color: [0.55, 0.55, 0.58] }
  )

  return doc.build()
}
