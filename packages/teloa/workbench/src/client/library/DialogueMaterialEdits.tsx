import { useMemo, useState } from 'react'
import {
  canonicalJson,
  dialogueMaterialEditCard,
  dialogueMaterialEditContent,
  type DialogueEmployee,
  type DialogueMaterialEditCard,
  type DialogueMaterialEditPage,
  type VisibleMessage,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { ConversationObjectCard } from '../conversation/ConversationObjectCard.tsx'
import {
  dialogueCardCursorAdvances,
  useConversationPages,
} from '../conversation/use-conversation-pages.ts'
import { useI18n } from '../i18n/provider.tsx'
import { checkedBody } from './checked-body.ts'
import { scopedLibraryLink } from './scoped-route.ts'
import css from '../conversation/ConversationObjectCard.module.css'

export function useDialogueMaterialEdits(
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
    employee && from && through && messages.some((m) => m.role === 'assistant' && m.executionId)
      ? 'material-edits?' + new URLSearchParams({ from, through })
      : null
  const read = useConversationPages<DialogueMaterialEditPage>(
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
    const documents = new Map<string, Map<string, DialogueMaterialEditCard>>()
    const byExecution = new Map<string, Map<number, DialogueMaterialEditCard>>()
    for (const page of read.pages ?? []) {
      for (const item of page.items) {
        const card = dialogueMaterialEditCard.safeParse(item)
        if (!card.success) return null
        const row = card.data
        if (
          row.conversationId !== conversation ||
          row.teamId !== employee?.teamId ||
          row.employeeId !== employee.id
        )
          return null
        if (!replies.has(row.messageId)) continue
        if (row.executionId !== replies.get(row.messageId)) return null
        const summary = documents.get(row.messageId) ?? new Map<string, DialogueMaterialEditCard>()
        summary.set(row.documentId, row)
        documents.set(row.messageId, summary)
        if (row.toolPosition) {
          const calls =
            byExecution.get(row.executionId) ?? new Map<number, DialogueMaterialEditCard>()
          const original = calls.get(row.toolPosition)
          if (original && canonicalJson(original) !== canonicalJson(row)) return null
          calls.set(row.toolPosition, row)
          byExecution.set(row.executionId, calls)
        }
      }
    }
    const byMessage = new Map<string, DialogueMaterialEditCard[]>()
    for (const [message, summary] of documents) byMessage.set(message, [...summary.values()])
    return { byMessage, byExecution }
  }, [conversation, employee, messages, read.pages])
  return {
    byExecution: cards?.byExecution,
    byMessage: cards?.byMessage,
    current: read.current,
    failed: read.failed || !cards,
    retry: () => retry((n) => n + 1),
  }
}

export function EmployeeMaterialEditCard({
  card,
  current,
  revision,
}: {
  card: DialogueMaterialEditCard
  current: boolean
  revision: number
}) {
  const { t } = useI18n()
  const [open, show] = useState(false)
  const label = t('material.teamEdition') + ' · v' + card.version
  return (
    <>
      <ConversationObjectCard
        id={card.documentId}
        label={card.title + ' · ' + label}
        title={card.title}
        subtitle={t('material.teamEdition')}
        state={'v' + card.version}
        open={() => show(true)}
      />
      {open && (
        <ContextDrawer title={card.title} close={() => show(false)} padded>
          {current ? <SavedEdit card={card} revision={revision} /> : <RequestStatus />}
        </ContextDrawer>
      )}
    </>
  )
}

function SavedEdit({ card, revision }: { card: DialogueMaterialEditCard; revision: number }) {
  const { t } = useI18n()
  const [attempt, retry] = useState(0)
  const endpoint =
    '/conversations/' +
    card.conversationId +
    '/messages/' +
    card.messageId +
    '/material-edits/' +
    card.documentId +
    '/versions/' +
    card.version
  const read = useBusinessRead(endpoint, revision + attempt, false, dialogueMaterialEditContent)
  const edition = read.data
  const matches = useMemo(
    () =>
      edition &&
      canonicalJson(edition.card) === canonicalJson(card) &&
      checkedBody({ body: edition.body, bytes: edition.bytes, digest: card.digest }),
    [edition, card],
  )
  if (!edition || !matches)
    return (
      <RequestStatus
        error={read.error ?? (edition ? t('library.sourceReadFailed') : undefined)}
        retry={() => retry((n) => n + 1)}
      />
    )
  return (
    <div className={css.preview} data-employee-material-edition={card.version}>
      <pre>{edition.body}</pre>
      <a href={scopedLibraryLink(card.teamId, card.employeeId, card)}>
        {t('material.message.openMaterial')}
      </a>
    </div>
  )
}
