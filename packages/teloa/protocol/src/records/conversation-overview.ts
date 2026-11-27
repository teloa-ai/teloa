import type { ReportHeader } from './delivery.ts'
import type { TaskDirectoryRow } from './directory.ts'

export type ConversationOverviewTask = Pick<
  TaskDirectoryRow,
  'id' | 'teamId' | 'teamName' | 'title' | 'state' | 'planId'
>

export interface ConversationOverviewReport extends Pick<
  ReportHeader,
  'id' | 'title' | 'version' | 'status' | 'createdAt'
> {
  teamId: string
  taskId: string
  direct: boolean
}

export interface ConversationTaskInspection {
  conversationId: string
  task: TaskDirectoryRow
  edition: Pick<ReportHeader, 'id' | 'version'> | null
}
