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

export const employeeActivityQuery = z
  .strictObject({
    section: z.enum(['tasks', 'running', 'reports', 'groups', 'invitations', 'coworkers', 'log']),
    q: z
      .string()
      .trim()
      .max(240)
      .refine((value) => !value.includes('\0'))
      .default(''),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().max(4096).optional(),
    from: z.iso.datetime().optional(),
    until: z.iso.datetime().optional(),
  })
  .refine(({ section, from, until }) => {
    if (section !== 'log') return !from && !until
    if (!from || !until) return false
    const span = Date.parse(until) - Date.parse(from)
    return span > 0 && span <= 26 * 60 * 60 * 1000
  })
export type EmployeeActivitySection = z.infer<typeof employeeActivityQuery>['section']
export type EmployeeActivityItem =
  | {
      kind: 'log'
      id: string
      title: string
      taskId: string
      event: 'ran' | 'submitted' | 'accepted' | 'returned'
      at: string
      version?: number
    }
  | {
      kind: 'task'
      id: string
      title: string
      state: import('../records/directory.ts').TaskDirectoryRow['state']
      ownerHandles: boolean
      updatedAt: string
    }
  | {
      kind: 'report'
      id: string
      title: string
      taskId: string
      version: number
      status: 'submitted' | 'accepted' | 'returned'
      createdAt: string
    }
  | { kind: 'group'; id: string; title: string; revision: number; coordinator: boolean }
  | {
      kind: 'employee'
      id: string
      title: string
      teamId: string
      teamName: string
      sharedTasks: number
    }
