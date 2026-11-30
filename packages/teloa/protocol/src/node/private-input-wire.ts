import { z } from 'zod'
import { scopedPublicKey } from './scoped-input.ts'
import { actionAccessRequest } from './action-input.ts'
import { dialogueMaterialByteLimit } from './materials.ts'
import { projectMilestoneByteLimit } from './project-milestones.ts'

export const listenerModelCapability = 'listener-execution-model-v1'
export const listenerContextCapability = 'listener-assistant-context-v1'
export const listenerAssignedWorkCapability = 'listener-assigned-work-v1'
export const listenerApplicationCapability = 'listener-application-input-v1'
export const listenerEmployeeDialogueCapability = 'listener-employee-dialogue-v1'
export const listenerWorkMaterialsCapability = 'listener-work-materials-v1'
export const listenerTaskToolsCapability = 'listener-task-tools-v1'
export const taskToolResources = ['record-entries', 'record-changes', 'skills'] as const
export type TaskToolResource = (typeof taskToolResources)[number]
export const taskToolByteLimits = {
  'record-entries': 3 * 1024 * 1024,
  'record-changes': 256 * 1024,
  skills: 1024 * 1024,
}
export const taskToolPath = (id: string, resource: TaskToolResource) =>
  '/node/turns/' + id + '/' + resource
export const maxPendingPrivateInputs = 8
export const privateInputByteLimit = 5 * 1024 * 1024
export const privateInputResource = z.enum([
  'model',
  'private-memory',
  'conversation-context',
  'assigned-work',
  'employee-dialogue',
])
export type PrivateInputResource = z.infer<typeof privateInputResource>
export function privateInputPath(id: string, resource: PrivateInputResource) {
  if (resource === 'assigned-work') return '/node/turns/' + id + '/input'
  if (resource === 'employee-dialogue') return '/node/employee-dialogues/' + id + '/input'
  return '/node/executions/' + id + '/' + resource
}
export const dialogueMaterialPath = (id: string) => '/node/employee-dialogues/' + id + '/materials'
export const workMaterialPath = (id: string) => '/node/turns/' + id + '/materials'
export const privateInputTicketPath = (ticket: string) => '/node/private-inputs/' + ticket
export const privateInputRequest = z.strictObject({
  type: z.literal('privateInputRequest'),
  ticket: z.uuid(),
  executionId: z.uuid(),
  resource: privateInputResource,
  recipient: scopedPublicKey,
  proof: z.string().regex(/^[A-Za-z0-9_-]{86}$/u),
})
export type PrivateInputRequest = z.infer<typeof privateInputRequest>
export const operationInputRequest = privateInputRequest.omit({ resource: true }).extend({
  type: z.literal('operationInputRequest'),
  operationId: z.uuid(),
  mode: actionAccessRequest.shape.mode,
})
export type OperationInputRequest = z.infer<typeof operationInputRequest>
export const mcpCheckInputRequest = privateInputRequest
  .omit({ resource: true, executionId: true })
  .extend({
    type: z.literal('mcpCheckInputRequest'),
    checkId: z.uuid(),
  })
export type McpCheckInputRequest = z.infer<typeof mcpCheckInputRequest>
export const dialogueMaterialRequest = privateInputRequest
  .omit({ resource: true, recipient: true })
  .extend({
    type: z.literal('dialogueMaterialRequest'),
    bytes: z.int().positive().max(dialogueMaterialByteLimit),
    digest: z.string().regex(/^[a-f0-9]{64}$/u),
  })
export type DialogueMaterialRequest = z.infer<typeof dialogueMaterialRequest>
export const workMaterialRequest = dialogueMaterialRequest.extend({
  type: z.literal('workMaterialRequest'),
})
export const dialogueMilestoneRequest = dialogueMaterialRequest.extend({
  type: z.literal('dialogueMilestoneRequest'),
  bytes: z.int().positive().max(projectMilestoneByteLimit),
})
export type DialogueMilestoneRequest = z.infer<typeof dialogueMilestoneRequest>
export type WorkMaterialRequest = z.infer<typeof workMaterialRequest>
export const taskToolRequest = dialogueMaterialRequest
  .extend({
    type: z.literal('taskToolRequest'),
    resource: z.enum(taskToolResources),
    bytes: z
      .int()
      .positive()
      .max(Math.max(...Object.values(taskToolByteLimits))),
  })
  .refine((frame) => frame.bytes <= taskToolByteLimits[frame.resource])
export type TaskToolRequest = z.infer<typeof taskToolRequest>
export type MaterialRequest = Omit<DialogueMaterialRequest, 'type'>
export const privateInputUnavailable = z.strictObject({
  type: z.literal('privateInputUnavailable'),
  ticket: z.uuid(),
  deferred: z.literal(true).optional(),
})
