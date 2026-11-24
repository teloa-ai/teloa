import { z } from 'zod'
import { isRoleAvatarKey, type RoleAvatarKey } from './employee-avatars.ts'
import type { ResourceRef } from './definitions.ts'

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes('\0'))
const profileFields = z.strictObject({
  name: text(240),
  duties: text(32000),
  scope: text(32000),
  avatarKey: z.custom<RoleAvatarKey>(isRoleAvatarKey).nullable(),
})
export const saveEmployeeProfile = profileFields.extend({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
})
export type SaveEmployeeProfile = z.infer<typeof saveEmployeeProfile>
export type EmployeeProfileFields = z.infer<typeof profileFields>
export interface EmployeeProfile extends EmployeeProfileFields {
  employeeId: string
  teamId: string
  revision: number
  template: ResourceRef & { title: string }
}
export interface EmployeeProfileHistory {
  items: (EmployeeProfileFields & { revision: number; changedAt: string | null })[]
  nextBefore: number | null
}
