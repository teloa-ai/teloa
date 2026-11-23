import type { KeyObject } from 'node:crypto'
import {
  canonicalJson,
  openScopedInput,
  privateMemoryInput,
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
) {
  const keys = await scopedKey(),
    path = '/node/executions/' + command.executionId + '/private-memory'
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
  const result = await openScopedInput(keys.privateKey, privateMemoryInput, sealed)
  if (
    result.executionId !== command.executionId ||
    result.conversationId !== conversation ||
    pairing.binding.teamId
  )
    throw new Error('Private context out of scope')
  if (result.fingerprint !== (result.entries.length ? sha256(canonicalJson(result.entries)) : ''))
    throw new Error('Private context version mismatch')
  return { ...result, sourceKeys: result.entries.map((v) => sha256(canonicalJson(v))).sort() }
}
