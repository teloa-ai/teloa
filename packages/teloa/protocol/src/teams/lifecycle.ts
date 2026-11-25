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
export interface TeamLifecycleReview {
  teamId: string
  requestId: string
  receipt: (TeamLifecycle & { signature: string }) | null
  current: TeamLifecycle
}

export interface TeamResumePreview {
  teamId: string
  lifecycleRevision: number
  checkedAt: string
  backgroundPaused: boolean
  environment: 'unpaired' | 'offline' | 'online'
  employees: { active: number; paused: number }
  plans: { enabled: number; paused: number }
  schedules: { platform: number; node: number; waitingForNode: number; disabled: number }
  needsPreparation: { resourceId: string; title: string }[]
}
