import type { MaterialVersion } from '@teloa/protocol'
import { hash } from 'fast-sha256'
export function checkedBody(value: Pick<MaterialVersion, 'bytes' | 'digest'> & { body: string }) {
  const bytes = new TextEncoder().encode(value.body)
  return (
    bytes.length === value.bytes &&
    Array.from(hash(bytes), (b) => b.toString(16).padStart(2, '0')).join('') === value.digest
  )
}
