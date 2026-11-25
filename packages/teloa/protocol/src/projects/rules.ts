import { z } from 'zod'

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !s.includes('\0'))
const request = z.strictObject({ requestId: z.uuid() })
const existing = request.extend({ ruleId: z.uuid(), expectedVersion: z.int().positive() })
export const changeProjectRule = z.discriminatedUnion('action', [
  request.extend({ action: z.literal('create'), topic: text(120), body: text(16000) }),
  existing.extend({ action: z.literal('revise'), body: text(16000) }),
  existing.extend({ action: z.literal('withdraw') }),
])
export type ChangeProjectRule = z.infer<typeof changeProjectRule>
export type ProjectRule = {
  id: string
  version: number
  topic: string
  body: string | null
}
export type ProjectRuleDirectory = { items: ProjectRule[]; next: string | null; total: number }
export type ProjectRuleReceipt = {
  kind: 'project-rule'
  projectId: string
  ruleId: string
  version: number
  action: ChangeProjectRule['action']
}
