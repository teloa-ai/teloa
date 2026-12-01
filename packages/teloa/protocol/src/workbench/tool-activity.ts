import { z } from 'zod'
import { fixedMaterialRef } from '../materials/index.ts'
import { projectReceiptRef, projectReceiptToolNames } from '../projects/dialogue-receipts.ts'
import { capabilityObservation, capabilityToolName } from './capability-observation.ts'

/** Ordinals belong to one execution. Native session IDs, inputs and tool output stay on the Node. */
const ordinal = z.int().positive().max(2147483647)
const metadata = z
  .strictObject({
    id: ordinal,
    group: ordinal,
    parent: ordinal.optional(),
    name: z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,95}$/),
    category: z.enum([
      'read',
      'readImage',
      'search',
      'write',
      'edit',
      'commands',
      'code',
      'webSearch',
      'webFetch',
      'subagents',
      'plan',
      'questions',
      'tools',
    ]),
    state: z.enum(['started', 'succeeded', 'failed', 'unconfirmed']),
  })
  .refine(
    (call) =>
      call.group <= call.id &&
      (call.parent === undefined || (call.parent >= call.group && call.parent < call.id)),
    'invalid_tool_call_order',
  )
function isCapabilityQuery(call: z.infer<typeof metadata>) {
  return call.name === capabilityToolName && call.category === 'tools' && call.parent === undefined
}

const projectToolMetadata = metadata
  .safeExtend({
    projectReceipt: projectReceiptRef.optional(),
  })
  .refine(
    (call) =>
      !call.projectReceipt ||
      (call.name === projectReceiptToolNames[call.projectReceipt.kind] &&
        call.category === 'tools' &&
        call.state === 'succeeded' &&
        call.parent === undefined),
    'invalid_project_receipt',
  )

export const toolActivity = projectToolMetadata
  .safeExtend({
    capabilities: capabilityObservation.optional(),
    savedMaterial: fixedMaterialRef.optional(),
  })
  .refine(
    (call) => !call.capabilities || (isCapabilityQuery(call) && call.state === 'succeeded'),
    'invalid_capability_observation',
  )
  .refine(
    (call) =>
      !call.savedMaterial ||
      (call.name === 'teloa_material_revise' &&
        call.category === 'tools' &&
        call.state === 'succeeded' &&
        call.parent === undefined),
    'invalid_saved_material',
  )
export type ToolActivity = z.infer<typeof toolActivity>

export const conversationToolCall = z.strictObject({
  messageId: z.uuid(),
  executionId: z.uuid(),
  call: projectToolMetadata
    .safeExtend({
      hasCapabilityObservation: z.boolean().optional(),
    })
    .refine(
      (call) =>
        call.hasCapabilityObservation === undefined ||
        (isCapabilityQuery(call) && (!call.hasCapabilityObservation || call.state === 'succeeded')),
    ),
})
export type ConversationToolCall = z.infer<typeof conversationToolCall>
export interface ConversationToolPage {
  conversationId: string
  items: ConversationToolCall[]
  next: string | null
}
