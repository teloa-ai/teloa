import { z } from 'zod'
import { terminalDimensions } from '../workbench/terminals.ts'
import { environmentPath } from '../workbench/environments.ts'
import { canonicalJson } from './operation.ts'
import { sha256 } from './files.ts'
import type { Binding } from './wire.ts'

export const terminalCapability = 'interactive-terminal-v1'
export const nodeTerminalPath = '/node/terminal-stream'
export const terminalSignature = z.string().regex(/^[A-Za-z0-9_-]{86}$/)
export const terminalNonce = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
export const terminalIntent = terminalDimensions.extend({
  type: z.literal('attachTerminal'),
  ticket: z.uuid(),
  terminalId: z.uuid(),
  directory: environmentPath,
  shell: environmentPath.optional(),
  create: z.boolean(),
  transport: z.enum(['connect', 'listen']),
  expires: z.int().positive(),
})
export const terminalOffer = terminalIntent.extend({ proof: terminalSignature })
export const terminalNotice = z.strictObject({
  type: z.literal('terminalListening'),
  ticket: z.uuid(),
})
export const closeTerminal = z.strictObject({
  type: z.literal('closeTerminal'),
  terminalId: z.uuid(),
  expires: z.int().positive(),
  proof: terminalSignature,
})
export const terminalQuoteCheck = z.strictObject({
  type: z.literal('checkTerminalQuote'),
  id: z.uuid(),
  terminalId: z.uuid(),
  text: z.string().min(1).max(8192),
  expires: z.int().positive(),
  proof: terminalSignature,
})
export const terminalQuoteResult = z.strictObject({
  type: z.literal('terminalQuoteResult'),
  id: z.uuid(),
  visible: z.boolean(),
  proof: terminalSignature,
})
export type TerminalIntent = z.infer<typeof terminalIntent>
export type TerminalOffer = z.infer<typeof terminalOffer>
export function terminalDigest(binding: Binding, intent: TerminalIntent) {
  return sha256(canonicalJson({ binding, intent }))
}
export function terminalCloseDigest(binding: Binding, id: string, expires: number) {
  return sha256(canonicalJson({ binding, id, expires }))
}
export function quoteDigest(binding: Binding, id: string, text: string, expires: number) {
  return sha256(canonicalJson({ binding, id, text, expires }))
}
