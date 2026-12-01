import type { KeyObject } from 'node:crypto'
import { z } from 'zod'
import { scriptApplicationAccount } from '../teams/skill-program.ts'
import { canonicalJson } from '../canonical-json.ts'
import { checkRequestProof, fileRefSchema, requestProof, sha256 } from './files.ts'
import { scopedPublicKey } from './scoped-input.ts'
import { scopedActionInput } from './action-input.ts'

export const skillApplicationProtocolVersion = 15
export const skillApplicationHostStatusPath = '/v1/skill-application-support'
const hash = fileRefSchema.shape.digest
const scope = z.strictObject({
  invocationId: z.uuid(),
  permitDigest: hash,
  index: z.int().min(1).max(32),
  application: scriptApplicationAccount.shape.application,
  operation: scriptApplicationAccount.shape.operation,
  parametersDigest: hash,
})
const path = '/teloa/skill-application/v1'
export const skillApplicationAuthorityPath = path + '/authority'
const checked = scope.extend({
  proof: z.string().regex(/^[A-Za-z0-9_-]{86}$/u),
})
export const skillApplicationHostRequest = z.strictObject({
  kind: z.literal('skillApplication'),
  call: checked,
  parameters: z.record(z.string(), z.unknown()),
})
export const skillApplicationHostReply = z.strictObject({
  kind: z.literal('skillApplicationResult'),
  index: scope.shape.index,
  value: z.string().max(8192),
})
export const skillApplicationAuthority = z.discriminatedUnion('phase', [
  z.strictObject({ phase: z.literal('prepare'), call: checked, publicKey: scopedPublicKey }),
  z.strictObject({ phase: z.literal('dispatch'), call: checked }),
  z.strictObject({ phase: z.literal('confirm'), call: checked, resultDigest: hash }),
])
export const skillApplicationAccess = z.strictObject({
  invocationId: z.uuid(),
  index: scope.shape.index,
  parametersDigest: hash,
  endpoint: scopedActionInput.shape.endpoint,
  authentication: scopedActionInput.shape.authentication,
  tool: z.strictObject({
    name: scope.shape.operation,
    digest: hash,
    action: z.enum(['read', 'write']),
  }),
})
export type SkillApplicationCallScope = z.infer<typeof scope>
export type SkillApplicationAccess = z.infer<typeof skillApplicationAccess>
export type SignedSkillApplicationCall = z.infer<typeof checked>
export function signSkillApplicationCall(key: KeyObject, call: SkillApplicationCallScope) {
  const scopeHash = sha256(canonicalJson(scope.parse(call)))
  const proof = requestProof(key, call.invocationId, 'CALL', path, scopeHash)
  return { ...call, proof }
}
export function verifySkillApplicationCall(key: string, call: SignedSkillApplicationCall) {
  const { proof, ...data } = call
  return checkRequestProof(key, call.invocationId, 'CALL', path, sha256(canonicalJson(data)), proof)
}
