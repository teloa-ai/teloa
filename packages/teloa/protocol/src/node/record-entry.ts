import { z } from 'zod'
import { localRecordWrite } from '../records/local-writes.ts'
import { recordFields } from '../teams/definitions.ts'
import { scopedPublicKey } from './scoped-input.ts'

export const recordEntryCapability = 'scoped-record-entry-v1'
export const recordEntryCall = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('types'), after: z.uuid().optional() }),
  z.strictObject({
    kind: z.literal('enter'),
    recordTypeId: z.uuid(),
    definitionVersionId: z.uuid(),
    entryKey: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,95}$/),
    fields: localRecordWrite.shape.fields,
  }),
])
export const recordEntryResult = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('types'),
    items: z
      .array(
        z.strictObject({
          id: z.uuid(),
          versionId: z.uuid(),
          title: z.string(),
          fields: recordFields,
        }),
      )
      .max(4),
    next: z.uuid().nullable(),
  }),
  z.strictObject({
    kind: z.literal('saved'),
    recordId: z.uuid(),
    recordVersionId: z.uuid(),
    factId: z.uuid(),
    version: z.int().positive(),
  }),
])
export const signedRecordEntry = z.strictObject({ key: scopedPublicKey, call: recordEntryCall })
export type RecordEntryCall = z.infer<typeof recordEntryCall>
export type RecordEntryResult = z.infer<typeof recordEntryResult>
