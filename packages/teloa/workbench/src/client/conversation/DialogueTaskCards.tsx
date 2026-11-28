import { useMemo, useState } from 'react'
import {
  type DialogueTaskCard,
  type DialogueTaskCardPage,
  type VisibleMessage,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { directoryLink } from '../work/directory-route.ts'
import { taskStateLabel } from '../work/TaskList.tsx'
import { QuotaWaitNotice } from '../work/QuotaWaitNotice.tsx'
import { dialogueCardCursorAdvances, useConversationPages } from './use-conversation-pages.ts'
import { AssignmentReportResult } from './AssignmentReportResult.tsx'
import { ConversationObjectCard } from './ConversationObjectCard.tsx'

export function useDialogueTaskCards(
  conversation: string | undefined,
  messages: VisibleMessage[],
  session: string,
  revision: number,
  wholeConversation: boolean,
) {
  const [attempt, setAttempt] = useState(0)
  const from = messages[0]?.cursor,
    through = messages.at(-1)?.cursor
  const query = wholeConversation
    ? 'scope=conversation'
    : from && through && new URLSearchParams({ from, through }).toString()
  const read = useConversationPages<DialogueTaskCardPage>(
    conversation,
    from && query ? 'task-cards?' + query : null,
    session,
    revision + attempt,
    dialogueCardCursorAdvances,
    wholeConversation ? 'all' : 'range',
  )
  const byMessage = useMemo(() => {
    const receipts = new Map<string, Map<string, DialogueTaskCard>>()
    for (const page of read.pages ?? []) {
      for (const card of page.items) {
        let tasks = receipts.get(card.messageId)
        if (!tasks) {
          tasks = new Map()
          receipts.set(card.messageId, tasks)
        }
        tasks.set(card.id, card)
      }
    }
    const byMessage = new Map<string, DialogueTaskCard[]>()
    for (const [messageId, tasks] of receipts) {
      const cards = [...tasks.values()].sort(
        (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
      )
      byMessage.set(messageId, cards)
    }
    return byMessage
  }, [read.pages])
  return { byMessage, failed: read.failed, refresh: () => setAttempt((n) => n + 1) }
}
export function DialogueTaskCardView({ card }: { card: DialogueTaskCard }) {
  const { t } = useI18n()
  return (
    <ConversationObjectCard
      id={card.id}
      label={t('navigation.tasks') + ' · ' + card.title}
      title={card.title}
      subtitle={card.goal ?? card.teamName}
      state={taskStateLabel(card.state, t)}
      open={() => {
        location.hash = directoryLink('tasks', { team: card.teamId, item: card.id })
      }}
    >
      {card.quotaWait && <QuotaWaitNotice {...card.quotaWait} />}
      {card.latestReport && <AssignmentReportResult card={card} edition={card.latestReport} />}
    </ConversationObjectCard>
  )
}
