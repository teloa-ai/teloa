import { useEffect, useRef, useState } from 'react'
import {
  conversationRecordReference,
  recordReferenceText,
  type ConversationRecordReference,
  type ConversationRecordCard,
} from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { teamRequest } from '../../teams-client.ts'
import { useWorkbenchWrite } from '../../use-workbench-write.ts'
import { draftRevision, readDraft } from '../drafts.ts'
import type { useWorkbenchChat } from '../chat-client.ts'
import { useBusinessRead } from '../../business/read.tsx'
import css from '../../WorkbenchFrame.module.css'

function preparationLink(id: string, reference: ConversationRecordReference) {
  return 'conversation=' + id + '&' + new URLSearchParams(reference)
}
export function RecordConversationButton({
  session,
  reference,
  mode = 'recent',
  disabled = false,
}: {
  session: string
  reference: ConversationRecordReference
  mode?: 'recent' | 'new'
  disabled?: boolean
}) {
  const { t } = useI18n()
  const write = useWorkbenchWrite(session, 'record-conversation')
  async function open() {
    const at = location.hash
    const receipt = await write.send<{ id: string }>('/api/work/record-conversations', {
      reference,
      mode,
    })
    if (receipt && location.hash === at) location.hash = preparationLink(receipt.id, reference)
  }
  return (
    <>
      <button type="button" disabled={disabled || write.busy} onClick={() => void open()}>
        {t(
          mode === 'new' ? 'business.records.newForReference' : 'business.records.insertReference',
        )}
      </button>
      {write.error && <span role="alert">{t('business.records.prepareBlocked')}</span>}
    </>
  )
}

export function selectedRecord(conversation: string) {
  const params = new URLSearchParams(location.hash.slice(1))
  if (params.get('conversation') !== conversation) return
  const reference = conversationRecordReference.safeParse(
    Object.fromEntries(
      ['teamId', 'typeId', 'recordId', 'versionId', 'factId'].map((key) => [key, params.get(key)]),
    ),
  )
  return reference.success ? reference.data : undefined
}

export function RecordPreparation({
  chat,
  reference,
}: {
  chat: ReturnType<typeof useWorkbenchChat>
  reference: ConversationRecordReference
}) {
  const { t } = useI18n()
  const path = '/conversations/' + chat.id + '/record-reference?' + new URLSearchParams(reference)
  const initial = useBusinessRead<ConversationRecordCard>(path, chat.place.data?.revision)
  const [issue, setIssue] = useState(false),
    [busy, setBusy] = useState(false)
  const current = useRef(chat),
    attempt = useRef<AbortController>()
  current.current = chat
  useEffect(() => () => attempt.current?.abort(), [])
  const scope = chat.owner.sessionId + ':' + chat.owner.workspace.id
  function clear() {
    location.hash = 'conversation=' + chat.id
  }
  function canInsert() {
    const c = current.current
    const files = c.fileDraft.snapshot()
    return (
      c.id === chat.id &&
      c.historyReady &&
      !c.archived &&
      !c.hasPendingMessage() &&
      !c.sending &&
      !c.stopTarget &&
      !c.fileReview &&
      !c.changingPlace &&
      c.place.data?.teamId === reference.teamId &&
      !c.place.data.fixed &&
      !c.place.data.employee &&
      !readDraft(scope, chat.id!, 'full') &&
      files.ready &&
      !files.files.length
    )
  }
  async function insert() {
    if (attempt.current || !canInsert()) return
    const at = location.hash,
      source = chat.place.data?.revision,
      textRevision = draftRevision(scope, chat.id!, 'full'),
      files = chat.fileDraft.snapshot().files,
      controller = new AbortController()
    attempt.current = controller
    setBusy(true)
    setIssue(false)
    try {
      const checked = await teamRequest<ConversationRecordCard>(
        path,
        'GET',
        undefined,
        controller.signal,
      )
      await current.current.fileDraft.persisted()
      if (controller.signal.aborted) return
      if (
        at !== location.hash ||
        !canInsert() ||
        current.current.place.data?.revision !== source ||
        draftRevision(scope, chat.id!, 'full') !== textRevision ||
        current.current.fileDraft.snapshot().files !== files ||
        recordReferenceText(checked.reference) !== recordReferenceText(reference)
      ) {
        setIssue(true)
        return
      }
      current.current.setDraft(recordReferenceText(checked.reference) + ' ')
      clear()
    } catch {
      if (!controller.signal.aborted) setIssue(true)
    } finally {
      if (!controller.signal.aborted) {
        attempt.current = undefined
        setBusy(false)
      }
    }
  }
  const blocked = !canInsert() || !!initial.error
  const loading = !initial.data && !initial.error
  return (
    <section
      className={css.objectContext}
      data-record-preparation={reference.factId}
      aria-busy={loading}
      aria-label={t('business.records.preparedTitle')}
    >
      {initial.data && (
        <>
          <strong>{initial.data.title}</strong>
          <p>{t('business.records.preparedNote', { version: initial.data.version })}</p>
        </>
      )}
      {loading ? (
        <p role="status">{t('business.records.loading')}</p>
      ) : (
        (blocked || issue) && <p role="status">{t('business.records.prepareBlocked')}</p>
      )}
      <div className={css.objectActions}>
        <button
          type="button"
          disabled={busy || blocked || !initial.data}
          onClick={() => void insert()}
        >
          {t('business.records.insertReference')}
        </button>
        <RecordConversationButton
          session={scope}
          reference={reference}
          mode="new"
          disabled={loading}
        />
        <button type="button" disabled={busy} onClick={clear}>
          {t('business.records.cancel')}
        </button>
      </div>
    </section>
  )
}
