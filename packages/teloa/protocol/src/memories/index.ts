import { z } from 'zod'
import { fixedMaterialRef } from '../materials/index.ts'

export const memoryId = z.uuid()
export const memoryWriteReceipt = z.strictObject({
  id: memoryId,
  version: z.int().positive(),
  withdrawn: z.boolean(),
})
export type MemoryWriteReceipt = z.infer<typeof memoryWriteReceipt>
export const memoryScope = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('private') }),
  z.strictObject({ kind: z.literal('employee'), id: z.uuid() }),
  z.strictObject({ kind: z.literal('project'), id: z.uuid() }),
])
export const memorySource = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('owner') }),
  fixedMaterialRef.extend({ kind: z.literal('material') }),
  z.strictObject({ kind: z.literal('message'), conversationId: z.uuid(), messageId: z.uuid() }),
  z.strictObject({ kind: z.literal('group'), groupId: z.uuid(), messageId: z.uuid() }),
  z.strictObject({ kind: z.literal('project-retrospective'), adoptionId: z.uuid() }),
  z.strictObject({
    kind: z.literal('report'),
    teamId: z.uuid(),
    taskId: z.uuid(),
    reportId: z.uuid(),
    version: z.int().positive(),
  }),
])
const line = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .refine((v) => !v.includes('\0'))
const content = {
  title: line,
  body: z
    .string()
    .trim()
    .min(1)
    .max(8192)
    .refine((v) => !v.includes('\0')),
}
// Each group independently supports the whole statement. All sources in a group must remain valid together.
const evidence = z.array(z.array(memorySource).min(1).max(6)).min(1).max(4)
export const createMemory = z.strictObject({
  requestId: z.uuid(),
  ...content,
  evidence,
  contributorId: z.uuid().optional(),
})
export const changeMemory = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('correct'),
    requestId: z.uuid(),
    expectedVersion: z.int().positive(),
    ...content,
    evidence: evidence.optional(),
  }),
  z.strictObject({
    action: z.literal('withdraw'),
    requestId: z.uuid(),
    expectedVersion: z.int().positive(),
  }),
])
export type MemoryScope = z.infer<typeof memoryScope>
export type MemoryExtractionDay = {
  day: string
  saved: number
  withoutMemory: number
  pending: number
  failed: number
  review: number
  reasons: string[]
}
export type MemoryExtractionHistory = {
  timezone: string
  rows: {
    scope: MemoryScope
    name: string | null
    team: { id: string; name: string } | null
    days: MemoryExtractionDay[]
  }[]
  next: string | null
}
export type MemorySource = z.infer<typeof memorySource>
export type CreateMemory = z.infer<typeof createMemory>
export type ChangeMemory = z.infer<typeof changeMemory>
export const memoryVersion = z.strictObject({
  id: memoryId,
  scope: memoryScope,
  version: z.int().positive(),
  ...content,
  evidence,
  origin: z.enum(['owner', 'extracted']),
  updatedAt: z.iso.datetime({ offset: true }),
})
export type MemoryVersion = z.infer<typeof memoryVersion>

export const shareProjectMemory = z.strictObject({
  requestId: z.uuid(),
  targetProjectId: z.uuid(),
  version: z.int().positive(),
})
export const changeProjectMemoryShare = z.discriminatedUnion('action', [
  z.strictObject({
    requestId: z.uuid(),
    action: z.literal('adopt'),
    expectedVersion: z.int().positive(),
    version: z.int().positive(),
  }),
  z.strictObject({
    requestId: z.uuid(),
    action: z.literal('withdraw'),
    expectedVersion: z.int().positive(),
  }),
])
export type ShareProjectMemory = z.infer<typeof shareProjectMemory>
export type ChangeProjectMemoryShare = z.infer<typeof changeProjectMemoryShare>
export type ProjectMemoryShare = {
  id: string
  direction: 'outgoing' | 'incoming'
  relatedProject: { id: string; title: string } | null
  status: 'active' | 'withdrawn' | 'unavailable'
  version: number
  latestVersion: number | null
  entry: MemoryVersion | null
}
