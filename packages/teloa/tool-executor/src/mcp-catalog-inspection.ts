import type { KeyObject } from 'node:crypto'
import {
  connectionNonce,
  readApplicationInput,
  sha256,
  signLocalMcpCatalogResult,
  verifyLocalMcpCatalogPermit,
  verifySkillRecheck,
  type LocalMcpCatalogPermit,
  type SkillGrantCheck,
  type SkillHostPin,
} from '@teloa/protocol/node'
import { inspectApplicationMcp } from './application-mcp.ts'
import {
  preparedApplicationArchives,
  type ApplicationArchiveReader,
} from './application-archives.ts'
import type { SkillHostOptions } from './skill-host.ts'
import { invalid, unavailable } from './protocol.ts'

/** The signed preparation authorizes only initialization and tools/list with an empty process environment. */
export async function prepareMcpCatalogInspection(
  pin: SkillHostPin,
  permit: LocalMcpCatalogPermit,
  key: KeyObject,
  directory: string,
  driver: SkillHostOptions['driver'],
  archive: ApplicationArchiveReader | undefined,
  recheck: SkillHostOptions['recheck'],
  signal: AbortSignal,
) {
  const { claim } = permit
  const digest = verifyLocalMcpCatalogPermit(pin, permit)
  async function current(_scope: unknown, caller: AbortSignal) {
    caller.throwIfAborted()
    if (Date.now() >= claim.expiresAt) throw unavailable()
    const check: SkillGrantCheck = {
      invocationId: claim.id,
      permitDigest: digest,
      purpose: 'continue',
      nonce: connectionNonce(),
    }
    const proof = await recheck(check, caller)
    caller.throwIfAborted()
    if (Date.now() >= claim.expiresAt || !verifySkillRecheck(pin.platformKey, check, proof))
      throw unavailable()
  }
  await current(claim, signal)
  return {
    bytes: claim.input.bytes,
    async run(bytes: Buffer) {
      if (bytes.length !== claim.input.bytes || sha256(bytes) !== claim.input.digest)
        throw invalid()
      const { resource, lock } = readApplicationInput(bytes, claim.definitionDigest, 'stdio')
      const tools = await inspectApplicationMcp(
        driver,
        claim,
        resource,
        lock,
        {
          assertCurrent: current,
          archive: archive ?? preparedApplicationArchives(directory),
        },
        signal,
      )
      await current(claim, signal)
      return signLocalMcpCatalogResult(key, permit, tools)
    },
  }
}
