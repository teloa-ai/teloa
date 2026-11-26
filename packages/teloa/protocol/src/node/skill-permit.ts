import type { KeyObject } from 'node:crypto'
import { z } from 'zod'
import { canonicalJson } from '../canonical-json.ts'
import { skillDirectoryLimits } from '../teams/local-skills.ts'
import { employeeScriptGrantRequest } from '../teams/skill-program.ts'
import { checkRequestProof, fileRefSchema, requestProof, sha256 } from './files.ts'
import { bindingSchema, publicKeyText } from './wire.ts'

const hash = fileRefSchema.shape.digest
const id = z.uuid()
const proof = z.string().regex(/^[A-Za-z0-9_-]{86}$/u)
export const skillHostRegistration = z.strictObject({
  nodeId: id,
  executorKey: publicKeyText.nullable(),
  previousRevision: z.int().nonnegative(),
})
export const skillPermitLifetimeMs = 5 * 60_000
export const skillRunClaim = z
  .strictObject({
    binding: bindingSchema.extend({ teamId: id }),
    executorKey: publicKeyText,
    invocationId: id,
    executionId: id,
    taskId: id,
    employeeId: id,
    resourceId: id,
    versionId: id,
    artifact: fileRefSchema.extend({
      bytes: z.int().positive().max(skillDirectoryLimits.totalBytes),
    }),
    script: employeeScriptGrantRequest.shape.script,
    installationRevision: z.int().positive(),
    employeeRevision: z.int().positive(),
    inputDigest: hash,
    issuedAt: z.int().nonnegative(),
    expiresAt: z.int().positive(),
  })
  .refine(
    (claim) =>
      claim.expiresAt > claim.issuedAt && claim.expiresAt - claim.issuedAt <= skillPermitLifetimeMs,
  )
export type SkillRunClaim = z.infer<typeof skillRunClaim>
export const skillRunPermit = z.strictObject({ claim: skillRunClaim, proof })
export type SkillRunPermit = z.infer<typeof skillRunPermit>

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

const permitPath = '/teloa/skill-permit/v1'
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
  const digest = sha256(canonicalJson(permit.claim))
  if (
    !checkRequestProof(
      platformKey,
      permit.claim.invocationId,
      'PERMIT',
      permitPath,
      digest,
      permit.proof,
    )
  )
    throw Error('Invalid skill run permit')
  return digest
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
