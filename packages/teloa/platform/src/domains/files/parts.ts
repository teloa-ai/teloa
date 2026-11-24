import type { IncomingMessage } from 'node:http'
import { filePartBytes, type FileRef } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'

export function sizeOf(file: FileRef, number: number) {
  if (
    !Number.isSafeInteger(number) ||
    number < 0 ||
    number >= Math.ceil(file.bytes / filePartBytes)
  )
    throw new HttpError(416, 'chunk_out_of_range')
  return Math.min(filePartBytes, file.bytes - number * filePartBytes)
}
export async function requestBytes(request: IncomingMessage, expected: number) {
  if (Number(request.headers['content-length']) !== expected)
    throw new HttpError(400, 'chunk_length_mismatch')
  let length = 0
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    length += chunk.length
    if (length > expected) throw new HttpError(413, 'chunk_too_large')
    chunks.push(chunk)
  }
  if (length !== expected) throw new HttpError(400, 'chunk_length_mismatch')
  return Buffer.concat(chunks, length)
}
export function chunkDigest(request: IncomingMessage) {
  const value = String(request.headers['content-digest'] ?? '')
  const match = /^sha-256=:([A-Za-z0-9+/]{43}=):$/.exec(value)
  if (!match) throw new HttpError(400, 'chunk_digest_required')
  return Buffer.from(match[1]!, 'base64').toString('hex')
}
