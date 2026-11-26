import { z } from 'zod'
import { evidenceReference } from './delivery.ts'
import type { BusinessFields } from './facts.ts'
const id = z.uuid()
export const handoffFileReference = z.strictObject({
  id,
  editionId: id,
  kind: z.enum(['evidence', 'material']),
  title: z.string().max(512),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.int().nonnegative(),
})
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !s.includes('\0'))
export const handoffEdition = z
  .strictObject({
    factId: id.nullable().default(null),
    fields: z
      .array(z.string().regex(/^[a-z][a-z0-9._-]{0,95}$/))
      .max(64)
      .default([]),
    report: z
      .strictObject({ id, version: z.int().positive(), includeBody: z.boolean() })
      .nullable()
      .default(null),
    evidence: z.array(evidenceReference).max(32).default([]),
  })
  .refine(
    (s) =>
      (s.factId !== null || s.fields.length === 0) &&
      new Set(s.fields).size === s.fields.length &&
      new Set(s.evidence.map((e) => e.id)).size === s.evidence.length,
  )
export const createHandoff = z.strictObject({
  requestId: id,
  finalReview: z.literal(true).optional(),
  employeeId: id,
  projectId: id.nullable().default(null),
  title: text(160),
  goal: text(8000),
  criteria: text(4000),
  share: handoffEdition,
})
export const employeeHandoffRequest = z.strictObject({
  action: z.literal('request-team-handoff'),
  taskId: id,
  target: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('rule'),
      key: z.string().regex(/^[a-z][a-z0-9._-]{0,95}$/),
      revision: z.int().positive(),
    }),
    z.strictObject({
      kind: z.literal('request'),
      recipient: text(240),
      ...createHandoff.pick({ title: true, goal: true, criteria: true }).shape,
    }),
  ]),
  share: handoffEdition,
})
export type EmployeeHandoffRequest = z.infer<typeof employeeHandoffRequest>
export const decideEmployeeHandoff = z.strictObject({
  requestId: id,
  reason: text(2000),
  decision: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('assign'), employeeId: id }),
    z.strictObject({ kind: z.literal('decline') }),
    z.strictObject({ kind: z.literal('take-over') }),
  ]),
})
export type DecideEmployeeHandoff = z.infer<typeof decideEmployeeHandoff>
export const supplementHandoff = z.strictObject({
  requestId: id,
  expectedRevision: z.int().nonnegative(),
  share: handoffEdition.refine(
    (s) => !!s.factId || !!s.report || s.evidence.length > 0,
    'material_required',
  ),
  reason: text(2000),
})
export const handoffChange = z.strictObject({
  requestId: id,
  expectedRevision: z.int().nonnegative(),
  reason: text(2000),
  action: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('withdraw-edition'), editionId: id }),
    z.strictObject({ kind: z.literal('withdraw-file'), editionId: id, evidenceId: id }),
    z.strictObject({ kind: z.literal('request-material') }),
    z.strictObject({ kind: z.literal('keep-source'), noticeId: id }),
  ]),
})
export type HandoffEdition = z.infer<typeof handoffEdition>
export type CreateHandoff = z.infer<typeof createHandoff>
export type SupplementHandoff = z.infer<typeof supplementHandoff>
export type HandoffChange = z.infer<typeof handoffChange>
export interface HandoffProposalPreview {
  id: string
  status: string
  reason: string
  sourceTask: string
  sourceTeam: string
  brief: { title: string; goal: string; criteria: string; recipient: string }
  reviewer: 'sender' | 'recipient'
  unavailable: boolean
  recipients: { id: string; name: string; teamName: string }[]
  material: {
    fields: BusinessFields
    version: number | null
    report: { title: string; version: number; body: string | null } | null
    files: { id: string; title: string; digest: string; recordVersionId: string }[]
  } | null
}
export interface HandoffFile {
  id: string
  recordVersionId: string
  digest: string
  title: string
  bytes: number
  editionId: string
}
export interface HandoffMaterial {
  id: string
  number: number
  fields: BusinessFields
  recordVersionId: string | null
  recordVersion: number | null
  withdrawn: boolean | null
  report: { id: string; version: number; title: string; body: string | null } | null
  files: HandoffFile[]
}
export interface HandoffSummary {
  finalReportId: string | null
  senderId: string | null
  id: string
  sourceTask: string
  sourceTeam: string
  childTask: string
  targetTeam: string
  employeeId: string
  title: string
  state: string
  revision: number
  projectId: string | null
}

export interface HandoffOptions {
  fact: {
    id: string
    version: number
    fields: BusinessFields
    labels: Record<string, string>
  } | null
  facts: { id: string; version: number }[]
  nextFacts: string | null
  report: { id: string; version: number; title: string; body: string } | null
  reports: { id: string; version: number; title: string }[]
  nextReports: string | null
  files: Pick<HandoffFile, 'id' | 'recordVersionId' | 'digest' | 'title' | 'bytes'>[]
  recipients: { id: string; name: string; teamId: string; teamName: string }[]
}
export interface HandoffDetail {
  handoff: HandoffSummary
  materials: HandoffMaterial[]
  events: {
    id: string
    kind: string
    reason: string
    actor: { kind: string; id: string | null }
    reportId: string | null
    version: number | null
    status: string | null
    createdAt: string
  }[]
  nextEvents: string | null
}
export interface HandoffSourceUpdate {
  id: string
  factId: string
  recordId: string
  recordVersionId: string
  version: number
  withdrawn: boolean
  createdAt: string
  decision: 'kept' | 'shared' | 'closed' | null
  reason: string | null
  editionId: string | null
}

export interface ReturnedHandoff {
  id: string
  sourceTask: string
  childTask: string
  title: string
  state: string
  version: number | null
  reportId: string | null
  reportTitle: string | null
  status: string | null
}
export interface ReturnedReport {
  id: string
  version: number
  title: string
  body: string
  status: string
  versions: number[]
  files: import('./workbench.ts').BusinessEvidence[]
  decisions: import('./delivery.ts').ReportDecision[]
}
