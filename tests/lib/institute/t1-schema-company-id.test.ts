import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'

describe('T1: Institute models must carry non-null companyId FK to Company', () => {
  const models = [
    'Student',
    'StudentEducation',
    'StudentCareerPreference',
    'StudentSkill',
    'StudentCertification',
    'StudentDraft',
    'Course',
    'Batch',
    'StudentEnrollment',
    'FeePayment',
    'Assessment',
    'AssessmentResult',
    'Placement',
  ]

  for (const modelName of models) {
    it(`${modelName} has required companyId scalar field and company relation`, () => {
      const model = Prisma.dmmf.datamodel.models.find((m) => m.name === modelName)
      expect(model).toBeDefined()
      const companyIdField = model!.fields.find((f) => f.name === 'companyId')
      expect(companyIdField).toBeDefined()
      expect(companyIdField!.isRequired).toBe(true)
      expect(companyIdField!.type).toBe('String')

      const companyRel = model!.fields.find((f) => f.name === 'company')
      expect(companyRel).toBeDefined()
      expect(companyRel!.type).toBe('Company')
    })
  }
})
