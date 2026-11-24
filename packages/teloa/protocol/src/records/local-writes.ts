import { z } from 'zod'
import { businessValue } from './facts.ts'

export const localRecordWrite = z.strictObject({
  requestId: z.uuid(),
  definitionVersionId: z.uuid(),
  target: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('create') }),
    z.strictObject({ kind: z.literal('revise'), recordId: z.uuid(), expectedVersionId: z.uuid() }),
  ]),
  fields: z.record(z.string().regex(/^[a-z][a-z0-9._-]{0,95}$/), businessValue),
})
export type LocalRecordWrite = z.infer<typeof localRecordWrite>
export type LocalRecordReceipt = {
  recordId: string
  recordVersionId: string
  factId: string
  version: number
}
