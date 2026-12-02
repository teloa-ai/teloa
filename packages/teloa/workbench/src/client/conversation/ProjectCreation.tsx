import { useMemo, useState } from 'react'
import {
  projectConversationReceipt,
  readProjectProposal,
  type ProjectConversationReceipt,
  type VisibleMessage,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { contentDigest } from '../content-digest.ts'
import { ProjectEditor } from '../projects/ProjectEditor.tsx'
import { projectLink } from '../projects/route.ts'
import { ConversationObjectCard } from './ConversationObjectCard.tsx'
import { dialogueCardCursorAdvances, useConversationPages } from './use-conversation-pages.ts'

export function useProjectCreation(
  conversation: string | undefined,
  messages: VisibleMessage[],
  session: string,
  revision: number,
  writable: boolean,
) {
  const { t } = useI18n()
  const [selected, select] = useState<{ conversation: string; id: string }>()
  const [attempt, retry] = useState(0)
  const proposals = useMemo(
    () =>
      new Map(
        messages.flatMap((m) => {
          const fields = m.role === 'assistant' && readProjectProposal(m.body)
          return fields ? [[m.id, fields] as const] : []
        }),
      ),
    [messages],
  )
  const from = messages[0]?.cursor,
    through = messages.at(-1)?.cursor
  const path =
    proposals.size && from && through
      ? 'project-creation?' + new URLSearchParams({ from, through })
      : null
  const read = useConversationPages<{
    conversationId: string
    items: unknown[]
    next: string | null
  }>(
    conversation,
    path,
    session,
    revision + attempt,
    dialogueCardCursorAdvances,
    'project-creation',
  )
  const receipts = useMemo(() => {
    const result = new Map<string, ProjectConversationReceipt[]>()
    for (const page of read.pages ?? []) {
      for (const item of page.items) {
        const receipt = projectConversationReceipt.safeParse(item)
        if (!receipt.success) return null
        const rows = result.get(receipt.data.messageId) ?? []
        rows.push(receipt.data)
        result.set(receipt.data.messageId, rows)
      }
    }
    return result
  }, [read.pages])
  function card(message: VisibleMessage) {
    const saved = receipts?.get(message.id)
    if (saved?.length)
      return saved.map((receipt) => (
        <ConversationObjectCard
          key={receipt.projectId}
          id={receipt.projectId}
          title={receipt.title}
          label={t('project.open', { type: receipt.title })}
          subtitle={t('project.create')}
          state={t('status.completed')}
          open={() => {
            location.hash = projectLink(receipt.projectId)
          }}
        />
      ))
    const proposal = proposals.get(message.id)
    if (!conversation || !proposal || !writable || !read.current) return null
    return (
      <ConversationObjectCard
        id={message.id + ':project'}
        title={proposal.title}
        label={t('project.create') + ' · ' + proposal.title}
        subtitle={t('project.create.description')}
        state={t('project.context.draft')}
        open={() => select({ conversation, id: message.id })}
      />
    )
  }
  const message =
    selected?.conversation === conversation
      ? messages.find((m) => m.id === selected?.id)
      : undefined
  const fields = message ? proposals.get(message.id) : undefined
  const drawer =
    conversation && message && fields && writable ? (
      <ProjectEditor
        key={conversation + ':' + message.id}
        storageKey={['teloa:new-project-from-dialogue', session, conversation, message.id].join(
          ':',
        )}
        projectId={null}
        initial={null}
        proposal={{
          base: null,
          fields: { ...fields, outOfScope: fields.outOfScope ?? '' },
          titleEdited: true,
        }}
        origin={{
          conversationId: conversation,
          messageId: message.id,
          digest: contentDigest(new TextEncoder().encode(message.body)),
        }}
        visible
        revision={revision}
        close={() => select(undefined)}
        saved={() => {
          select(undefined)
          retry((n) => n + 1)
        }}
        refresh={() => retry((n) => n + 1)}
      />
    ) : null
  return {
    card,
    drawer,
    failed: read.failed || receipts === null,
    retry: () => retry((n) => n + 1),
  }
}
