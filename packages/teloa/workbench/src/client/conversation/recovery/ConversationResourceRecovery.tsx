import { useCallback, useEffect, useRef, useState } from 'react'
import {
  conversationResourceRecovery,
  type ConversationResourceRecovery as Page,
} from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { teamRequest } from '../../teams-client.ts'
import type { useWorkbenchChat } from '../chat-client.ts'
import { readDraft } from '../drafts.ts'
import { ResourceRecovery } from './ResourceRecovery.tsx'

async function readPage(conversation: string, before: string | undefined, signal: AbortSignal) {
  const path = '/conversations/' + conversation + '/resource-recovery'
  const data = conversationResourceRecovery.parse(
    await teamRequest(before ? path + '?before=' + before : path, 'GET', undefined, signal),
  )
  let previous = before
  for (const item of data.items) {
    if (previous && BigInt(item.cursor) >= BigInt(previous)) throw Error('invalid_recovery_cursor')
    previous = item.cursor
  }
  if (
    data.conversationId !== conversation ||
    (data.next !== null && data.next !== data.items.at(-1)?.cursor)
  )
    throw Error('invalid_recovery_page')
  return data
}

export function ConversationResourceRecovery({
  chat,
  conversation,
}: {
  chat: ReturnType<typeof useWorkbenchChat>
  conversation: string
}) {
  const { t } = useI18n()
  const [page, setPage] = useState<Page>()
  const [loading, setLoading] = useState<'latest' | 'older'>()
  const [failed, setFailed] = useState(false)
  const current = useRef<AbortController>()
  const history = useRef<{
    page?: Page
    through?: bigint
    extending: boolean
    refreshAfterRead: boolean
  }>({
    extending: false,
    refreshAfterRead: false,
  })
  const load = useCallback(
    async function loadPage(before?: string) {
      const viewed = history.current
      if (!before && current.current) {
        viewed.refreshAfterRead = true
        return
      }
      if (before) {
        if (viewed.extending || before !== viewed.page?.next) return
        // Keep the requested range even if a new execution result starts another refresh.
        viewed.through = BigInt(before) - 1n
        viewed.extending = true
        // Return to the head after the reader has received the page they requested.
        if (current.current) viewed.refreshAfterRead = true
      }
      current.current?.abort()
      const controller = new AbortController()
      current.current = controller
      setLoading(viewed.extending ? 'older' : 'latest')
      setFailed(false)
      try {
        let cursor = before
        const items = before ? [...viewed.page!.items] : []
        let data: Page
        do {
          data = await readPage(conversation, cursor, controller.signal)
          if (controller.signal.aborted) return
          items.push(...data.items)
          cursor = data.next ?? undefined
        } while (cursor && viewed.through !== undefined && BigInt(cursor) > viewed.through)
        if (viewed.through !== undefined && items.length)
          viewed.through = BigInt(items.at(-1)!.cursor)
        viewed.page = { ...data, items }
        setPage(viewed.page)
      } catch {
        if (!controller.signal.aborted) {
          delete viewed.page
          viewed.refreshAfterRead = false
          setPage(undefined)
          setFailed(true)
        }
      } finally {
        if (!controller.signal.aborted) {
          current.current = undefined
          viewed.extending = false
          setLoading(undefined)
          if (viewed.refreshAfterRead) {
            viewed.refreshAfterRead = false
            void loadPage()
          }
        }
      }
    },
    [conversation],
  )
  const latestFailure =
    chat.executionReason === 'message_attachments_unavailable' ? chat.latestExecution : undefined
  useEffect(
    () => () => {
      current.current?.abort()
      current.current = undefined
    },
    [conversation],
  )
  useEffect(() => {
    void load()
  }, [load, chat.turnOutcomeRevision, latestFailure])

  const scope = chat.owner.sessionId + ':' + chat.owner.workspace.id
  function canRestore() {
    const files = chat.fileDraft.snapshot()
    return (
      chat.id === conversation &&
      chat.historyReady &&
      !chat.archived &&
      !chat.sending &&
      !chat.hasPendingMessage() &&
      !chat.stopTarget &&
      !chat.changingPlace &&
      !chat.fileReview &&
      files.ready &&
      !files.files.length &&
      !readDraft(scope, conversation, 'full')
    )
  }
  return (
    <ResourceRecovery
      scope={conversation}
      page={
        page && {
          scope: page.conversationId,
          hasOlder: page.next !== null,
          failures: page.items.map((item) => ({
            id: item.executionId,
            turn: item.turn,
            at: item.sentAt,
            reason: t('conversationStatus.attachmentDeliveryFailed'),
            messages: [
              { id: item.messageId, text: item.text, otherContentCount: item.attachmentCount },
            ],
          })),
        }
      }
      loading={loading !== undefined}
      loadingOlder={loading === 'older'}
      readFailed={failed}
      blocked={!canRestore()}
      refresh={() => void load()}
      older={() => {
        if (page?.next) void load(page.next)
      }}
      restore={(text) => {
        if (!canRestore()) return false
        chat.setDraft(text)
        return true
      }}
    />
  )
}
