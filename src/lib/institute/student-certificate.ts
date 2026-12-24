import { PdfDocument } from '@/lib/payroll/pdf-builder'

export interface CourseCompletionCertificateInput {
  instituteName: string
  studentName: string
  studentCode: string
  courseName: string
  courseCode: string
  batchName: string
  completionDateLabel: string
  certificateRef: string
}

/**
 * Generates an optional, zero-dependency Adobe PDF 1.4 Course Completion Certificate
 * for a manually completed StudentEnrollment. Does not require fee clearance.
 */
export function generateCourseCompletionCertificatePdf(
  input: CourseCompletionCertificateInput
): Buffer {
  // Landscape A4: 841.89 x 595.28
  const width = 841.89
  const height = 595.28
  const doc = new PdfDocument(width, height)

  // Warm paper background & outer brand border
  doc.setFillColor(0.99, 0.99, 0.98).drawRect(0, 0, width, height, true, false)
  doc.setStrokeColor(0.75, 0.56, 0.16).setLineWidth(3).drawRect(28, 28, width - 56, height - 56, false, true)
  doc.setStrokeColor(0.15, 0.15, 0.18).setLineWidth(0.75).drawRect(38, 38, width - 76, height - 76, false, true)

  // Header branding
  doc.drawText(input.instituteName.toUpperCase(), 72, 495, {
    size: 16,
    font: 'Helvetica-Bold',
    color: [0.1, 0.1, 0.12],
  })
  doc.drawText('LEAN CUBE TRAINING & PLACEMENT INSTITUTE', 72, 474, {
    size: 10,
    color: [0.42, 0.4, 0.38],
  })

  // Title
  doc.drawText('CERTIFICATE OF COMPLETION', 72, 420, {
    size: 28,
    font: 'Helvetica-Bold',
    color: [0.72, 0.5, 0.1],
  })

  doc.setStrokeColor(0.82, 0.82, 0.84).setLineWidth(1).drawLine(72, 400, 769.89, 400)

  // Body
  doc.drawText('This is to certify that', 72, 355, {
    size: 13,
    color: [0.35, 0.34, 0.32],
  })

  doc.drawText(input.studentName, 72, 315, {
    size: 24,
    font: 'Helvetica-Bold',
    color: [0.05, 0.05, 0.07],
  })

  doc.drawText(`Student ID: ${input.studentCode}`, 72, 288, {
    size: 12,
    font: 'Helvetica-Bold',
    color: [0.35, 0.34, 0.32],
  })

  doc.drawText('has successfully completed the training program', 72, 248, {
    size: 13,
    color: [0.35, 0.34, 0.32],
  })

  doc.drawText(`${input.courseName} (${input.courseCode})`, 72, 212, {
    size: 18,
    font: 'Helvetica-Bold',
    color: [0.08, 0.08, 0.1],
  })

  doc.drawText(`Batch: ${input.batchName}`, 72, 186, {
    size: 11,
    color: [0.42, 0.4, 0.38],
  })

  // Footer metadata
  doc.setStrokeColor(0.82, 0.82, 0.84).setLineWidth(0.75).drawLine(72, 120, 290, 120)
  doc.drawText(`Completed On: ${input.completionDateLabel}`, 72, 102, {
    size: 10,
    color: [0.3, 0.3, 0.32],
  })

  doc.setStrokeColor(0.82, 0.82, 0.84).setLineWidth(0.75).drawLine(550, 120, 769.89, 120)
  doc.drawText('Authorized Signatory', 550, 102, {
    size: 10,
    color: [0.3, 0.3, 0.32],
  })

  doc.drawText(`Ref: ${input.certificateRef}`, 72, 62, {
    size: 9,
    color: [0.5, 0.5, 0.52],
  })

  return doc.build()
}
