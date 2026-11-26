import { useMemo, useState } from 'react'
import { ChevronRight, Sparkles } from 'lucide-react'
import {
  parseTaskCardCursor,
  type DialogueTaskCard,
  type DialogueTaskCardPage,
  type VisibleMessage,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { directoryLink } from '../work/directory-route.ts'
import { taskStateLabel } from '../work/TaskList.tsx'
import { QuotaWaitNotice } from '../work/QuotaWaitNotice.tsx'
import { useConversationPages } from './use-conversation-pages.ts'
import css from './ConversationObjectCard.module.css'

function advances(next: string, after: string | null) {
  return !!parseTaskCardCursor(next) && (!after || next > after)
}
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
  const path =
    conversation && from && query ? '/conversations/' + conversation + '/task-cards?' + query : null
  const read = useConversationPages<DialogueTaskCardPage>(
    path,
    session,
    revision + attempt,
    advances,
    conversation ? conversation + (wholeConversation ? ':all' : ':range') : null,
  )
  const byMessage = useMemo(() => {
    const byMessage = new Map<string, DialogueTaskCard[]>()
    for (const page of read.pages ?? []) {
      if (page.conversationId !== conversation) return new Map<string, DialogueTaskCard[]>()
      for (const card of page.items) {
        const cards = byMessage.get(card.messageId) ?? []
        cards.push(card)
        byMessage.set(card.messageId, cards)
      }
    }
    for (const cards of byMessage.values())
      cards.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    return byMessage
  }, [read.pages, conversation])
  return { byMessage, failed: read.failed, refresh: () => setAttempt((n) => n + 1) }
}
export function DialogueTaskCardView({ card }: { card: DialogueTaskCard }) {
  const { t } = useI18n()
  return (
    <section
      className={css.card}
      aria-label={t('navigation.tasks') + ' · ' + card.title}
      data-object-id={card.id}
    >
      <button
        type="button"
        className={css.row}
        onClick={() => {
          location.hash = directoryLink('tasks', { team: card.teamId, item: card.id })
        }}
      >
        <span className={css.icon}>
          <Sparkles size={16} aria-hidden />
        </span>
        <span className={css.text}>
          <strong>{card.title}</strong>
          <small>{card.goal ?? card.teamName}</small>
        </span>
        <span className={css.state}>{taskStateLabel(card.state, t)}</span>
        <ChevronRight size={14} aria-hidden />
      </button>
      {card.quotaWait && <QuotaWaitNotice {...card.quotaWait} />}
    </section>
  )
}
