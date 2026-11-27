import type { KeyObject } from 'node:crypto'
import {
  actionAccessPath,
  canonicalJson,
  openScopedInput,
  scopedActionInput,
  scopedKey,
  type Pairing,
} from '@teloa/protocol/node'
import { httpOperationDriver, type OperationDriver, type ToolPermit } from './operations.ts'
import { mcpOperationDriver } from './mcp-operation.ts'
import { requestNodeInput } from './scoped-request.ts'
import type { PrivateInputChannel } from './private-input-channel.ts'

export function teamApplicationDriver(
  channel: PrivateInputChannel,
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
      inputClaim = { mode, publicKey: keys.publicKey }
    async function readInput(currentSignal: AbortSignal) {
      const envelope =
        channel instanceof URL
          ? await requestNodeInput(
              channel,
              actionAccessPath(permit.operationId),
              key,
              pairing,
              commandId,
              canonicalJson(inputClaim),
              currentSignal,
            )
          : await channel.readOperation(
              commandId,
              permit.executionId,
              permit.operationId,
              inputClaim,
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
