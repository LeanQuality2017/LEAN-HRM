import { z } from 'zod'

const titleSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(120, 'Name cannot exceed 120 characters')

const shortCompanyIdSchema = z
  .string()
  .trim()
  .max(120, 'Maximum 120 characters allowed')

export const announcementCreateSchema = z.object({
  title: titleSchema,
  content: z
    .string()
    .trim()
    .min(1, 'Content is required')
    .max(2000, 'Content cannot exceed 2000 characters'),
  companyId: shortCompanyIdSchema.nullish(),
})

export const announcementUpdateSchema = announcementCreateSchema

export type AnnouncementCreateInput = z.infer<typeof announcementCreateSchema>
export type AnnouncementUpdateInput = z.infer<typeof announcementUpdateSchema>
