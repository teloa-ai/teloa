import type { TeamExportPreview } from '@teloa/protocol'
import { contentDigest } from './content-digest.ts'

export function exportErrorText(error: Error, translate: (key: string) => string) {
  if (error.message === 'share_contains_credential')
    return translate('market.forms.shareIssue.credential')
  if (error.message === 'share_contains_local_path')
    return translate('market.forms.shareIssue.local-path')
  if (error.message === 'export_digest_mismatch' || error.message === 'export_preview_changed')
    return translate('templateShare.inspectionStale')
  return translate('market.industry.export.failed') + ' ' + error.message
}

/** The browser saves the bytes only after both the platform and the recipient agree on the reviewed file. */
export async function downloadReviewedPackage(
  path: string,
  input: object,
  preview: Pick<TeamExportPreview, 'digest' | 'bytes' | 'filename'>,
  signal: AbortSignal,
) {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...input, digest: preview.digest }),
  })
  if (!res.ok) throw Error((await res.json()).error)
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.byteLength !== preview.bytes || contentDigest(bytes) !== preview.digest)
    throw Error('export_digest_mismatch')
  signal.throwIfAborted()
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = preview.filename
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
