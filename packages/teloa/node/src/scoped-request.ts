import type { KeyObject } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { checkRequestProof, requestProof, sha256, type Pairing } from '@teloa/protocol/node'

/** The same signed input request may be retried before starting the model or contacting the application. */
export async function requestNodeInput(
  origin: URL,
  path: string,
  identity: KeyObject,
  pairing: Pairing,
  token: string,
  body: string,
  signal: AbortSignal,
) {
  const request = () =>
    fetch(new URL(path, origin), {
      method: 'POST',
      body,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      headers: {
        'content-type': 'application/json',
        'x-teloa-proof': requestProof(identity, token, 'POST', path, sha256(body)),
      },
    })
  const response = await request().catch(async () => {
    await delay(250, undefined, { signal })
    return request()
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    if (response.status === 425) return
    throw new Error('Execution input unavailable')
  }
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = []
  let bytes = 0
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.length
      if (bytes > 5 * 1024 * 1024) {
        await reader.cancel()
        throw new Error('Execution input exceeds the limit')
      }
      chunks.push(part.value)
    }
  } finally {
    reader.releaseLock()
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (
    !value ||
    typeof value !== 'object' ||
    !('sealed' in value) ||
    typeof value.sealed !== 'string' ||
    !('proof' in value) ||
    typeof value.proof !== 'string' ||
    !checkRequestProof(
      pairing.platformKey,
      token,
      'RESPONSE',
      path,
      sha256(value.sealed),
      value.proof,
    )
  )
    throw new Error('Invalid execution input signature')
  return value.sealed
}
