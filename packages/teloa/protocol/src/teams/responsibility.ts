import { z } from 'zod'
import type { RoleAvatarKey } from './employee-avatars.ts'

const employeeSelection = z.strictObject({
  id: z.uuid(),
  profileRevision: z.int().nonnegative(),
  lifecycleRevision: z.int().nonnegative(),
})
export const setTeamResponsibility = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  employee: employeeSelection.nullable(),
})
export type SetTeamResponsibility = z.infer<typeof setTeamResponsibility>
export interface TeamResponsibilityMember extends z.infer<typeof employeeSelection> {
  name: string
  duties: string
  scope: string
  avatarKey: RoleAvatarKey | null
  status: 'active' | 'paused' | 'retiring' | 'retired'
}
export interface TeamResponsibilityChoice {
  revision: number
  employee: (z.infer<typeof employeeSelection> & { name: string }) | null
}
export interface TeamResponsibility {
  teamId: string
  current: TeamResponsibilityChoice
  members: TeamResponsibilityMember[]
}
export interface TeamResponsibilityReceipt {
  teamId: string
  requestId: string
  signature: string | null
  receipt: TeamResponsibilityChoice | null
  current: TeamResponsibilityChoice
}
