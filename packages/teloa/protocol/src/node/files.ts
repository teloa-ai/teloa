import { createHash, createPublicKey, sign, verify, type KeyObject } from 'node:crypto'
import { z } from 'zod'
import { filePartBytes, fileSizeLimit } from '../file-limits.ts'
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const number = z.int().nonnegative()
export { filePartBytes, fileSizeLimit }
export { eventSizeLimit } from '../file-limits.ts'
export const fileRefSchema = z.strictObject({
  id: z.uuid(),
  digest: hash,
  bytes: number.max(fileSizeLimit),
})
export type FileRef = z.infer<typeof fileRefSchema>
const eventPurpose = z.strictObject({
  kind: z.literal('event'),
  eventId: z.uuid(),
  seq: z.int().positive(),
})
const attachmentPurpose = z.strictObject({
  kind: z.literal('attachment'),
  name: z.string().min(1).max(200),
})
const parametersPurpose = z.strictObject({ kind: z.literal('parameters'), operationId: z.uuid() })
const inputPurpose = z.strictObject({ kind: z.literal('input'), messageId: z.uuid() })
export const filePurpose = z.discriminatedUnion('kind', [
  eventPurpose,
  attachmentPurpose,
  parametersPurpose,
  inputPurpose,
])
export type FilePurpose = z.infer<typeof filePurpose>
export const fileOfferSchema = z.strictObject({
  type: z.literal('fileOffer'),
  executionId: z.uuid(),
  file: fileRefSchema,
  purpose: z.discriminatedUnion('kind', [eventPurpose, attachmentPurpose]),
})
export type FileOffer = z.infer<typeof fileOfferSchema>
export const fileGrantSchema = z.strictObject({
  type: z.literal('fileGrant'),
  executionId: z.uuid(),
  file: fileRefSchema,
  direction: z.enum(['upload', 'download']),
  partBytes: z.literal(filePartBytes),
  token: z.string().regex(/^[\w-]{43}$/),
  expiresAt: z.iso.datetime(),
  received: z.array(number).max(fileSizeLimit / filePartBytes),
  complete: z.boolean(),
})
export type FileGrant = z.infer<typeof fileGrantSchema>
export const fileReceiptSchema = z.strictObject({
  type: z.literal('fileReceipt'),
  executionId: z.uuid(),
  file: fileRefSchema,
})
export const fileReadSchema = z.strictObject({
  type: z.literal('fileRead'),
  executionId: z.uuid(),
  file: fileRefSchema,
})
export const referencedEventSchema = z.strictObject({
  type: z.literal('event'),
  executionId: z.uuid(),
  eventId: z.uuid(),
  seq: z.int().positive(),
  data: z.strictObject({ kind: z.literal('fileRef'), file: fileRefSchema }),
})
export type ReferencedEvent = z.infer<typeof referencedEventSchema>

export const sha256 = (bytes: Uint8Array | string) =>
  createHash('sha256').update(bytes).digest('hex')
export function contentDigest(hex: string) {
  return 'sha-256=:' + Buffer.from(hex, 'hex').toString('base64') + ':'
}
export function requestProof(
  key: KeyObject,
  token: string,
  method: string,
  path: string,
  bodyDigest: string,
) {
  return sign(null, fileTranscript(token, method, path, bodyDigest), key).toString('base64url')
}
export function checkRequestProof(
  publicKey: string,
  token: string,
  method: string,
  path: string,
  bodyDigest: string,
  proof: string,
) {
  if (!/^[A-Za-z0-9_-]{86}$/.test(proof)) return false
  const key = createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: publicKey } })
  return verify(
    null,
    fileTranscript(token, method, path, bodyDigest),
    key,
    Buffer.from(proof, 'base64url'),
  )
}
function fileTranscript(token: string, method: string, path: string, bodyDigest: string) {
  return Buffer.from(JSON.stringify(['teloa/file/v1', token, method, path, bodyDigest]))
}
