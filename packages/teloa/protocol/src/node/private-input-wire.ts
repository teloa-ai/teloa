import { z } from 'zod'
import { scopedPublicKey } from './scoped-input.ts'
import { actionAccessRequest } from './action-input.ts'

export const listenerModelCapability = 'listener-execution-model-v1'
export const listenerContextCapability = 'listener-assistant-context-v1'
export const listenerAssignedWorkCapability = 'listener-assigned-work-v1'
export const listenerApplicationCapability = 'listener-application-input-v1'
export const maxPendingPrivateInputs = 8
export const privateInputByteLimit = 5 * 1024 * 1024
export const privateInputResource = z.enum([
  'model',
  'private-memory',
  'conversation-context',
  'assigned-work',
])
export type PrivateInputResource = z.infer<typeof privateInputResource>
export const privateInputPath = (id: string, resource: PrivateInputResource) =>
  resource === 'assigned-work'
    ? '/node/turns/' + id + '/input'
    : '/node/executions/' + id + '/' + resource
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
export const privateInputUnavailable = z.strictObject({
  type: z.literal('privateInputUnavailable'),
  ticket: z.uuid(),
  deferred: z.literal(true).optional(),
})
