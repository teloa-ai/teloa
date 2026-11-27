import type { KeyObject } from 'node:crypto'
import { z } from 'zod'
import { canonicalJson } from '../canonical-json.ts'
import { checkRequestProof, fileRefSchema, requestProof, sha256 } from './files.ts'
import { scopedPublicKey } from './scoped-input.ts'

/** Operator-selected business variables cannot change how the isolated runtime or host starts. */
export function isProgramEnvironmentName(name: string) {
  return (
    /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name) &&
    !/^(?:NODE_|NPM_|LD_|DYLD_|DOCKER_|TELOA_)/i.test(name) &&
    !/^(?:PATH|HOME|PWD|SHELL|USER|TMPDIR|TMP|TEMP)$/i.test(name)
  )
}
export const cliCredentialVariable = z.string().max(96).refine(isProgramEnvironmentName)
export const cliCredentialValue = z
  .string()
  .min(1)
  .max(8192)
  .refine((value) => !value.includes('\0'))
const challenge = z.strictObject({
  kind: z.literal('cliCredential'),
  ticket: z.uuid(),
  permitDigest: fileRefSchema.shape.digest,
  key: scopedPublicKey,
})
export const cliCredentialChallenge = challenge.extend({
  proof: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
})
export const cliCredentialDelivery = z.strictObject({
  ticket: z.uuid(),
  sealed: z
    .string()
    .min(1)
    .max(72 * 1024),
})
export const cliCredentialPayload = z.strictObject({
  ticket: z.uuid(),
  permitDigest: fileRefSchema.shape.digest,
  value: cliCredentialValue,
})
const path = '/teloa/local-cli-credential/v1'
export function signCliCredentialChallenge(key: KeyObject, request: z.infer<typeof challenge>) {
  const digest = sha256(canonicalJson(challenge.parse(request)))
  return { ...request, proof: requestProof(key, request.ticket, 'CREDENTIAL', path, digest) }
}
export function verifyCliCredentialChallenge(
  signer: string,
  signed: z.infer<typeof cliCredentialChallenge>,
) {
  const { proof, ...request } = signed
  return checkRequestProof(
    signer,
    request.ticket,
    'CREDENTIAL',
    path,
    sha256(canonicalJson(request)),
    proof,
  )
}
