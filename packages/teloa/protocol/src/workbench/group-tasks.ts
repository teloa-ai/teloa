import { z } from 'zod'
import { assignProjectTask } from '../projects/index.ts'
import type { TaskDirectoryRow } from '../records/directory.ts'
import type { DialogueTaskLink } from './employee-dialogues.ts'
import type { GroupParticipant } from './groups.ts'

/** The revision belongs to the source group. The employee determines the receiving team. */
export const assignGroupTask = assignProjectTask
export type AssignGroupTask = import('zod').infer<typeof assignGroupTask>

export const assignGroupTasks = assignGroupTask
  .omit({ employeeId: true, milestoneId: true })
  .extend({
    teamId: z.uuid(),
    employeeIds: z
      .array(z.uuid())
      .min(2)
      .max(20)
      .refine((ids) => new Set(ids).size === ids.length),
  })
export type AssignGroupTasks = z.infer<typeof assignGroupTasks>

export interface GroupTaskBatchReceipt {
  requestId: string
  groupId: string
  messageId: string
  teamId: string
  tasks: { employeeId: string; taskId: string }[]
}

export interface GroupMessageTasks {
  revision: number
  candidates: (GroupParticipant & { isTeamCoordinator?: true })[]
  tasks: (Omit<DialogueTaskLink, 'state'> & {
    state: TaskDirectoryRow['state']
    employeeName: string | null
  })[]
  next: string | null
}
