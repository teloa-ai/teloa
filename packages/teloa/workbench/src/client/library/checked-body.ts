import type { MaterialVersion } from '@teloa/protocol'
import { contentDigest } from '../content-digest.ts'
export function checkedBody(value: Pick<MaterialVersion, 'bytes' | 'digest'> & { body: string }) {
  const bytes = new TextEncoder().encode(value.body)
  return bytes.length === value.bytes && contentDigest(bytes) === value.digest
}
