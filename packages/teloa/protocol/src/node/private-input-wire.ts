import { z } from 'zod'
import { scopedPublicKey } from './scoped-input.ts'

export const listenerModelCapability = 'listener-execution-model-v1'
export const listenerContextCapability = 'listener-assistant-context-v1'
export const maxPendingPrivateInputs = 8
export const privateInputByteLimit = 5 * 1024 * 1024
export const privateInputResource = z.enum(['model', 'private-memory', 'conversation-context'])
export type PrivateInputResource = z.infer<typeof privateInputResource>
export const privateInputPath = (id: string, resource: PrivateInputResource) =>
  '/node/executions/' + id + '/' + resource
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
export const privateInputUnavailable = z.strictObject({
  type: z.literal('privateInputUnavailable'),
  ticket: z.uuid(),
})
