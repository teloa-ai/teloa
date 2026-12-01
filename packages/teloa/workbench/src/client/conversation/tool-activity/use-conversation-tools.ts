import { useMemo, useState } from 'react'
import {
  conversationToolCall,
  type ConversationToolPage,
  type ConversationToolCall,
  type VisibleMessage,
} from '@teloa/protocol'
import { useConversationPages } from '../use-conversation-pages.ts'

function readGroups(messages: VisibleMessage[], pages: ConversationToolPage[]) {
  const inputs = new Map(
    messages
      .filter((message) => message.role === 'user')
      .map((message) => [message.id, message.executionId]),
  )
  const byMessage = new Map<string, Map<number, ConversationToolCall['call'][]>>()
  const positions = new Map<string, Map<number, number>>()
  for (const page of pages)
    for (const raw of page.items) {
      const entry = conversationToolCall.safeParse(raw)
      if (!entry.success) return null
      const { messageId, executionId, call } = entry.data
      if (inputs.get(messageId) !== executionId) return null
      const seen = positions.get(executionId) ?? new Map<number, number>()
      if (
        call.id !== seen.size + 1 ||
        (call.group !== call.id && seen.get(call.group) !== call.group) ||
        (call.parent !== undefined && seen.get(call.parent) !== call.group)
      )
        return null
      positions.set(executionId, seen)
      seen.set(call.id, call.group)
      const groups = byMessage.get(messageId) ?? new Map<number, ConversationToolCall['call'][]>()
      byMessage.set(messageId, groups)
      const calls = groups.get(call.group) ?? []
      groups.set(call.group, calls)
      calls.push(call)
    }
  return byMessage
}

function useToolRange(
  conversation: string | undefined,
  inputs: VisibleMessage[],
  session: string,
  revision: number,
  includeProjectReceipts: boolean,
) {
  const path = inputs.length
    ? 'tool-activity?' +
      new URLSearchParams({
        from: inputs[0]!.cursor,
        through: inputs.at(-1)!.cursor,
        ...(includeProjectReceipts && { projectReceipts: '1' }),
      })
    : null
  const [attempt, retry] = useState(0)
  const read = useConversationPages<ConversationToolPage>(
    conversation,
    path,
    session,
    revision + attempt,
  )
  const groups = useMemo(() => read.pages && readGroups(inputs, read.pages), [inputs, read.pages])
  return {
    groups,
    current: read.current,
    failed: read.failed || groups === null,
    retry: () => retry((value) => value + 1),
  }
}

export function useConversationTools(
  conversation: string | undefined,
  messages: VisibleMessage[],
  session: string,
  latestExecution: string | undefined,
  revision: { history: number; latest: number },
  includeProjectReceipts: boolean,
) {
  const inputs = useMemo(() => {
    const history: VisibleMessage[] = [],
      latest: VisibleMessage[] = []
    for (const item of messages) {
      if (item.role !== 'user' || !item.executionId) continue
      if (item.executionId === latestExecution) latest.push(item)
      else history.push(item)
    }
    return { history, latest }
  }, [messages, latestExecution])
  const history = useToolRange(
    conversation,
    inputs.history,
    session,
    revision.history,
    includeProjectReceipts,
  )
  const latest = useToolRange(
    conversation,
    inputs.latest,
    session,
    revision.latest,
    includeProjectReceipts,
  )
  return {
    forMessage: (item: VisibleMessage) => (item.executionId === latestExecution ? latest : history),
    failed: history.failed || latest.failed,
    retry: () => {
      if (history.failed) history.retry()
      if (latest.failed) latest.retry()
    },
  }
}
