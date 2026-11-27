import type { KeyObject } from 'node:crypto'
import { z } from 'zod'
import { canonicalJson } from '../canonical-json.ts'
import { mcpObservedTools, type McpObservedTool } from '../teams/mcp.ts'
import { teamSkillHostPin } from './skill-permit.ts'
import { checkRequestProof, requestProof, sha256 } from './files.ts'
import { maxMcpInventoryBytes } from './mcp.ts'
import { applicationBundleMaxBytes } from './application-bundle.ts'

export const localMcpCatalogPath = '/v1/mcp/catalog'
export const localMcpCatalogLifetime = 120_000
export const localMcpCatalogProtocolVersion = 8
export const catalogResultLimit = maxMcpInventoryBytes + 1024
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/u)
const claim = z
  .strictObject({
    id: z.uuid(),
    pin: teamSkillHostPin,
    resourceId: z.uuid(),
    versionId: z.uuid(),
    definitionDigest: hash,
    installationRevision: z.int().positive(),
    input: z.strictObject({
      bytes: z.int().positive().max(applicationBundleMaxBytes),
      digest: hash,
    }),
    issuedAt: z.int().nonnegative(),
    expiresAt: z.int().positive(),
  })
  .refine((c) => c.expiresAt > c.issuedAt && c.expiresAt - c.issuedAt <= localMcpCatalogLifetime)
export type LocalMcpCatalogClaim = z.infer<typeof claim>
export const localMcpCatalogPermit = z.strictObject({ claim, proof: signature })
export type LocalMcpCatalogPermit = z.infer<typeof localMcpCatalogPermit>
export const catalogStart = z.strictObject({
  type: z.literal('catalogStart'),
  permit: localMcpCatalogPermit,
  transfer: z.enum(['node-dials', 'platform-dials']),
})
export const catalogProgress = z.strictObject({
  type: z.literal('catalogProgress'),
  id: z.uuid(),
  step: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('accept-input') }),
    z.strictObject({
      kind: z.literal('found'),
      bytes: z.int().positive().max(catalogResultLimit),
      digest: hash,
    }),
    z.strictObject({ kind: z.literal('unavailable') }),
  ]),
})
export const catalogTransfer = z.strictObject({
  type: z.literal('catalogTransfer'),
  id: z.uuid(),
  action: z.enum(['accept-result', 'close']),
})
export type CatalogStart = z.infer<typeof catalogStart>
export type CatalogProgress = z.infer<typeof catalogProgress>
export type CatalogTransfer = z.infer<typeof catalogTransfer>
export function issueLocalMcpCatalog(
  key: KeyObject,
  input: LocalMcpCatalogClaim,
): LocalMcpCatalogPermit {
  const value = claim.parse(input)
  return {
    claim: value,
    proof: requestProof(
      key,
      value.id,
      'INSPECT',
      localMcpCatalogPath,
      sha256(canonicalJson(value)),
    ),
  }
}
export function verifyLocalMcpCatalogPermit(
  pin: LocalMcpCatalogClaim['pin'],
  permit: LocalMcpCatalogPermit,
  now = Date.now(),
) {
  const { claim, proof } = localMcpCatalogPermit.parse(permit)
  const digest = sha256(canonicalJson(claim))
  if (
    canonicalJson(claim.pin) !== canonicalJson(pin) ||
    now < claim.issuedAt ||
    now >= claim.expiresAt ||
    !checkRequestProof(pin.platformKey, claim.id, 'INSPECT', localMcpCatalogPath, digest, proof)
  )
    throw Error('invalid_local_mcp_catalog_permit')
  return digest
}

export const localMcpCatalogResult = z.strictObject({ tools: mcpObservedTools, proof: signature })
export type LocalMcpCatalogResult = z.infer<typeof localMcpCatalogResult>
function catalogDigest(permitDigest: string, tools: McpObservedTool[]) {
  const bytes = canonicalJson(tools)
  if (
    Buffer.byteLength(bytes) > maxMcpInventoryBytes ||
    tools.some(
      (tool) => tool.digest !== sha256(canonicalJson({ name: tool.name, ...tool.definition })),
    )
  )
    throw Error('invalid_local_mcp_catalog')
  return sha256(canonicalJson([permitDigest, sha256(bytes)]))
}
export function signLocalMcpCatalogResult(
  key: KeyObject,
  permit: LocalMcpCatalogPermit,
  tools: McpObservedTool[],
): LocalMcpCatalogResult {
  const digest = catalogDigest(sha256(canonicalJson(permit.claim)), mcpObservedTools.parse(tools))
  return { tools, proof: requestProof(key, permit.claim.id, 'RESULT', localMcpCatalogPath, digest) }
}
export function verifyLocalMcpCatalogResult(permit: LocalMcpCatalogPermit, value: unknown) {
  const { tools, proof } = localMcpCatalogResult.parse(value)
  const digest = catalogDigest(sha256(canonicalJson(permit.claim)), tools)
  if (
    !checkRequestProof(
      permit.claim.pin.executorKey,
      permit.claim.id,
      'RESULT',
      localMcpCatalogPath,
      digest,
      proof,
    )
  )
    throw Error('invalid_local_mcp_catalog_result')
  return tools
}
