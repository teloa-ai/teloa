import { z } from 'zod'
import { assignProjectTask } from '../projects/index.ts'
import { environmentPath } from './environments.ts'

export const openEmployeeDialogue = z.strictObject({
  requestId: z.uuid(),
  projectId: z.uuid().optional(),
  mode: z.enum(['recent', 'new']).default('recent'),
})
export type OpenEmployeeDialogue = z.infer<typeof openEmployeeDialogue>
export interface DialogueEmployee {
  id: string
  name: string
  avatarKey: import('../teams/employee-avatars.ts').RoleAvatarKey | null
  available: boolean
  teamId: string
  projectId: string | null
  projectTitle: string | null
}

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
export interface DialogueTaskLink {
  id: string
  teamId: string
  title: string
  state: string
}

export interface DialogueTaskCard extends Pick<
  import('../records/directory.ts').TaskDirectoryRow,
  'id' | 'teamId' | 'teamName' | 'title' | 'state' | 'goal' | 'createdAt'
> {
  messageId: string
}
export interface DialogueTaskCardPage {
  conversationId: string
  items: DialogueTaskCard[]
  next: string | null
}
const cardPosition = z.tuple([z.uuid(), z.uuid()])
export function parseTaskCardCursor(cursor: string) {
  const position = cardPosition.safeParse(cursor.split('.'))
  return position.success ? position.data : null
}
