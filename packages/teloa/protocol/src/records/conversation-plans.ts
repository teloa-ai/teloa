import type { PlanDirectoryRow } from './directory.ts'

export interface DialoguePlanCard extends Pick<
  PlanDirectoryRow,
  | 'id'
  | 'teamId'
  | 'teamName'
  | 'title'
  | 'trigger'
  | 'schedule'
  | 'timezone'
  | 'state'
  | 'employeeName'
  | 'archivedAt'
> {
  messageId: string
  teamArchived: boolean
  backgroundPaused: boolean
}

export interface DialoguePlanPage {
  conversationId: string
  items: DialoguePlanCard[]
  next: string | null
}
