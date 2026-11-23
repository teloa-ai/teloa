import type { KeyObject } from 'node:crypto'
import { requestNodeInput } from './scoped-request.ts'
import {
  canonicalJson,
  scopedKey,
  openScopedInput,
  teamWorkInput,
  workAnswer,
  type ChatDriver,
  type ExecutionCommand,
  type Pairing,
  type PersistentEvent,
} from '@teloa/protocol/node'

export async function performTeamTurn(
  origin: URL,
  identity: KeyObject,
  pairing: Pairing,
  command: ExecutionCommand,
  run: ChatDriver,
  signal: AbortSignal,
  record: (data: PersistentEvent['data']) => void,
) {
  if (command.action.kind !== 'teamWork' || !pairing.binding.teamId)
    throw new Error('Invalid work direction')
  const path = '/node/turns/' + command.executionId + '/input',
    keys = await scopedKey(),
    body = canonicalJson(keys.publicKey)
  const sealed = await requestNodeInput(
    origin,
    path,
    identity,
    pairing,
    command.commandId,
    body,
    signal,
  )
  if (!sealed) return
  const input = await openScopedInput(keys.privateKey, teamWorkInput, sealed)
  if (
    input.executionId !== command.executionId ||
    input.taskId !== command.action.taskId ||
    input.purpose !== command.action.purpose ||
    input.nodeId !== pairing.binding.nodeId ||
    input.teamId !== pairing.binding.teamId ||
    Date.parse(input.expiresAt) <= Date.now()
  )
    throw new Error('Work input is out of scope')
  signal.throwIfAborted()
  const model = input.model
  if (model.secret.mode === 'environment') {
    const value = process.env[model.secret.variable]
    if (!value) throw new Error('Model credential unavailable')
    model.secret = { mode: 'value', value }
  }
  record({ kind: 'started' })
  let usage: { input: number; output: number } | null = null
  const result = await run({
    executionId: input.executionId,
    conversationId: input.executionId,
    text: input.prompt,
    model,
    signal,
    onSession: () => {},
    onText: () => {},
    onUsage: (value) => {
      usage = value
    },
  })
  // A driver may finish at the stop boundary. Retain a complete answer in the journal for reconciliation.
  const trimmed = result.trim()
  const json = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed)?.[1] ?? trimmed
  const answer = workAnswer.parse(JSON.parse(json))
  if (answer.action !== input.purpose) throw new Error('Unexpected work answer')
  record({ kind: 'workAnswer', answer, usage })
}
