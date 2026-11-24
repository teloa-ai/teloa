import type { KeyObject } from 'node:crypto'
import {
  canonicalJson,
  openScopedInput,
  scopedActionInput,
  scopedKey,
  type Pairing,
} from '@teloa/protocol/node'
import { httpOperationDriver, type OperationDriver, type ToolPermit } from './operations.ts'
import { mcpOperationDriver } from './mcp-operation.ts'
import { requestNodeInput } from './scoped-request.ts'

export function teamApplicationDriver(
  origin: URL,
  key: KeyObject,
  pairing: Pairing,
  commandId: string,
  useMcp: boolean,
): OperationDriver {
  async function forPermit(
    permit: ToolPermit,
    mode: 'write' | 'inspect',
    signal: AbortSignal,
  ): Promise<OperationDriver> {
    const keys = await scopedKey(),
      path = '/node/operations/' + permit.operationId + '/access'
    const claim = canonicalJson({ mode, publicKey: keys.publicKey })
    async function readInput(currentSignal: AbortSignal) {
      const envelope = await requestNodeInput(
        origin,
        path,
        key,
        pairing,
        commandId,
        claim,
        currentSignal,
      )
      if (!envelope) throw new Error('Application input unavailable')
      return openScopedInput(keys.privateKey, scopedActionInput, envelope)
    }
    const input = await readInput(signal)
    const url = new URL(input.endpoint)
    if (
      input.mode !== mode ||
      input.operationId !== permit.operationId ||
      input.executionId !== permit.executionId ||
      input.digest !== permit.digest ||
      !!input.mcp !== useMcp ||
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
    const bearer =
      input.authentication.kind === 'bearer'
        ? input.authentication.value
        : input.authentication.kind === 'environment'
          ? process.env[input.authentication.variable]
          : undefined
    if (input.authentication.kind !== 'none' && !bearer)
      throw new Error('Application credential unavailable')
    if (input.mcp) {
      return mcpOperationDriver(url, bearer, input.mcp, async (currentSignal) => {
        // The service may take several pages to describe its tools. Recheck the
        // original approval and account after reading them, immediately before tools/call.
        const fresh = await readInput(currentSignal)
        if (
          Date.parse(fresh.expiresAt) <= Date.now() ||
          canonicalJson({ ...fresh, expiresAt: input.expiresAt }) !== canonicalJson(input) ||
          (fresh.authentication.kind === 'environment' &&
            process.env[fresh.authentication.variable] !== bearer)
        )
          throw new Error('Application authorization changed')
      })
    }
    return httpOperationDriver(async () => ({ url, bearer }))
  }
  return {
    async write(permit, signal) {
      await (await forPermit(permit, 'write', signal)).write(permit, signal)
    },
    async inspect(permit, signal) {
      return (await forPermit(permit, 'inspect', signal)).inspect(permit, signal)
    },
  }
}
