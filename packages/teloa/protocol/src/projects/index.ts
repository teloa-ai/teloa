export * from './materials.ts'
export * from './milestone-deliveries.ts'
export * from './dialogue-receipts.ts'
export * from './adjustments.ts'
export * from './retrospectives.ts'
import { z } from 'zod'
import { retrospectiveAdoption } from './retrospectives.ts'
import { assignmentBudget } from '../records/turns.ts'
import type { GroupParticipant } from '../workbench/groups.ts'

export const projectStates = ['planning', 'running', 'review', 'completed', 'archived'] as const
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !s.includes('\0'))
export const projectDefinition = z
  .strictObject({
    title: text(160).refine(Boolean),
    goal: text(8000).refine(Boolean),
    scope: text(4000).default(''),
    outOfScope: text(4000).optional(),
    acceptance: text(4000).default(''),
    dueDate: z.iso.date().nullable().default(null),
    employeeIds: z
      .array(z.uuid())
      .max(200)
      .refine((ids) => new Set(ids).size === ids.length),
    leaderId: z.uuid().nullable().default(null),
  })
  .refine((p) => p.leaderId === null || p.employeeIds.includes(p.leaderId))
export const projectConversationOrigin = z.strictObject({
  conversationId: z.uuid(),
  messageId: z.uuid(),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
})
export type ProjectConversationOrigin = z.infer<typeof projectConversationOrigin>
export const createProject = z.strictObject({
  requestId: z.uuid(),
  fields: projectDefinition,
  origin: projectConversationOrigin.optional(),
})

export function readProjectProposal(body: string) {
  const blocks = [...body.matchAll(/^```teloa-project\s*\r?\n([\s\S]*?)\r?\n```[ \t]*$/gmu)]
  if (blocks.length !== 1 || blocks[0]![1]!.length > 64000) return
  try {
    const value = JSON.parse(blocks[0]![1]!)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return
    return projectDefinition.safeParse({ employeeIds: [], ...value }).data
  } catch {
    return
  }
}

export const projectConversationReceipt = z.strictObject({
  projectId: z.uuid(),
  messageId: z.uuid(),
  title: text(160).refine(Boolean),
})
export type ProjectConversationReceipt = z.infer<typeof projectConversationReceipt>
export const editProjectBackground = z.strictObject({
  requestId: z.uuid(),
  expectedVersion: z.int().nonnegative(),
  body: text(16000),
})
export interface ProjectBackground {
  projectId: string
  version: number
  body: string
}
export const savedProject = z.strictObject({ id: z.uuid(), revision: z.int().nonnegative() })
export const projectCommandReceipt = savedProject.extend({
  requestId: z.uuid(),
  digest: z.hex().length(64),
  deliveryId: z.uuid().optional(),
  version: z.int().positive().optional(),
  adjustmentId: z.uuid().optional(),
  retrospectiveId: z.uuid().optional(),
  adoption: retrospectiveAdoption.optional(),
})
export const changeProject = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  change: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('settings'), fields: projectDefinition }),
    z.strictObject({
      kind: z.literal('state'),
      action: z.enum(['start', 'archive', 'restore']),
      reason: text(2000).refine(Boolean),
    }),
  ]),
})
export const assignProjectTask = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  employeeId: z.uuid(),
  milestoneId: z.uuid().optional(),
  title: text(160).refine(Boolean),
  goal: text(8000).refine(Boolean),
  criteria: text(4000).refine(Boolean),
  budget: assignmentBudget.optional(),
})
export const updateProjectConversationLink = z.strictObject({
  requestId: z.uuid(),
  conversationId: z.uuid(),
  linked: z.boolean(),
})
export interface ProjectConversationLink {
  conversationId: string
  title: string | null
  archived: boolean
}
export const updateProjectGroupLink = updateProjectConversationLink
  .omit({ conversationId: true })
  .extend({ groupId: z.uuid() })
export interface ProjectGroupLink {
  id: string
  name: string
}
export interface GroupProjectLink {
  id: string
  title: string
  state: (typeof projectStates)[number]
}
export const confirmProjectMilestones = z
  .strictObject({
    requestId: z.uuid(),
    expectedRevision: z.int().nonnegative(),
    milestones: z
      .array(
        z.strictObject({
          title: text(160).refine(Boolean),
          acceptance: text(4000).refine(Boolean),
          taskIds: z.array(z.uuid()).max(200).default([]),
        }),
      )
      .min(1)
      .max(50),
  })
  .refine(({ milestones }) => {
    const ids = milestones.flatMap((milestone) => milestone.taskIds)
    return ids.length === new Set(ids).size
  })
export type ConfirmProjectMilestones = z.infer<typeof confirmProjectMilestones>
export interface ProjectMilestonePlan {
  projectId: string
  revision: number
  canArrange: boolean
  milestones: {
    id: string
    title: string
    acceptance: string
    implicit: boolean
    final: boolean
    taskIds: string[]
  }[]
  unassignedTaskIds: string[]
}
export type AssignProjectTask = z.infer<typeof assignProjectTask>
export interface ProjectTaskReceipt {
  requestId: string
  taskId: string
  teamId: string
  projectId: string
}
export const projectDirectoryQuery = z.strictObject({
  team: z.uuid().optional(),
  archived: z.enum(['yes', 'no', 'all']).optional(),
  state: z.enum(projectStates).optional(),
  q: text(240).default(''),
  cursor: z.uuid().optional(),
})
export type ProjectFields = z.infer<typeof projectDefinition>
export type CreateProject = z.infer<typeof createProject>
export type ChangeProject = z.infer<typeof changeProject>
export type ProjectDirectoryQuery = z.infer<typeof projectDirectoryQuery>
export type ProjectState = (typeof projectStates)[number]
export interface ProjectMember extends GroupParticipant {
  isTeamCoordinator?: true
  status: 'active' | 'paused' | 'retired'
  teamArchived: boolean
  canReceiveWork: boolean
}
export interface ProjectRosterMember extends ProjectMember {
  membership: 'current' | 'removed'
  canRejoin: boolean
}
export interface ProjectSummary {
  id: string
  title: string
  goal: string
  scope: string
  outOfScope: string
  acceptance: string
  dueDate: string | null
  state: ProjectState
  leaderId: string | null
  needsLeader: boolean
  revision: number
  createdAt: string
  updatedAt: string
}
export interface ProjectDetail extends ProjectSummary {
  members: ProjectMember[]
  progress: ProjectTaskProgress
  outputs: { reports: number; availableCopies: number; withdrawnCopies: number }
}
export interface ProjectTaskProgress {
  completed: number
  total: number
  attention: number
}
export interface ProjectDirectory {
  items: (ProjectSummary & {
    teams: { id: string; name: string }[]
    progress: ProjectTaskProgress
  })[]
  next: string | null
  total: number
}
