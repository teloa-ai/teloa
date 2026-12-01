import { useMemo, useState } from 'react'
import {
  dialogueMilestoneDeliveryCard,
  type DialogueEmployee,
  type DialogueMilestoneDeliveryCard,
  type DialogueMilestoneDeliveryPage,
  type VisibleMessage,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { projectMilestoneLink } from '../projects/route.ts'
import { ConversationObjectCard } from './ConversationObjectCard.tsx'
import { dialogueCardCursorAdvances, useConversationPages } from './use-conversation-pages.ts'

export function useDialogueMilestoneCards(
  conversation: string | undefined,
  employee: DialogueEmployee | null | undefined,
  messages: VisibleMessage[],
  session: string,
  revision: number,
) {
  const [attempt, retry] = useState(0)
  const from = messages[0]?.cursor,
    through = messages.at(-1)?.cursor
  const path =
    employee?.projectId &&
    from &&
    through &&
    messages.some((m) => m.role === 'assistant' && m.executionId)
      ? 'milestone-deliveries?' + new URLSearchParams({ from, through })
      : null
  const read = useConversationPages<DialogueMilestoneDeliveryPage>(
    conversation,
    path,
    session,
    revision + attempt,
    dialogueCardCursorAdvances,
  )
  const cards = useMemo(() => {
    const replies = new Map(
      messages.filter((m) => m.role === 'assistant').map((m) => [m.id, m.executionId]),
    )
    const byMessage = new Map<string, Map<string, DialogueMilestoneDeliveryCard>>()
    for (const page of read.pages ?? []) {
      for (const item of page.items) {
        const checked = dialogueMilestoneDeliveryCard.safeParse(item)
        if (!checked.success) return null
        const card = checked.data
        if (
          card.conversationId !== conversation ||
          card.projectId !== employee?.projectId ||
          card.employeeId !== employee?.id ||
          replies.get(card.messageId) !== card.executionId
        )
          return null
        const perReply = byMessage.get(card.messageId) ?? new Map()
        perReply.set(card.id, card)
        byMessage.set(card.messageId, perReply)
      }
    }
    return byMessage
  }, [conversation, employee, messages, read.pages])
  return { cards, failed: read.failed || !cards, retry: () => retry((n) => n + 1) }
}

export function DialogueMilestoneCard({ card }: { card: DialogueMilestoneDeliveryCard }) {
  const { t, number } = useI18n()
  const kind = t('project.milestones.deliveries')
  return (
    <ConversationObjectCard
      id={card.id}
      label={kind + ' · ' + card.title}
      title={card.title}
      subtitle={kind + ' · v' + number(card.version)}
      state={t('delivery.' + card.status)}
      open={() => {
        location.hash = projectMilestoneLink(card.projectId, card.id)
      }}
    />
  )
}
