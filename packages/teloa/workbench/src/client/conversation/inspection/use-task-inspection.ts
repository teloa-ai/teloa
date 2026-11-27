import { useState } from 'react'
import type { ConversationOverviewTask, ConversationTaskInspection } from '@teloa/protocol'
import { useBusinessRead } from '../../business/read.tsx'

export type TaskTabTarget = Pick<ConversationOverviewTask, 'id' | 'teamId'>

export function useTaskInspection(
  conversation: string,
  target: TaskTabTarget | undefined,
  revision: number,
) {
  const [attempt, setAttempt] = useState(0)
  const path = target ? '/conversations/' + conversation + '/overview/tasks/' + target.id : null
  const read = useBusinessRead<ConversationTaskInspection>(path, revision + attempt, true)
  const view =
    target &&
    read.data?.conversationId === conversation &&
    read.data.task?.id === target.id &&
    read.data.task.teamId === target.teamId
      ? read.data
      : undefined
  return {
    view,
    failed: !!read.error || (!!read.data && !view),
    refresh: () => setAttempt((n) => n + 1),
    revision: revision + attempt,
  }
}
