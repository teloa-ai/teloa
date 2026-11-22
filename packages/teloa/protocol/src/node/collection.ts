import { z } from 'zod'
import { CompactEncrypt, compactDecrypt, importJWK, generateKeyPair, exportJWK } from 'jose'
import { dataSourceMapping } from '../teams/definitions.ts'
export const collectionCapability = 'source-collection'
export const collectionPageBytes = 4 * 1024 * 1024
export const collectionNotice = z.strictObject({
  type: z.literal('collectSource'),
  jobId: z.uuid(),
  token: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
})
export type CollectionNotice = z.infer<typeof collectionNotice>
const coordinate = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
export const collectionPublicKey = z.strictObject({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: coordinate,
  y: coordinate,
})
export const collectionInput = z.strictObject({
  jobId: z.uuid(),
  nodeId: z.uuid(),
  teamId: z.uuid(),
  sourceId: z.uuid(),
  ruleId: z.uuid(),
  expiresAt: z.iso.datetime(),
  endpoint: z.url().refine((v) => {
    const u = new URL(v)
    return (
      ['http:', 'https:'].includes(u.protocol) && !u.password && !u.username && !u.search && !u.hash
    )
  }),
  cursor: z.string().max(8192).nullable(),
  mapping: dataSourceMapping,
  authentication: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('none') }),
    z.strictObject({
      kind: z.literal('environment'),
      variable: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,95}$/),
    }),
    z.strictObject({ kind: z.literal('bearer'), value: z.string().min(1).max(65536) }),
  ]),
})
export type CollectionInput = z.infer<typeof collectionInput>
export const collectionFile = z.strictObject({
  bytes: z.int().positive().max(collectionPageBytes),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
})
export const collectionFailures = z.enum([
  'source_unreachable',
  'source_unavailable',
  'source_interrupted',
  'source_access_denied',
  'source_rate_limited',
  'source_page_too_large',
  'invalid_source_response',
  'source_cursor_did_not_advance',
  'invalid_external_record_id',
  'invalid_withdrawal_marker',
  'source_checkpoint_missing',
  'invalid_mapped_source_data',
  'runtime_credential_missing',
  'source_configuration_unavailable',
])
const alg = 'ECDH-ES',
  enc = 'A256GCM'
export async function collectionKey() {
  const keys = await generateKeyPair(alg, { crv: 'P-256', extractable: true })
  const { kty, crv, x, y } = await exportJWK(keys.publicKey)
  return { publicKey: collectionPublicKey.parse({ kty, crv, x, y }), privateKey: keys.privateKey }
}
export async function sealCollectionInput(
  key: z.infer<typeof collectionPublicKey>,
  input: CollectionInput,
) {
  return new CompactEncrypt(new TextEncoder().encode(JSON.stringify(collectionInput.parse(input))))
    .setProtectedHeader({ alg, enc })
    .encrypt(await importJWK(key, alg))
}
export async function openCollectionInput(
  privateKey: Awaited<ReturnType<typeof collectionKey>>['privateKey'],
  sealed: string,
) {
  const value = await compactDecrypt(sealed, privateKey, {
    keyManagementAlgorithms: [alg],
    contentEncryptionAlgorithms: [enc],
  })
  return collectionInput.parse(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(value.plaintext)),
  )
}
