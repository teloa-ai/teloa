import { z } from 'zod'

export const changeTeamLifecycle = z.strictObject({
  requestId: z.uuid(),
  action: z.enum(['archive', 'restore']),
  expectedRevision: z.int().nonnegative(),
})
export type ChangeTeamLifecycle = z.infer<typeof changeTeamLifecycle>
export interface TeamLifecycle {
  archivedAt: string | null
  lifecycleRevision: number
}
