import { z } from 'zod'
import { CompactEncrypt, compactDecrypt, importJWK, generateKeyPair, exportJWK } from 'jose'

const coordinate = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
export const scopedPublicKey = z.strictObject({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: coordinate,
  y: coordinate,
})
const alg = 'ECDH-ES',
  enc = 'A256GCM'
export async function scopedKey() {
  const keys = await generateKeyPair(alg, { crv: 'P-256', extractable: true })
  const { kty, crv, x, y } = await exportJWK(keys.publicKey)
  return { publicKey: scopedPublicKey.parse({ kty, crv, x, y }), privateKey: keys.privateKey }
}
export async function sealScopedInput<T>(
  key: z.infer<typeof scopedPublicKey>,
  schema: z.ZodType<T>,
  input: T,
) {
  return new CompactEncrypt(new TextEncoder().encode(JSON.stringify(schema.parse(input))))
    .setProtectedHeader({ alg, enc })
    .encrypt(await importJWK(key, alg))
}
export async function openScopedInput<T>(
  key: Awaited<ReturnType<typeof scopedKey>>['privateKey'],
  schema: z.ZodType<T>,
  sealed: string,
) {
  const value = await compactDecrypt(sealed, key, {
    keyManagementAlgorithms: [alg],
    contentEncryptionAlgorithms: [enc],
  })
  return schema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(value.plaintext)))
}
