import { hash } from 'fast-sha256'

export function contentDigest(bytes: Uint8Array) {
  return Array.from(hash(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
}
