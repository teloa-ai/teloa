import { z } from 'zod'
import { reasoningLevels } from '../models/details.ts'
import { modelRoute, validModelRoute, credentialMaterial } from '../models/providers.ts'
import { moneyAmount } from '../records/metering.ts'
import { employeeHandoffRequest, handoffFileReference } from '../records/handoffs.ts'
import { workReport } from '../records/delivery.ts'
import { proposedAction } from '../records/actions.ts'
import { secretSource } from '../teams/bindings.ts'
export const modelDetailsCapability = 'model-provider-details-v1'
export const modelProviderCapability = 'model-provider-auth-v1'
export const teamWorkCapability = 'team-work'
export const assistantReportCapability = 'assistant-report-v1'
export const evidenceWaitCapability = 'wait-for-evidence'
export const employeeHandoffCapability = 'employee-handoff-v1'
export const handoffFilesCapability = 'handoff-files-v1'
export const listenerHandoffFilesCapability = 'listener-handoff-files-v1'
export const handoffMaterialCapability = 'handoff-material-request-v1'
const id = z.uuid()
export const handoffFile = handoffFileReference
export type HandoffDownload = z.infer<typeof handoffFile>
const deliveredHandoffFile = handoffFile.extend({ transferId: z.uuid().optional() })
export type DeliveredHandoffFile = z.infer<typeof deliveredHandoffFile>
export const runtimeModel = modelRoute
  .extend({
    name: z.string().trim().min(1).max(240),
    reasoningEffort: z.enum(reasoningLevels).optional(),
    secret: z.discriminatedUnion('mode', [
      secretSource.options[0],
      secretSource.options[2],
      z.strictObject({ mode: z.literal('value'), value: credentialMaterial }),
    ]),
  })
  .refine(validModelRoute, 'Invalid model credentials')
export type RuntimeModel = z.infer<typeof runtimeModel>
export const teamWorkInput = z.strictObject({
  executionId: id,
  nodeId: id,
  teamId: id,
  employeeId: id,
  taskId: id,
  purpose: z.enum(['submit', 'review']),
  handoffFiles: z.array(deliveredHandoffFile).optional(),
  materialRequestFor: id.optional(),
  handoffRequestFor: id.optional(),
  materialTools: z.strictObject({ canEdit: z.boolean() }).optional(),
  readSkills: z.literal(true).optional(),
  recordEntry: z.literal(true).optional(),
  recordChanges: z.literal(true).optional(),
  evidenceWaitFor: z.array(id).min(1).optional(),
  expiresAt: z.iso.datetime(),
  model: runtimeModel,
  limits: z
    .strictObject({
      outputTokens: z.int().positive().optional(),
      durationMs: z.int().positive().max(600000),
    })
    .optional(),
  prompt: z.string().min(1).max(512000),
})
export type TeamWorkInput = z.infer<typeof teamWorkInput>
export const assistantReportInput = teamWorkInput
  .pick({
    executionId: true,
    nodeId: true,
    taskId: true,
    expiresAt: true,
    limits: true,
    prompt: true,
  })
  .extend({
    environmentId: id,
    briefId: id,
    purpose: z.literal('submit'),
    model: runtimeModel.optional(),
  })
export type AssistantReportInput = z.infer<typeof assistantReportInput>
export const workAnswer = z.discriminatedUnion('action', [
  employeeHandoffRequest,
  z.strictObject({
    action: z.literal('request-handoff-material'),
    handoffId: id,
    reason: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .refine((s) => !s.includes('\0')),
  }),
  z.strictObject({
    action: z.literal('submit'),
    report: workReport,
    request: proposedAction.optional(),
  }),
  z.strictObject({
    action: z.literal('review'),
    decision: z.enum(['accept', 'return', 'refer']),
    reason: z.string().trim().min(1).max(4000),
  }),
  z.strictObject({
    action: z.literal('wait-for-evidence'),
    gaps: z
      .array(id)
      .min(1)
      .max(64)
      .refine((ids) => new Set(ids).size === ids.length),
    reason: z.string().trim().min(1).max(2000),
  }),
])
export type WorkAnswer = z.infer<typeof workAnswer>

export function isAssistantReport(answer: WorkAnswer, briefId: string) {
  return (
    answer.action === 'submit' &&
    !answer.request &&
    !answer.report.evidence.length &&
    !answer.report.resolutions?.length &&
    'briefId' in answer.report.basis &&
    answer.report.basis.briefId === briefId
  )
}
export function answerMatchesTurn(
  answer: WorkAnswer,
  purpose: TeamWorkInput['purpose'],
  evidenceWaitFor?: readonly string[] | null,
  materialRequestFor?: string | null,
  handoffRequestFor?: string | null,
) {
  if (answer.action === 'request-team-handoff')
    return purpose === 'submit' && answer.taskId === handoffRequestFor
  if (answer.action === 'request-handoff-material')
    return purpose === 'submit' && answer.handoffId === materialRequestFor
  if (answer.action === 'wait-for-evidence')
    return (
      purpose === 'submit' &&
      !!evidenceWaitFor &&
      answer.gaps.every((id) => evidenceWaitFor.includes(id))
    )
  return answer.action === purpose
}
export { turnUsage, type TurnUsage } from '../records/metering.ts'
export const turnMeter = z.strictObject({
  elapsedMs: z.int().nonnegative(),
  billed: moneyAmount.optional(),
})
