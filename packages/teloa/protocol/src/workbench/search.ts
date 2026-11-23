import { z } from 'zod'

export const workspaceSearchKinds = [
  'conversation',
  'group',
  'task',
  'plan',
  'role',
  'business',
  'knowledge',
  'capability',
  'market',
] as const
export type WorkspaceSearchKind = (typeof workspaceSearchKinds)[number]
export const workspaceSearchTabs = [
  'all',
  'conversation',
  'group',
  'task',
  'plan',
  'role',
  'business',
  'knowledge',
  'resource',
] as const
export type WorkspaceSearchTab = (typeof workspaceSearchTabs)[number]
const queryText = z
  .string()
  .trim()
  .max(240)
  .refine((text) => !text.includes('\0'))
export const workspaceSearchQuery = z.strictObject({
  q: queryText.default(''),
  category: z.enum(workspaceSearchTabs).default('all'),
  locale: z
    .string()
    .regex(/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/)
    .default('en'),
  limit: z.coerce.number().int().min(1).max(80).default(32),
  cursor: z.string().max(4096).optional(),
})
export type WorkspaceSearchQuery = z.infer<typeof workspaceSearchQuery>
export interface WorkspaceSearchObject {
  kind: WorkspaceSearchKind
  id: string
  title: string
  description: string
  teamId: string | null
  version: string | null
  source: string | null
  variant: string
}
export interface WorkspaceSearchPage {
  items: (WorkspaceSearchObject & { key: string })[]
  counts: Record<WorkspaceSearchKind, number>
  unavailable: ('market' | 'capability')[]
  next: string | null
}
