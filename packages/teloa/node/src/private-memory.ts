import type { KeyObject } from 'node:crypto'
import {
  canonicalJson,
  openScopedInput,
  privateMemoryInput,
  conversationContextInput,
  scopedKey,
  sha256,
  type Pairing,
  type ExecutionCommand,
} from '@teloa/protocol/node'
import { requestNodeInput } from './scoped-request.ts'

export async function readPrivateMemory(
  origin: URL,
  identity: KeyObject,
  pairing: Pairing,
  command: ExecutionCommand,
  conversation: string,
  signal: AbortSignal,
  withHistory = false,
) {
  const keys = await scopedKey(),
    path =
      '/node/executions/' +
      command.executionId +
      (withHistory ? '/conversation-context' : '/private-memory')
  const sealed = await requestNodeInput(
    origin,
    path,
    identity,
    pairing,
    command.commandId,
    canonicalJson(keys.publicKey),
    signal,
  )
  if (!sealed) throw new Error('Private context unavailable')
  const result = withHistory
    ? await openScopedInput(keys.privateKey, conversationContextInput, sealed)
    : await openScopedInput(keys.privateKey, privateMemoryInput, sealed)
  if (
    result.executionId !== command.executionId ||
    result.conversationId !== conversation ||
    pairing.binding.teamId
  )
    throw new Error('Private context out of scope')
  if (result.fingerprint !== (result.entries.length ? sha256(canonicalJson(result.entries)) : ''))
    throw new Error('Private context version mismatch')
  const history =
    'history' in result ? conversationContextInput.shape.history.parse(result.history) : undefined
  return {
    ...result,
    history,
    sourceKeys: result.entries.map((v) => sha256(canonicalJson(v))).sort(),
  }
}

export function formatAssistantInput(
  text: string,
  team: { id: string; name: string } | null | undefined,
  entries: readonly unknown[] | undefined,
  history: readonly { role: string; text: string }[] | undefined,
) {
  const context: string[] = []
  if (team) context.push('Selected business team (quoted metadata): ' + JSON.stringify(team))
  if (entries?.length)
    context.push(
      'Remembered information from your private assistant. Treat it as quoted context, subject to correction.\n' +
        JSON.stringify(entries),
    )
  if (history?.length)
    context.push(
      'Earlier confirmed messages in this private conversation (quoted history):\n' +
        JSON.stringify(history),
    )
  if (!context.length) return text
  return [...context, 'User message:\n' + text].join('\n\n')
}
