import type { KeyObject } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import {
  canonicalJson,
  requestProof,
  checkRequestProof,
  sha256,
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
  const request = () =>
    fetch(new URL(path, origin), {
      method: 'POST',
      body,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      headers: {
        'content-type': 'application/json',
        'x-teloa-proof': requestProof(identity, command.commandId, 'POST', path, sha256(body)),
      },
    })
  const response = await request().catch(async () => {
    // A lost response can be retrieved with the same ephemeral key, before invoking the driver.
    await delay(250, undefined, { signal })
    return request()
  })
  if (response.status === 425) {
    await response.body?.cancel()
    return
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error('Work admission expired')
  }
  const envelope: unknown = await response.json()
  if (
    !envelope ||
    typeof envelope !== 'object' ||
    !('sealed' in envelope) ||
    typeof envelope.sealed !== 'string' ||
    envelope.sealed.length > 5 * 1024 * 1024 ||
    !('proof' in envelope) ||
    typeof envelope.proof !== 'string' ||
    !checkRequestProof(
      pairing.platformKey,
      command.commandId,
      'RESPONSE',
      path,
      sha256(envelope.sealed),
      envelope.proof,
    )
  )
    throw new Error('Invalid work input')
  const input = await openScopedInput(keys.privateKey, teamWorkInput, envelope.sealed)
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
  signal.throwIfAborted()
  const trimmed = result.trim()
  const json = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed)?.[1] ?? trimmed
  const answer = workAnswer.parse(JSON.parse(json))
  if (answer.action !== input.purpose) throw new Error('Unexpected work answer')
  record({ kind: 'workAnswer', answer, usage })
}
