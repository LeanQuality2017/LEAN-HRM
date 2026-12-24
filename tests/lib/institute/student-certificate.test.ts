import { describe, expect, it } from 'vitest'
import { generateCourseCompletionCertificatePdf } from '@/lib/institute/student-certificate'

describe('student course completion certificate PDF', () => {
  it('generates a valid PDF buffer containing student, course, and institute details', () => {
    const buf = generateCourseCompletionCertificatePdf({
      instituteName: 'Ybroworlld Placement Institute',
      studentName: 'Asha Rao',
      studentCode: 'YBW-0042',
      courseName: 'Full Stack QA',
      courseCode: 'FSQA',
      batchName: 'FSQA-2026-Morning',
      completionDateLabel: '22 Dec 2026',
      certificateRef: 'CERT-YBW-0042-FSQA-123456',
    })

    const text = buf.toString('latin1')
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text).toContain('Asha Rao')
    expect(text).toContain('YBW-0042')
    expect(text).toContain('Full Stack QA')
    expect(text).toContain('22 Dec 2026')
    expect(text).toContain('YBROWORLLD PLACEMENT INSTITUTE')
  })
})
