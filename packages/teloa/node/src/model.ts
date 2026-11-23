import type { KeyObject } from 'node:crypto'
import {
  canonicalJson,
  openScopedInput,
  personalModelInput,
  scopedKey,
  type ExecutionCommand,
  type Pairing,
  type RuntimeModel,
} from '@teloa/protocol/node'
import { requestNodeInput } from './scoped-request.ts'

export class NodeModelError extends Error {}

export function localModel(model: RuntimeModel): RuntimeModel {
  if (model.secret.mode !== 'environment') return model
  const value = process.env[model.secret.variable]
  if (!value) throw new NodeModelError('model_credential_unavailable')
  return { ...model, secret: { mode: 'value', value } }
}

export async function readPersonalModel(
  origin: URL | undefined,
  identity: KeyObject,
  pairing: Pairing,
  command: ExecutionCommand,
  conversation: string,
  accountId: string,
  signal: AbortSignal,
) {
  if (!origin || pairing.binding.teamId) throw new NodeModelError('node_model_capability_required')
  const keys = await scopedKey()
  try {
    const sealed = await requestNodeInput(
      origin,
      '/node/executions/' + command.executionId + '/model',
      identity,
      pairing,
      command.commandId,
      canonicalJson(keys.publicKey),
      signal,
    )
    if (!sealed) throw new Error('Missing model')
    const input = await openScopedInput(keys.privateKey, personalModelInput, sealed)
    if (
      input.executionId !== command.executionId ||
      input.nodeId !== pairing.binding.nodeId ||
      input.conversationId !== conversation ||
      input.accountId !== accountId ||
      Date.parse(input.expiresAt) <= Date.now()
    )
      throw new Error('Model outside the current execution')
    return localModel(input.model)
  } catch (error) {
    if (error instanceof NodeModelError) throw error
    throw new NodeModelError('execution_model_unavailable')
  }
}
