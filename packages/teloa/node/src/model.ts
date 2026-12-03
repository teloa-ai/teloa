import type { KeyObject } from 'node:crypto'
import { modelProviderFailureReason } from '@teloa/protocol'
import {
  engineSessionId,
  openScopedInput,
  personalModelInput,
  scopedKey,
  type ExecutionCommand,
  type Pairing,
  type RuntimeModel,
  type ModelAttempt,
  type PersistentEvent,
} from '@teloa/protocol/node'
import { requestPrivateInput, type PrivateInputChannel } from './private-input-channel.ts'

export class NodeModelError extends Error {}

export function observeRunModel(
  command: ExecutionCommand,
  record: (data: PersistentEvent['data']) => void,
) {
  let lastStatus: Extract<ModelAttempt, { phase: 'finished' }>['status'] | null = null
  let session: string | null = null
  return {
    driverOptions: command.modelBackoff
      ? {
          backoff: command.modelBackoff,
          onModelAttempt(attempt: ModelAttempt) {
            if (attempt.phase === 'started') lastStatus = null
            if (attempt.phase === 'finished') lastStatus = attempt.status
            record({ kind: 'modelAttempt', attempt })
          },
        }
      : {},
    onSession(id: string) {
      if (command.modelBackoff && id !== session && engineSessionId.safeParse(id).success) {
        record({ kind: 'engineSession', sessionId: id })
        session = id
      }
    },
    failure(error: unknown, fallback: string) {
      if (
        error instanceof NodeModelError ||
        (error instanceof Error &&
          [
            ...modelProviderFailureReason.options,
            'directory_unavailable',
            'model_output_limit',
            'continuation_source_changed',
          ].includes(error.message))
      )
        return error.message
      switch (lastStatus) {
        case 'configuration-error':
          return 'model_configuration_error'
        case 'rate-limited':
          return 'model_rate_limited'
        case 'service-unavailable':
          return 'model_service_unavailable'
        case 'uncertain':
          return 'model_result_unconfirmed'
        default:
          return fallback
      }
    },
  }
}

export function localModel(model: RuntimeModel): RuntimeModel {
  if (model.secret.mode !== 'environment') return model
  const value = process.env[model.secret.variable]
  if (!value) throw new NodeModelError('model_credential_unavailable')
  return { ...model, secret: { mode: 'value', value } }
}

export async function readPersonalModel(
  channel: PrivateInputChannel | undefined,
  identity: KeyObject,
  pairing: Pairing,
  command: ExecutionCommand,
  conversation: string,
  accountId: string,
  signal: AbortSignal,
) {
  if (!channel || (pairing.binding.teamId && !command.questionOnly))
    throw new NodeModelError('node_model_capability_required')
  const keys = await scopedKey()
  try {
    const sealed = await requestPrivateInput(
      channel,
      identity,
      pairing,
      command,
      'model',
      keys.publicKey,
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
