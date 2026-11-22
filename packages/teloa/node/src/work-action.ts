import type { KeyObject } from 'node:crypto'
import {
  canonicalJson,
  openScopedInput,
  scopedActionInput,
  scopedKey,
  type Pairing,
} from '@teloa/protocol/node'
import { httpOperationDriver } from './operations.ts'
import { requestNodeInput } from './scoped-request.ts'

export function teamApplicationDriver(
  origin: URL,
  key: KeyObject,
  pairing: Pairing,
  commandId: string,
) {
  return httpOperationDriver(async (permit, mode, signal) => {
    const keys = await scopedKey(),
      path = '/node/operations/' + permit.operationId + '/access'
    const envelope = await requestNodeInput(
      origin,
      path,
      key,
      pairing,
      commandId,
      canonicalJson({ mode, publicKey: keys.publicKey }),
      signal,
    )
    if (!envelope) throw new Error('Application input unavailable')
    const input = await openScopedInput(keys.privateKey, scopedActionInput, envelope)
    const url = new URL(input.endpoint)
    if (
      input.mode !== mode ||
      input.operationId !== permit.operationId ||
      input.executionId !== permit.executionId ||
      input.digest !== permit.digest ||
      input.nodeId !== pairing.binding.nodeId ||
      input.teamId !== pairing.binding.teamId ||
      Date.parse(input.expiresAt) <= Date.now() ||
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.hash ||
      url.search
    )
      throw new Error('Application input is out of scope')
    if (input.authentication.kind === 'none') return { url }
    const bearer =
      input.authentication.kind === 'bearer'
        ? input.authentication.value
        : process.env[input.authentication.variable]
    if (!bearer) throw new Error('Application credential unavailable')
    return { url, bearer }
  })
}
