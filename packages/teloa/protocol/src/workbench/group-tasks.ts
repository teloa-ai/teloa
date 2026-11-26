import { assignProjectTask } from '../projects/index.ts'
import type { DialogueTaskLink } from './employee-dialogues.ts'
import type { GroupParticipant } from './groups.ts'

/** The revision belongs to the source group. The employee determines the receiving team. */
export const assignGroupTask = assignProjectTask
export type AssignGroupTask = import('zod').infer<typeof assignGroupTask>

export interface GroupMessageTasks {
  revision: number
  candidates: (GroupParticipant & { isTeamCoordinator?: true })[]
  tasks: DialogueTaskLink[]
  next: string | null
}
