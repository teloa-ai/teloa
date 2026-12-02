import { z } from 'zod'

export const purgeTeamInput = z.strictObject({
  requestId: z.uuid(),
  lifecycleRevision: z.number().int().nonnegative(),
  proof: z.string().regex(/^[0-9a-f]{64}$/),
})
export const teamPurgeReceipt = z.strictObject({
  teamId: z.uuid(),
  requestId: z.uuid(),
  lifecycleRevision: z.number().int().nonnegative(),
  purgedAt: z.iso.datetime(),
})
export const teamPurgeReview = z.strictObject({
  teamId: z.uuid(),
  requestId: z.uuid(),
  receipt: teamPurgeReceipt.nullable(),
})

export type TeamPurgeInput = z.infer<typeof purgeTeamInput>
export type TeamPurgeReceipt = z.infer<typeof teamPurgeReceipt>
