import { useMemo, useState } from 'react'
import {
  dialogueProjectReceiptCard,
  type DialogueEmployee,
  type DialogueProjectReceiptCard,
  type DialogueProjectReceiptPage,
  type VisibleMessage,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { projectMilestoneLink, projectReviewLink } from '../projects/route.ts'
import { ConversationObjectCard } from './ConversationObjectCard.tsx'
import { dialogueCardCursorAdvances, useConversationPages } from './use-conversation-pages.ts'

export function useDialogueProjectCards(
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
      ? 'project-receipts?' + new URLSearchParams({ from, through, toolPositions: '1' })
      : null
  const read = useConversationPages<DialogueProjectReceiptPage>(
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
    const byMessage = new Map<string, Map<string, DialogueProjectReceiptCard>>()
    const byExecution = new Map<string, Map<number, DialogueProjectReceiptCard>>()
    for (const page of read.pages ?? []) {
      for (const item of page.items) {
        const checked = dialogueProjectReceiptCard.safeParse(item)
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
        perReply.set(card.kind + ':' + card.id, card)
        byMessage.set(card.messageId, perReply)
        if (typeof card.toolPosition === 'number') {
          const tools =
            byExecution.get(card.executionId) ?? new Map<number, DialogueProjectReceiptCard>()
          const existing = tools.get(card.toolPosition)
          if (existing && (existing.id !== card.id || existing.kind !== card.kind)) return null
          tools.set(card.toolPosition, card)
          byExecution.set(card.executionId, tools)
        }
      }
    }
    return { byMessage, byExecution }
  }, [conversation, employee, messages, read.pages])
  const current = read.current && !read.failed && !!cards
  return {
    byMessage: cards?.byMessage,
    byExecution: current ? cards?.byExecution : undefined,
    current,
    failed: read.failed || !cards,
    retry: () => retry((n) => n + 1),
  }
}

export function DialogueProjectCard({ card }: { card: DialogueProjectReceiptCard }) {
  const { t, number } = useI18n()
  const kind = t(
    {
      milestone: 'project.milestones.deliveries',
      adjustment: 'project.adjustment.title',
      retrospective: 'project.retrospective.title',
    }[card.kind],
  )
  const version = card.kind === 'adjustment' ? '' : 'v' + number(card.version)
  const title =
    card.kind === 'retrospective' ? kind : card.kind === 'milestone' ? card.title : card.reason
  const state =
    card.kind === 'milestone'
      ? t('delivery.' + card.status)
      : card.kind === 'adjustment'
        ? t(
            {
              proposed: 'delivery.submitted',
              adopted: 'project.adjustment.adopted',
              returned: 'delivery.returned',
            }[card.status],
          )
        : ''
  return (
    <ConversationObjectCard
      id={card.id}
      label={card.kind === 'retrospective' ? kind + ' · ' + version : kind + ' · ' + title}
      title={title}
      subtitle={
        card.kind === 'retrospective' ? version : [kind, version].filter(Boolean).join(' · ')
      }
      state={state}
      open={() => {
        location.hash =
          card.kind === 'milestone'
            ? projectMilestoneLink(card.projectId, card.id)
            : projectReviewLink(card.id)
      }}
    />
  )
}
