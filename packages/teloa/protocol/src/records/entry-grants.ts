import { z } from 'zod'

export const changeEntryGrant = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  enabled: z.boolean(),
})
export type ChangeEntryGrant = z.infer<typeof changeEntryGrant>
export interface EntryGrant {
  id: string
  recordTypeId: string
  revision: number
  enabled: boolean
}
