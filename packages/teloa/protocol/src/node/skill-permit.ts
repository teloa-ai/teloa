import type { KeyObject } from 'node:crypto'
import { z } from 'zod'
import { canonicalJson } from '../canonical-json.ts'
import { skillDirectoryLimits } from '../teams/local-skills.ts'
import { cliGrantQuery, cliGrantPage, cliPermitRequest } from './cli-authority.ts'
import { cliCredentialVariable } from './cli-credential.ts'
import { employeeScriptGrantRequest } from '../teams/skill-program.ts'
import { checkRequestProof, fileRefSchema, requestProof, sha256 } from './files.ts'
import { bindingSchema, publicKeyText } from './binding.ts'
import { mcpToolName } from '../teams/mcp.ts'
import {
  localMcpGrantPage,
  localMcpGrantQuery,
  localMcpPermitRequest,
} from './local-mcp-employee.ts'
import { localMcpSessionPermit } from './local-mcp-session.ts'
import { skillApplicationAuthority } from './skill-application.ts'
export { teamSkillHostPin } from './binding.ts'
import {
  employeeScriptGrants,
  employeeScriptPage,
  employeeScriptQuery,
  skillResultByteLimit,
} from './employee-scripts.ts'

const hash = fileRefSchema.shape.digest
const id = z.uuid()
const proof = z.string().regex(/^[A-Za-z0-9_-]{86}$/u)
export const skillHostRegistration = z.strictObject({
  nodeId: id,
  executorKey: publicKeyText.nullable(),
  previousRevision: z.int().nonnegative(),
})
export const skillPermitLifetimeMs = 5 * 60_000
const run = z.strictObject({
  binding: bindingSchema.extend({ teamId: id }),
  executorKey: publicKeyText,
  invocationId: id,
  receiptId: id,
  executionId: id,
  taskId: id,
  employeeId: id,
  resourceId: id,
  versionId: id,
  artifact: fileRefSchema.extend({
    bytes: z.int().positive().max(skillDirectoryLimits.totalBytes),
  }),
  installationRevision: z.int().positive(),
  inputDigest: hash,
  issuedAt: z.int().nonnegative(),
  expiresAt: z.int().positive(),
})
const validLifetime = (claim: { issuedAt: number; expiresAt: number }) =>
  claim.expiresAt > claim.issuedAt && claim.expiresAt - claim.issuedAt <= skillPermitLifetimeMs
export const skillRunClaim = run
  .extend({
    script: employeeScriptGrantRequest.shape.script,
    employeeRevision: z.int().positive(),
  })
  .refine(validLifetime)
export type SkillRunClaim = z.infer<typeof skillRunClaim>
export const skillRunPermit = z.strictObject({ claim: skillRunClaim, proof })
export type SkillRunPermit = z.infer<typeof skillRunPermit>

export const cliRunClaim = run
  .extend({
    kind: z.literal('application-cli'),
    credentialVariable: cliCredentialVariable.optional(),
    operation: z.string().regex(/^[a-z][a-z0-9._-]{0,95}$/),
    definitionDigest: hash,
    accountId: id,
    grantId: id,
  })
  .refine(validLifetime)
export type CliRunClaim = z.infer<typeof cliRunClaim>
export const cliRunPermit = z.strictObject({ claim: cliRunClaim, proof })
export type CliRunPermit = z.infer<typeof cliRunPermit>
export const mcpReadClaim = run
  .extend({
    kind: z.literal('application-mcp-read'),
    sessionId: id,
    operation: mcpToolName,
    toolDigest: hash,
    definitionDigest: hash,
    accountId: id,
    grantId: id,
  })
  .refine(validLifetime)
export type McpReadClaim = z.infer<typeof mcpReadClaim>
export const mcpReadPermit = z.strictObject({ claim: mcpReadClaim, proof })
export type McpReadPermit = z.infer<typeof mcpReadPermit>
export const teamProgramPermit = z.union([skillRunPermit, cliRunPermit, mcpReadPermit])
export type TeamProgramPermit = z.infer<typeof teamProgramPermit>

/** A fresh host nonce binds the platform's recheck to this request and to the entire permit. */
export const skillGrantCheck = z.strictObject({
  invocationId: id,
  permitDigest: hash,
  purpose: z.enum(['continue', 'receipt']),
  nonce: publicKeyText,
})
export type SkillGrantCheck = z.infer<typeof skillGrantCheck>
export const skillReceiptBody = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('confirmed'), resultDigest: hash }),
  z.strictObject({ state: z.enum(['absent', 'unconfirmed']) }),
])
export type SkillReceiptBody = z.infer<typeof skillReceiptBody>
export const localSkillReceipt = {
  challenge: '/v1/receipts/challenge',
  confirm: '/v1/receipts/confirm',
  socket: 'receipts.sock',
  requestBytes: 8192,
  // The bounded result is JSON text which is escaped a second time in its response envelope.
  responseBytes: 2 * 1024 * 1024,
  lifetimeMs: 15_000,
} as const
export const skillReceiptConfirmation = z.strictObject({ nonce: publicKeyText, proof })
// These paths are available only on the operator's Unix socket. The ZIP is a separate HTTP body.
export const localSkillRun = {
  socket: 'scripts.sock',
  control: '/v1/runs',
  upload: '/v1/archives/',
  inputBytes: 64 * 1024,
  controlBytes: 80 * 1024,
} as const
export const localSkillRunStart = z.strictObject({
  permit: teamProgramPermit,
  input: z.record(z.string(), z.unknown()),
})
export const localSkillArchiveTicket = z.strictObject({ ticket: id })
export const skillHostReceipt = z.strictObject({
  body: skillReceiptBody,
  proof,
  result: z.string().max(skillResultByteLimit).optional(),
})
export type SkillHostReceipt = z.infer<typeof skillHostReceipt>

export const skillAuthorityCapability = 'team-skill-permit-v1'
export const skillRunRequest = z.strictObject({
  executionId: id,
  invocationId: id,
  resourceId: id,
  versionId: id,
  script: employeeScriptGrantRequest.shape.script,
  artifactDigest: hash,
  inputDigest: hash,
  grants: employeeScriptGrants.optional(),
  applications: z.literal(true).optional(),
})
export type SkillRunRequest = z.infer<typeof skillRunRequest>
export const skillAuthorityQuery = z.strictObject({
  type: z.literal('skillAuthorityQuery'),
  ticket: id,
  request: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('localMcpList'),
      query: localMcpGrantQuery,
      nodeProof: proof,
    }),
    z.strictObject({
      kind: z.literal('localMcpRead'),
      call: localMcpPermitRequest,
      nodeProof: proof,
    }),
    z.strictObject({ kind: z.literal('cliList'), query: cliGrantQuery, nodeProof: proof }),
    z.strictObject({ kind: z.literal('cliPermit'), call: cliPermitRequest, nodeProof: proof }),
    z.strictObject({ kind: z.literal('list'), query: employeeScriptQuery, nodeProof: proof }),
    z.strictObject({ kind: z.literal('permit'), call: skillRunRequest, nodeProof: proof }),
    z.strictObject({
      kind: z.literal('application'),
      input: skillApplicationAuthority,
      nodeProof: proof,
    }),
    z.strictObject({ kind: z.literal('recheck'), check: skillGrantCheck }),
    z.strictObject({
      kind: z.literal('receipt'),
      invocationId: id,
      receiptId: id,
      body: skillReceiptBody,
      proof,
    }),
  ]),
})
export const skillAuthorityResponse = z.strictObject({
  type: z.literal('skillAuthorityResponse'),
  ticket: id,
  reply: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('localMcpList'), page: localMcpGrantPage, proof }),
    z.strictObject({
      kind: z.literal('localMcpRead'),
      permit: mcpReadPermit,
      session: localMcpSessionPermit,
    }),
    z.strictObject({ kind: z.literal('cliList'), page: cliGrantPage, proof }),
    z.strictObject({ kind: z.literal('cliPermit'), permit: cliRunPermit }),
    z.strictObject({ kind: z.literal('list'), page: employeeScriptPage, proof }),
    z.strictObject({ kind: z.literal('permit'), permit: skillRunPermit }),
    z.strictObject({
      kind: z.literal('application'),
      sealed: z
        .string()
        .min(1)
        .max(48 * 1024)
        .optional(),
      local: z
        .union([
          z.strictObject({ permit: cliRunPermit }),
          z.strictObject({ permit: mcpReadPermit, session: localMcpSessionPermit }),
        ])
        .optional(),
      proof,
    }),
    z.strictObject({ kind: z.literal('recheck'), proof }),
    z.strictObject({ kind: z.literal('recorded') }),
    z.strictObject({ kind: z.literal('unavailable') }),
  ]),
})
export type SkillAuthorityRequest = z.infer<typeof skillAuthorityQuery>['request']
export type SkillAuthorityReply = z.infer<typeof skillAuthorityResponse>['reply']
export const skillInvocationPath = (id: string) => '/node/turns/' + id + '/skill-permits'

const permitPath = '/teloa/skill-permit/v1'
const cliPermitPath = '/teloa/application-cli-permit/v1'
const mcpReadPermitPath = '/teloa/application-mcp-read/v1'
const recheckPath = '/teloa/skill-recheck/v1'
const receiptPath = '/teloa/skill-receipt/v1'
export function signSkillPermit(key: KeyObject, claim: SkillRunClaim): SkillRunPermit {
  claim = skillRunClaim.parse(claim)
  return {
    claim,
    proof: requestProof(
      key,
      claim.invocationId,
      'PERMIT',
      permitPath,
      sha256(canonicalJson(claim)),
    ),
  }
}
export function verifySkillPermit(platformKey: string, permit: SkillRunPermit) {
  return verifyTeamProgramPermit(platformKey, skillRunPermit.parse(permit))
}
export function signCliRunPermit(key: KeyObject, input: CliRunClaim): CliRunPermit {
  const claim = cliRunClaim.parse(input)
  return {
    claim,
    proof: requestProof(
      key,
      claim.invocationId,
      'PERMIT',
      cliPermitPath,
      sha256(canonicalJson(claim)),
    ),
  }
}
export function verifyTeamProgramPermit(platformKey: string, permit: TeamProgramPermit) {
  const digest = sha256(canonicalJson(permit.claim))
  const path = !('kind' in permit.claim)
    ? permitPath
    : permit.claim.kind === 'application-cli'
      ? cliPermitPath
      : mcpReadPermitPath
  if (
    !checkRequestProof(platformKey, permit.claim.invocationId, 'PERMIT', path, digest, permit.proof)
  )
    throw Error('Invalid team program permit')
  return digest
}
export function signMcpReadPermit(key: KeyObject, input: McpReadClaim): McpReadPermit {
  const claim = mcpReadClaim.parse(input)
  return {
    claim,
    proof: requestProof(
      key,
      claim.invocationId,
      'PERMIT',
      mcpReadPermitPath,
      sha256(canonicalJson(claim)),
    ),
  }
}
export function signSkillRecheck(key: KeyObject, check: SkillGrantCheck) {
  return requestProof(key, check.invocationId, 'RECHECK', recheckPath, sha256(canonicalJson(check)))
}
export function verifySkillRecheck(key: string, check: SkillGrantCheck, proof: string) {
  return checkRequestProof(
    key,
    check.invocationId,
    'RECHECK',
    recheckPath,
    sha256(canonicalJson(check)),
    proof,
  )
}
export function signSkillReceipt(
  key: KeyObject,
  digest: string,
  requestId: string,
  body: SkillReceiptBody,
) {
  return requestProof(key, digest, 'RECEIPT', receiptPath, sha256(canonicalJson([requestId, body])))
}
export function verifySkillReceipt(
  executorKey: string,
  digest: string,
  requestId: string,
  body: SkillReceiptBody,
  proof: string,
) {
  return checkRequestProof(
    executorKey,
    digest,
    'RECEIPT',
    receiptPath,
    sha256(canonicalJson([requestId, body])),
    proof,
  )
}
