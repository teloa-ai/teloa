import { z } from 'zod'
import { assignProjectTask } from '../projects/index.ts'
import { saveEmployeeProfile } from '../teams/employee-profiles.ts'
import { environmentPath } from './environments.ts'
import { ownerConversationTitle } from './conversation-directory.ts'

// A lost create receipt is recovered in the originating browser tab. Only projectOptions goes to the platform.
export const projectDialoguePreparation = z.strictObject({
  requestId: z.uuid(),
  employeeId: z.uuid(),
  teamId: z.uuid(),
  title: ownerConversationTitle,
  description: z.string().min(1).max(8000),
  includeMemory: z.boolean(),
  memberLabel: z.string(),
})
export type ProjectDialoguePreparation = z.infer<typeof projectDialoguePreparation>

export const openEmployeeDialogue = z
  .strictObject({
    requestId: z.uuid(),
    projectId: z.uuid().optional(),
    mode: z.enum(['recent', 'new']).default('recent'),
    projectOptions: z
      .strictObject({ title: ownerConversationTitle, includeMemory: z.boolean() })
      .optional(),
  })
  .refine((input) => !input.projectOptions || (!!input.projectId && input.mode === 'new'))
export type OpenEmployeeDialogue = z.infer<typeof openEmployeeDialogue>
export const dialogueEmployee = z.object({
  id: z.uuid(),
  name: z.string(),
  avatarKey: saveEmployeeProfile.shape.avatarKey,
  available: z.boolean(),
  teamId: z.uuid(),
  projectId: z.uuid().nullable(),
  projectTitle: z.string().nullable(),
})
export type DialogueEmployee = z.infer<typeof dialogueEmployee>

export const assignDialogueTask = assignProjectTask
  .pick({
    requestId: true,
    title: true,
    goal: true,
    criteria: true,
    budget: true,
  })
  .extend({
    place: z
      .strictObject({
        revision: z.int().nonnegative(),
        environmentId: z.uuid(),
        directory: environmentPath,
      })
      .optional(),
  })
export type AssignDialogueTask = z.infer<typeof assignDialogueTask>

export const assignDialogueTaskBatch = assignDialogueTask.omit({ place: true }).extend({
  expectedRevision: z.int().nonnegative(),
  teamId: z.uuid(),
  employeeIds: z
    .array(z.uuid())
    .min(2)
    .max(20)
    .refine((ids) => new Set(ids).size === ids.length),
})
export type AssignDialogueTaskBatch = z.infer<typeof assignDialogueTaskBatch>
export interface DialogueTaskBatchTargets {
  conversationId: string
  messageId: string
  teamId: string
  revision: number
  employees: { id: string; name: string }[]
}
export interface DialogueTaskBatchReceipt {
  requestId: string
  conversationId: string
  messageId: string
  teamId: string
  tasks: { employeeId: string; taskId: string }[]
}

export interface DialogueTaskLink {
  id: string
  teamId: string
  title: string
  state: string
}

export interface DialogueTaskCard extends Pick<
  import('../records/directory.ts').TaskDirectoryRow,
  | 'id'
  | 'teamId'
  | 'teamName'
  | 'employeeName'
  | 'ownerHandles'
  | 'title'
  | 'state'
  | 'goal'
  | 'createdAt'
> {
  messageId: string
  quotaWait?: import('../records/turns.ts').WorkQuotaWait
  latestReport?: Pick<import('../records/delivery.ts').ReportHeader, 'id' | 'version' | 'status'>
  /** Present only for a confirmed assignment. Tool approval tasks have their own controls. */
  assignmentAction?:
    { kind: 'pause' | 'resume' | 'none' } | { kind: 'reconcile'; executionId: string }
}
export interface DialogueTaskCardPage {
  conversationId: string
  items: DialogueTaskCard[]
  next: string | null
}
const cardPosition = z.tuple([z.uuid(), z.uuid()])
export function parseDialogueCardCursor(cursor: string) {
  const position = cardPosition.safeParse(cursor.split('.'))
  return position.success ? position.data : null
}
export { parseDialogueCardCursor as parseTaskCardCursor }
