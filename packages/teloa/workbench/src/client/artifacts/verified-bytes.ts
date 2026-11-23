import { hash } from 'fast-sha256'

export async function verifiedBytes(response: Response, bytes: number, digest: string) {
  if (!response.ok || !response.body) throw Error('attachment_unavailable')
  const reader = response.body.getReader()
  const buffer = new Uint8Array(bytes)
  let offset = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (offset + value.length > bytes) {
        await reader.cancel()
        throw Error('attachment_size_changed')
      }
      buffer.set(value, offset)
      offset += value.length
    }
  } finally {
    reader.releaseLock()
  }
  const actual = Array.from(hash(buffer), (n) => n.toString(16).padStart(2, '0')).join('')
  if (offset !== bytes || actual !== digest) throw Error('attachment_digest_changed')
  return buffer
}
