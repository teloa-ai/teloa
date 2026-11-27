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

export function ConversationResourceRecovery({
  chat,
  conversation,
}: {
  chat: ReturnType<typeof useWorkbenchChat>
  conversation: string
}) {
  const { t } = useI18n()
  const [page, setPage] = useState<Page>()
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const current = useRef<AbortController>()
  const load = useCallback(
    async (before?: string) => {
      current.current?.abort()
      const controller = new AbortController()
      current.current = controller
      setLoading(true)
      setFailed(false)
      try {
        const path = '/conversations/' + conversation + '/resource-recovery'
        const data = conversationResourceRecovery.parse(
          await teamRequest(
            before ? path + '?before=' + before : path,
            'GET',
            undefined,
            controller.signal,
          ),
        )
        if (controller.signal.aborted) return
        let previous = before
        for (const item of data.items) {
          if (previous && BigInt(item.cursor) >= BigInt(previous))
            throw Error('invalid_recovery_cursor')
          previous = item.cursor
        }
        if (
          data.conversationId !== conversation ||
          (data.next !== null && data.next !== data.items.at(-1)?.cursor)
        )
          throw Error('invalid_recovery_page')
        setPage((last) =>
          before && last?.next === before
            ? { ...data, items: [...last.items, ...data.items] }
            : data,
        )
      } catch {
        if (!controller.signal.aborted) {
          setPage(undefined)
          setFailed(true)
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    },
    [conversation],
  )
  const latestFailure =
    chat.executionReason === 'message_attachments_unavailable' ? chat.latestExecution : undefined
  useEffect(() => {
    void load()
    return () => current.current?.abort()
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
      loading={loading}
      readFailed={failed}
      blocked={!canRestore()}
      refresh={() => void load()}
      older={() => {
        if (page?.next && !loading) void load(page.next)
      }}
      restore={(text) => {
        if (!canRestore()) return false
        chat.setDraft(text)
        return true
      }}
    />
  )
}
