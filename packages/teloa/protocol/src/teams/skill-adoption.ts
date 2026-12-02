import { z } from 'zod'

export const detachTeamSkill = z.strictObject({ requestId: z.uuid(), versionId: z.uuid() })
export interface DetachTeamSkillReceipt {
  requestId: string
  teamId: string
  resourceId: string
  versionId: string
  detachedAt: string
}
