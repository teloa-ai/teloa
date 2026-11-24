import { z } from 'zod'
import { filePartBytes, fileSizeLimit } from '../file-limits.ts'
import { fileReceiptSchema, sha256 } from './files.ts'

/** The platform can reach the paired Node's HTTP listener. Only execution-file parts use this capability. */
export const reverseFilePartsCapability = 'reverse-execution-file-parts-v1'
export const maxPendingFileParts = 16
export const filePartTimeoutMs = 30_000
export const reversePartPath = (ticket: string) => '/node/file-parts/' + ticket
const number = z
  .int()
  .min(0)
  .max(Math.ceil(fileSizeLimit / filePartBytes) - 1)
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const fileOperation = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('storePart'), number, digest }),
  z.strictObject({ kind: z.literal('readPart'), number }),
  z.strictObject({ kind: z.literal('complete') }),
])
export type FilePartOperation = z.infer<typeof fileOperation>
export function filePartTarget(fileId: string, op: FilePartOperation) {
  const root = '/node/files/' + fileId + '/'
  if (op.kind === 'complete') return { method: 'POST', path: root + 'complete', digest: sha256('') }
  return {
    method: op.kind === 'storePart' ? 'PUT' : 'GET',
    path: root + 'parts/' + op.number,
    digest: op.kind === 'storePart' ? op.digest : sha256(''),
  }
}
export const reversePartRequest = z.strictObject({
  type: z.literal('filePartRequest'),
  ticket: z.uuid(),
  executionId: z.uuid(),
  fileId: z.uuid(),
  token: z.string().regex(/^[\w-]{43}$/),
  proof: z.string().regex(/^[\w-]{86}$/),
  operation: fileOperation,
})
export type ReversePartRequest = z.infer<typeof reversePartRequest>
export const reversePartResult = z.strictObject({
  type: z.literal('filePartResult'),
  ticket: z.uuid(),
  result: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('stored'), number, digest }),
    z.strictObject({ kind: z.literal('delivered') }),
    z.strictObject({ kind: z.literal('sealed'), receipt: fileReceiptSchema }),
    z.strictObject({ kind: z.literal('unavailable') }),
  ]),
})
export type ReversePartResult = z.infer<typeof reversePartResult>

/** Reads exactly one uncompressed HTTP file part and bounds allocation before copying input. */
export async function readPartBytes(source: AsyncIterable<Uint8Array>, expected: number) {
  return readExactBytes(source, expected, filePartBytes)
}
export async function readExactBytes(
  source: AsyncIterable<Uint8Array>,
  expected: number,
  limit: number,
) {
  if (!Number.isInteger(expected) || expected <= 0 || expected > limit)
    throw new Error('Invalid file part length')
  const bytes = Buffer.alloc(expected)
  let offset = 0
  for await (const chunk of source) {
    if (chunk.byteLength > expected - offset) throw new Error('Oversized file part')
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  if (offset !== expected) throw new Error('Incomplete file part')
  return bytes
}
