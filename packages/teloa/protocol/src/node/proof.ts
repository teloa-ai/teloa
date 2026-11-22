import { createPublicKey, randomBytes, sign, verify, type KeyObject } from 'node:crypto'
import { ControlError, type Binding, type Hello, type Challenge, publicKeyText } from './wire.ts'

export function publicIdentity(key: KeyObject): string {
  const result = (key.type === 'private' ? createPublicKey(key) : key).export({ format: 'jwk' })
  if (result.crv !== 'Ed25519' || !result.x) throw new Error('Expected an Ed25519 identity')
  return result.x
}
export function connectionNonce() {
  return randomBytes(32).toString('base64url')
}

type Negotiation = Pick<Challenge, 'binding' | 'nonce' | 'version' | 'capabilities'>
function transcript(role: 'platform' | 'node', h: Hello, c: Negotiation) {
  const b: Binding = c.binding
  // A fixed tuple signs both challenges, both offers and the exact ownership of this environment.
  return Buffer.from(
    JSON.stringify([
      'teloa/node-pairing/v1',
      role,
      b.platformId,
      b.userId,
      b.workspaceId,
      b.nodeId,
      b.environmentId,
      b.teamId,
      h.nodeId,
      h.nonce,
      h.versions,
      h.capabilities,
      c.nonce,
      c.version,
      c.capabilities,
    ]),
  )
}
export function signHandshake(
  key: KeyObject,
  role: 'platform' | 'node',
  hello: Hello,
  negotiation: Negotiation,
) {
  return sign(null, transcript(role, hello, negotiation), key).toString('base64url')
}
export function verifyHandshake(
  key: string,
  role: 'platform' | 'node',
  hello: Hello,
  negotiation: Negotiation,
  proof: string,
) {
  const publicKey = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: publicKeyText.parse(key) },
    format: 'jwk',
  })
  if (
    !verify(null, transcript(role, hello, negotiation), publicKey, Buffer.from(proof, 'base64url'))
  )
    throw new ControlError('pairing_proof_rejected')
}
