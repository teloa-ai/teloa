import type { KeyObject } from 'node:crypto'
import { z } from 'zod'
import { canonicalJson } from '../canonical-json.ts'
import { checkRequestProof, requestProof, sha256 } from './files.ts'
import { teamSkillHostPin } from './binding.ts'
import type { McpReadClaim } from './skill-permit.ts'

export const localMcpSessionPath = '/v1/mcp/session'
export const localMcpSessionLifetime = 3_600_000
const claimSchema = z
  .strictObject({
    sessionId: z.uuid(),
    pin: teamSkillHostPin,
    executionId: z.uuid(),
    taskId: z.uuid(),
    employeeId: z.uuid(),
    accountId: z.uuid(),
    resourceId: z.uuid(),
    versionId: z.uuid(),
    definitionDigest: z.string().regex(/^[a-f0-9]{64}$/),
    installationRevision: z.int().positive(),
    issuedAt: z.int().nonnegative(),
    expiresAt: z.int().positive(),
  })
  .refine((c) => c.expiresAt > c.issuedAt && c.expiresAt - c.issuedAt <= localMcpSessionLifetime)
const proof = z.string().regex(/^[A-Za-z0-9_-]{86}$/u)
export const localMcpSessionPermit = z.strictObject({ claim: claimSchema, proof })
export type LocalMcpSessionPermit = z.infer<typeof localMcpSessionPermit>
export type LocalMcpSessionClaim = z.infer<typeof claimSchema>
export const localMcpSessionReady = z.strictObject({ sessionId: z.uuid(), proof })
export function signLocalMcpSession(
  key: KeyObject,
  value: LocalMcpSessionClaim,
): LocalMcpSessionPermit {
  const claim = claimSchema.parse(value)
  return {
    claim,
    proof: requestProof(
      key,
      claim.sessionId,
      'SESSION',
      localMcpSessionPath,
      sha256(canonicalJson(claim)),
    ),
  }
}
export function verifyLocalMcpSession(
  pin: LocalMcpSessionClaim['pin'],
  value: LocalMcpSessionPermit,
) {
  const { claim, proof } = localMcpSessionPermit.parse(value)
  const digest = sha256(canonicalJson(claim)),
    now = Date.now()
  if (
    canonicalJson(pin) !== canonicalJson(claim.pin) ||
    now < claim.issuedAt ||
    now >= claim.expiresAt ||
    !checkRequestProof(
      pin.platformKey,
      claim.sessionId,
      'SESSION',
      localMcpSessionPath,
      digest,
      proof,
    )
  )
    throw Error('invalid_local_mcp_session')
  return digest
}
/** A process may be shared only by operations from the same employee, account, task and installation. */
export function matchesMcpSession(session: LocalMcpSessionClaim, read: McpReadClaim) {
  return (
    session.sessionId === read.sessionId &&
    session.executionId === read.executionId &&
    session.taskId === read.taskId &&
    session.employeeId === read.employeeId &&
    session.accountId === read.accountId &&
    session.resourceId === read.resourceId &&
    session.versionId === read.versionId &&
    session.definitionDigest === read.definitionDigest &&
    session.installationRevision === read.installationRevision &&
    session.pin.executorKey === read.executorKey &&
    canonicalJson(session.pin.binding) === canonicalJson(read.binding)
  )
}
