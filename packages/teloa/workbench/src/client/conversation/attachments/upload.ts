import { Hash, hash } from 'fast-sha256'
import type { ConversationUploadReceipt } from '@teloa/protocol'
import { TeamRequestError, teamRequest } from '../../teams-client.ts'
import type { DraftFile } from './draft-files.ts'

const hex = (data: Uint8Array) => Array.from(data, (b) => b.toString(16).padStart(2, '0')).join('')
const digests = new WeakMap<File, string>()
export async function fingerprint(file: File, signal: AbortSignal) {
  const saved = digests.get(file)
  if (saved) return saved
  const digest = new Hash()
  const reader = file.stream().getReader()
  try {
    for (;;) {
      signal.throwIfAborted()
      const part = await reader.read()
      if (part.done) break
      digest.update(part.value)
    }
  } finally {
    reader.releaseLock()
  }
  const result = hex(digest.digest())
  digests.set(file, result)
  return result
}
export async function uploadDraftFile(
  conversation: string,
  item: DraftFile,
  signal: AbortSignal,
  progress: (loaded: number) => void,
) {
  const root = '/conversations/' + conversation + '/attachment-uploads',
    file = item.file
  const digest = await fingerprint(file, signal)
  const receipt = await teamRequest<ConversationUploadReceipt>(
    root,
    'POST',
    { requestId: item.id, name: file.name, mediaType: file.type, bytes: file.size, digest },
    signal,
  )
  if (receipt.complete) return receipt.id
  const uploaded = new Set(receipt.received)
  for (let offset = 0; offset < file.size; offset += receipt.partBytes) {
    const number = offset / receipt.partBytes,
      end = Math.min(offset + receipt.partBytes, file.size)
    if (!uploaded.has(number)) {
      const body = new Uint8Array(await file.slice(offset, end).arrayBuffer())
      const response = await fetch(root + '/' + receipt.id + '/parts/' + number, {
        method: 'PUT',
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        signal,
        headers: {
          'content-type': 'application/octet-stream',
          'content-digest': 'sha-256=:' + btoa(String.fromCharCode(...hash(body))) + ':',
        },
        body,
      })
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}))
        throw new TeamRequestError(response.status, detail.error ?? 'attachment_upload_failed')
      }
    }
    progress(end)
  }
  await teamRequest(root + '/' + receipt.id + '/complete', 'POST', {}, signal)
  return receipt.id
}
