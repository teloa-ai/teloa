import type { MaterialHistoryPage, MaterialVersion } from '@teloa/protocol'
import { contentDigest } from '../content-digest.ts'
export function checkedBody(value: Pick<MaterialVersion, 'bytes' | 'digest'> & { body: string }) {
  if (typeof value.body !== 'string') return false
  const bytes = new TextEncoder().encode(value.body)
  return bytes.length === value.bytes && contentDigest(bytes) === value.digest
}

export function verifiedEdition<T extends MaterialVersion & { body: string }>(
  value: T | undefined,
  documentId: string,
  version: number | null,
  teamId: string | null = null,
): T | undefined {
  if (
    value?.documentId === documentId &&
    Number.isSafeInteger(value.version) &&
    value.version > 0 &&
    (version === null || value.version === version) &&
    (value.teamId == null || value.teamId === teamId) &&
    checkedBody(value)
  )
    return value
  return undefined
}

export function matchesMaterialHistory(page: MaterialHistoryPage, documentId: string) {
  return (
    page?.documentId === documentId &&
    Number.isSafeInteger(page.head) &&
    page.head > 0 &&
    typeof page.source?.kind === 'string' &&
    Array.isArray(page.versions) &&
    page.versions.every(
      (row) =>
        row?.documentId === documentId &&
        row.teamId == null &&
        Number.isSafeInteger(row.version) &&
        row.version > 0,
    )
  )
}
