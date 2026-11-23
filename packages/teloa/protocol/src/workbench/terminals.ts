import { z } from 'zod'
import { environmentPath } from './environments.ts'

export const terminalWindow = 64 * 1024
export const terminalPart = 8192
export const terminalStreamPath = '/workbench/terminal'
export const terminalDimensions = z.strictObject({
  cols: z.int().min(2).max(240),
  rows: z.int().min(1).max(100),
})
export const openTerminal = terminalDimensions.extend({
  requestId: z.uuid(),
  environmentId: z.uuid(),
  contextRevision: z.int().nonnegative(),
  shell: environmentPath.optional(),
})
export const terminalAttach = z.strictObject({
  type: z.literal('attach'),
  terminalId: z.uuid(),
  token: z.uuid(),
})
const sequence = z.int().positive()
export const terminalInput = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('takeControl') }),
  z.strictObject({ type: z.literal('credit'), bytes: z.int().positive().max(terminalWindow) }),
  z.strictObject({ type: z.literal('write'), sequence, text: z.string().min(1).max(terminalPart) }),
  terminalDimensions.extend({ type: z.literal('resize'), sequence }),
])
export const terminalOutput = z.discriminatedUnion('type', [
  terminalDimensions.extend({
    type: z.literal('ready'),
    writable: z.boolean(),
    restored: z.boolean(),
    olderOutputOmitted: z.boolean(),
  }),
  terminalDimensions.extend({ type: z.literal('dimensions') }),
  z.strictObject({ type: z.literal('writable'), value: z.boolean() }),
  z.strictObject({ type: z.literal('ack'), sequence }),
  z.strictObject({ type: z.literal('exit'), code: z.int().nullable() }),
  z.strictObject({
    type: z.literal('problem'),
    reason: z.enum([
      'terminal_missing',
      'terminal_unavailable',
      'terminal_directory_changed',
      'terminal_busy',
      'terminal_output_gap',
      'terminal_access_changed',
      'terminal_transport_failed',
      'terminal_identity_unavailable',
    ]),
  }),
])
export const terminalRename = z.strictObject({ title: z.string().trim().min(1).max(120) })
export type TerminalView = {
  id: string
  nodeId: string
  conversationId: string
  environmentId: string
  directory: string
  shell: string | null
  title: string | null
  cols: number
  rows: number
  state: 'new' | 'opened' | 'closed'
  createdAt: string
}
export type TerminalInput = z.infer<typeof terminalInput>
export type OpenTerminal = z.infer<typeof openTerminal>
export type TerminalOutput = z.infer<typeof terminalOutput>
export type TerminalFailure = Extract<TerminalOutput, { type: 'problem' }>['reason']
