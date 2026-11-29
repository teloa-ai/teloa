import { useMemo, useState } from 'react'
import {
  canonicalJson,
  replyDraftCard,
  savedReplyDraftEdition,
  type ReplyDraftCard,
  type ReplyDraftCardPage,
  type VisibleMessage,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { contentDigest } from '../content-digest.ts'
import { ConversationObjectCard } from '../conversation/ConversationObjectCard.tsx'
import {
  dialogueCardCursorAdvances,
  useConversationPages,
} from '../conversation/use-conversation-pages.ts'
import { useI18n } from '../i18n/provider.tsx'
import { authoringLink } from './links.ts'
import { mayContainDefinition } from './excerpt.ts'
import css from '../conversation/ConversationObjectCard.module.css'

export function useReplyDraftCards(
  conversation: string | undefined,
  messages: VisibleMessage[],
  session: string,
  revision: number,
) {
  const [attempt, retry] = useState(0)
  const from = messages[0]?.cursor,
    through = messages.at(-1)?.cursor
  const hasDefinition = messages.some((m) => m.role === 'assistant' && mayContainDefinition(m.body))
  const path =
    hasDefinition && from && through
      ? 'draft-cards?' + new URLSearchParams({ from, through })
      : null
  const read = useConversationPages<ReplyDraftCardPage>(
    conversation,
    path,
    session,
    revision + attempt,
    dialogueCardCursorAdvances,
  )
  const byMessage = useMemo(() => {
    const grouped = new Map<string, ReplyDraftCard[]>()
    for (const page of read.pages ?? []) {
      for (const item of page.items) {
        const parsed = replyDraftCard.safeParse(item)
        if (!parsed.success || parsed.data.source.conversationId !== conversation) return null
        const card = parsed.data
        const message = card.source.messageId
        const rows = grouped.get(message) ?? []
        rows.push(card)
        grouped.set(message, rows)
      }
    }
    return grouped
  }, [conversation, read.pages])
  return { byMessage, failed: read.failed || byMessage === null, retry: () => retry((n) => n + 1) }
}

export function SavedReplyDraftCard({
  card,
  message,
}: {
  card: ReplyDraftCard
  message: VisibleMessage
}) {
  const { t } = useI18n()
  const [open, show] = useState(false)
  const label = t('resourceDraft.reviewedVersion') + ' · v' + card.revision
  return (
    <>
      <ConversationObjectCard
        id={card.id}
        label={card.title + ' · ' + label}
        title={card.title}
        subtitle={t('resourceDraft.reviewedVersion')}
        state={'v' + card.revision}
        open={() => show(true)}
      />
      {open && (
        <ContextDrawer title={card.title} close={() => show(false)} padded>
          <SavedEdition card={card} message={message} />
        </ContextDrawer>
      )}
    </>
  )
}

function SavedEdition({ card, message }: { card: ReplyDraftCard; message: VisibleMessage }) {
  const { t } = useI18n()
  const [attempt, retry] = useState(0)
  const read = useBusinessRead(
    '/api/resource-drafts/' + card.id + '/editions/' + card.revision,
    attempt,
    false,
    savedReplyDraftEdition,
  )
  const edition = read.data
  const source = card.source
  const matches = useMemo(
    () =>
      edition &&
      edition.draftId === card.id &&
      edition.revision === card.revision &&
      edition.title === card.title &&
      source.messageId === message.id &&
      canonicalJson(edition.source) === canonicalJson(source) &&
      source.start < source.end &&
      source.end <= message.body.length &&
      edition.document === message.body.slice(source.start, source.end) &&
      contentDigest(new TextEncoder().encode(edition.document)) === source.digest,
    [card, source, message, edition],
  )
  if (!edition || !matches)
    return (
      <RequestStatus
        error={read.error ?? (edition ? t('resourceDraft.editionMismatch') : undefined)}
        retry={() => retry((n) => n + 1)}
      />
    )
  return (
    <div className={css.preview} data-saved-draft-edition={edition.revision}>
      <p>{t('resourceDraft.savedExcerpt', { version: edition.revision })}</p>
      <pre>{edition.document}</pre>
      <a href={authoringLink(card.targetTeamId, 'conversation', card.id)}>
        {t('resourceDraft.openSavedDraft')}
      </a>
    </div>
  )
}
