import { z } from 'zod'
export const briefingPreferences = z.strictObject({
  expectedRevision: z.int().nonnegative(),
  planId: z.uuid().nullable(),
  teamIds: z
    .array(z.uuid())
    .max(100)
    .refine((v) => new Set(v).size === v.length),
})
export type BriefingConfiguration = {
  planId: string | null
  teamIds: string[]
  revision: number
  plans: { id: string; name: string; schedule: string; timezone: string | null }[]
}
export type WorkbenchBriefing = {
  id: string
  taskId: string
  planId: string
  day: string
  body: string | null
  deliveryId: string | null
  status: string
  reason: string | null
}
