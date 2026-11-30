import { z } from 'zod'

const text = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .refine((value) => !value.includes('\0'))
export const projectRetrospectiveContent = z.strictObject({
  wentWell: text(8000),
  rework: text(8000),
  nextTime: text(8000),
})
export const submitProjectRetrospective = projectRetrospectiveContent.extend({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  baseVersion: z.int().min(0).max(2147483646),
})
export type SubmitProjectRetrospective = z.infer<typeof submitProjectRetrospective>
export type ProjectRetrospectiveContent = z.infer<typeof projectRetrospectiveContent>

export const projectRetrospectiveReceipt = z.strictObject({
  id: z.uuid(),
  retrospectiveId: z.uuid(),
  revision: z.int().nonnegative(),
  version: z.int().positive(),
})
export type ProjectRetrospectiveReceipt = z.infer<typeof projectRetrospectiveReceipt>
export interface ProjectRetrospective {
  id: string
  projectId: string
  projectRevision: number
  version: number
  author: { kind: 'owner' | 'employee'; id: string }
  content: ProjectRetrospectiveContent
  createdAt: string
}
