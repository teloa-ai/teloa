import { z } from 'zod'
import { scopedKey, scopedPublicKey, sealScopedInput, openScopedInput } from './scoped-input.ts'
import { dataSourceMapping } from '../teams/definitions.ts'
export const collectionCapability = 'source-collection'
export const listenerCollectionCapability = 'listener-source-collection-v1'
export const collectionPageBytes = 4 * 1024 * 1024
export const collectionNotice = z.strictObject({
  type: z.literal('collectSource'),
  jobId: z.uuid(),
  token: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
})
export type CollectionNotice = z.infer<typeof collectionNotice>
export const collectionPublicKey = scopedPublicKey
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
export const collectionInputPath = (job: string) => '/node/collections/' + job + '/input'
export const collectionResultPath = (job: string, ticket: string) =>
  '/node/collections/' + job + '/results/' + ticket
export const collectionInputRequest = collectionNotice.extend({
  type: z.literal('collectionInputRequest'),
  ticket: z.uuid(),
  recipient: scopedPublicKey,
  proof: z.string().regex(/^[A-Za-z0-9_-]{86}$/u),
})
export type CollectionInputRequest = z.infer<typeof collectionInputRequest>
export const collectionResultReceived = z.strictObject({
  type: z.literal('collectionResultReceived'),
  jobId: z.uuid(),
  ticket: z.uuid(),
})
export const collectionResultReady = collectionResultReceived.extend({
  type: z.literal('collectionResultReady'),
  ...collectionFile.shape,
  proof: z.string().regex(/^[A-Za-z0-9_-]{86}$/u),
})
export type CollectionResultReady = z.infer<typeof collectionResultReady>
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
export const collectionKey = scopedKey
export const sealCollectionInput = (key: z.infer<typeof scopedPublicKey>, input: CollectionInput) =>
  sealScopedInput(key, collectionInput, input)
export const openCollectionInput = (
  key: Awaited<ReturnType<typeof scopedKey>>['privateKey'],
  sealed: string,
) => openScopedInput(key, collectionInput, sealed)
