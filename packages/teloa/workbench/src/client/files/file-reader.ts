import { workingFileInfo, workingFilePartBytes, type WorkingFileInfo } from '@teloa/protocol'
import { verifiedBytes } from '../artifacts/verified-bytes.ts'

export const workingFilePreviewBytes = 8 * 1024 * 1024

interface Representation {
  exactPath?: '1'
  officePdfSource?: string
  officeFontsFor?: string
}
export const fileUrl = (environment: string, path: string, query: Record<string, string> = {}) =>
  '/api/environments/' + environment + '/file?' + new URLSearchParams({ path, ...query })
export async function filePart(
  environment: string,
  path: string,
  offset: number,
  version: string | null,
  signal: AbortSignal,
  representation: Representation = {},
  limit = workingFilePartBytes,
) {
  const url = fileUrl(environment, path, {
    offset: String(offset),
    limit: String(limit),
    ...(version ? { version } : {}),
    ...representation,
  })
  const read = () => fetch(url, { credentials: 'same-origin', cache: 'no-store', signal })
  const res = await read().catch((error: unknown) => {
    // A dropped Office read may still be converting. Recheck the same version once.
    if (!representation.officePdfSource || signal.aborted || !(error instanceof TypeError))
      throw error
    return read()
  })
  if (!res.ok)
    throw new Error((await res.json().catch(() => ({}))).error ?? 'working_file_unavailable')
  const encoded = res.headers.get('x-teloa-file-info')
  if (!encoded || encoded.length > 16000) throw Error('file_view_integrity')
  const metadata = new TextDecoder().decode(
    Uint8Array.from(atob(encoded.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
  )
  const info = workingFileInfo.parse(JSON.parse(metadata))
  if (
    info.offset !== offset ||
    (representation.exactPath && info.path !== path) ||
    info.officePdfSource !== representation.officePdfSource ||
    info.officeFontsFor !== representation.officeFontsFor ||
    info.length !== Math.min(info.bytes - offset, limit) ||
    (version && version !== info.version) ||
    Number(res.headers.get('content-length')) !== info.length
  )
    throw Error('file_view_integrity')
  const bytes = await verifiedBytes(res, info.length, info.digest).catch((error: Error) => {
    if (
      error.message === 'attachment_size_changed' ||
      error.message === 'attachment_digest_changed'
    )
      throw Error('file_view_integrity')
    throw error
  })
  return { info, bytes }
}
export async function readPreview(
  environment: string,
  path: string,
  signal: AbortSignal,
  representation: Representation = {},
): Promise<{ info: WorkingFileInfo; bytes: Uint8Array<ArrayBuffer>; complete: boolean }> {
  const first = await filePart(environment, path, 0, null, signal, representation)
  if (first.info.length === first.info.bytes) return { ...first, complete: true }
  // Large files retain a bounded first page; downloading streams the selected version from the Node.
  if (first.info.bytes > workingFilePreviewBytes) return { ...first, complete: false }
  const bytes = new Uint8Array(first.info.bytes)
  bytes.set(first.bytes)
  for (let offset = first.bytes.length; offset < bytes.length;) {
    const part = await filePart(
      environment,
      path,
      offset,
      first.info.version,
      signal,
      representation,
    )
    bytes.set(part.bytes, offset)
    offset += part.bytes.length
  }
  return { info: first.info, bytes, complete: true }
}
