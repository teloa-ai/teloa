import { z } from 'zod'
import { displayLanguages } from './display.ts'

export const rosterSort = z.enum(['name', 'duty'])
export type RosterSort = z.infer<typeof rosterSort>

export const rosterStatus = z.enum(['all', 'busy', 'paused'])
export type RosterStatus = z.infer<typeof rosterStatus>

export const teamDirectoryQuery = z
  .strictObject({
    view: z.enum(['teams', 'employees']).default('teams'),
    status: rosterStatus.default('all'),
    state: z.enum(['active', 'archived']).default('active'),
    q: z
      .string()
      .trim()
      .max(240)
      .refine((value) => !value.includes('\0'))
      .default(''),
    team: z.uuid().optional(),
    employee: z.uuid().optional(),
    sort: rosterSort.optional(),
    locale: z.enum(displayLanguages).optional(),
    hideRetired: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => value === 'true'),
    selected: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(40),
    cursor: z.string().max(2048).optional(),
  })
  .refine((input) => input.view === 'employees' || (input.status === 'all' && !input.employee))
  .refine((input) => !input.hideRetired || (input.view === 'employees' && !!input.team))
  .refine(
    (input) =>
      Boolean(input.sort) === Boolean(input.locale) && (!input.sort || input.view === 'employees'),
  )
  .refine((input) => !input.selected || !!input.hideRetired)
export type TeamDirectoryQuery = z.infer<typeof teamDirectoryQuery>
export interface DirectoryTeamCard {
  kind: 'team'
  id: string
  name: string
  isGeneral: boolean
  isExample: boolean
  archived: boolean
  employeeCount: number
  employees: {
    id: string
    name: string
    avatarKey: import('../teams/employee-avatars.ts').RoleAvatarKey | null
  }[]
  sources: number
  hasSourceDefinition: boolean
  activeWork: number
  attention: number
  plans: number
}
export interface DirectoryEmployeeCard {
  kind: 'employee'
  id: string
  name: string
  teamId: string
  teamName: string
  isExample: boolean
  status: string
  avatarKey: import('../teams/employee-avatars.ts').RoleAvatarKey | null
  duties: string
  task: { id: string; title: string } | null
}
