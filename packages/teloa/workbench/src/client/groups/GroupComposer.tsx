import { useRef, useState } from 'react'
import { Paperclip, Plus, SendHorizontal, X } from 'lucide-react'
import {
  groupFileAccept,
  groupFileLimit,
  type SharedGroupFile,
  type GroupDetail,
  type MaterialDocument,
} from '@teloa/protocol'
import { useLightDraft } from '../light-dialog-drafts.ts'
import clsx from 'clsx'
import { useGroupFileDraft } from './files/drafts.ts'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from './CollaborationPage.module.css'
type Selection = { documentId: string; version: number; title: string }

export function GroupComposer({
  group,
  scope,
  draftScope,
  revision,
  sent,
}: {
  group: GroupDetail
  scope: string
  draftScope: string
  revision: number
  sent: () => void
}) {
  const { t } = useI18n()
  const [body, edit, clear] = useLightDraft<{ text: string; refs: Selection[] }>(
    'group-compose:' + draftScope + ':' + group.id,
    () => ({ text: '', refs: [] }),
  )
  const { text, refs } = body
  const setText = (text: string) => edit((draft) => ({ ...draft, text }))
  const setRefs = (refs: Selection[]) => edit((draft) => ({ ...draft, refs }))
  const [pick, setPick] = useState(false)
  const [term, setTerm] = useState(''),
    [pages, setPages] = useState<string[]>([])
  const input = useRef<HTMLTextAreaElement>(null),
    fileInput = useRef<HTMLInputElement>(null),
    dragDepth = useRef(0)
  const [dragging, setDragging] = useState(false),
    [fileError, setFileError] = useState('')
  const draft = useGroupFileDraft(draftScope, group.id, group.revision)
  const fileList = useBusinessRead<{ files: SharedGroupFile[] }>(
    pick ? '/api/groups/' + group.id + '/files' : null,
    revision,
  )
  const ready = draft.items.every((row) => row.state === 'ready')
  const limit = draft.items.length ? groupFileLimit : 12
  function addFiles(files: FileList) {
    if (write.busy) return
    const issue = draft.add(Array.from(files), refs.length)
    setFileError(issue ? t('collaboration.attachment.' + issue) : '')
  }
  const query = new URLSearchParams({ q: term })
  const cursor = pages.at(-1)
  if (cursor) query.set('before', cursor)
  const list = useBusinessRead<{ items: MaterialDocument[]; next: string | null }>(
    pick ? '/api/materials?' + query : null,
    revision,
  )
  const write = useWorkbenchWrite(scope, 'group')
  async function send() {
    if (!ready || (!text.trim() && !refs.length && !draft.items.length)) return
    const selected = draft.items.map((row) => row.fileId!),
      keys = new Set(draft.items.map((row) => row.key))
    const result = await write.send('/api/groups/' + group.id + '/messages', {
      body: text.trim(),
      ...(selected.length ? { files: selected } : {}),
      attachments: refs.map((a) => ({ documentId: a.documentId, version: a.version })),
    })
    if (result) {
      draft.remove(keys)
      setFileError('')
      edit({ text: '', refs: [] })
      clear()
      sent()
      input.current?.focus()
    }
  }
  return (
    <>
      <form
        className={clsx(css.composer, dragging && css.composerDropping)}
        aria-busy={write.busy}
        onDragEnter={(e) => {
          if (!write.busy && e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            dragDepth.current++
            setDragging(true)
          }
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault()
        }}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (!dragDepth.current) setDragging(false)
        }}
        onDrop={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            dragDepth.current = 0
            setDragging(false)
            addFiles(e.dataTransfer.files)
          }
        }}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault()
            addFiles(e.clipboardData.files)
          }
        }}
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        {refs.length > 0 && (
          <div className={css.attachmentChips}>
            {refs.map((ref) => (
              <button
                type="button"
                className={css.attachmentChip}
                key={ref.documentId + ':' + ref.version}
                disabled={write.busy}
                onClick={() => setRefs(refs.filter((a) => a !== ref))}
              >
                {ref.title} · v{ref.version}
                <X size={12} />
              </button>
            ))}
          </div>
        )}
        {draft.items.length > 0 && (
          <div className={css.attachmentChips}>
            {draft.items.map((item) => (
              <span
                key={item.key}
                className={clsx(
                  css.attachmentChip,
                  item.state === 'failed' && css.attachmentChipFailed,
                )}
              >
                <Paperclip size={12} />
                <span>{item.name}</span>
                {item.state === 'uploading' && (
                  <small role="status">{t('collaboration.attachment.uploading')}</small>
                )}
                {item.state === 'failed' && (
                  <button type="button" disabled={write.busy} onClick={() => draft.retry(item.key)}>
                    {t('collaboration.attachment.retry')}
                  </button>
                )}
                <button
                  type="button"
                  aria-label={t('collaboration.attachment.remove', { name: item.name })}
                  disabled={write.busy}
                  onClick={() => draft.remove(new Set([item.key]))}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        {draft.items.length > 0 && (
          <p className={css.hint} role="status">
            {t('collaboration.attachment.pending', { count: draft.items.length })}
          </p>
        )}
        {fileError && <p role="alert">{fileError}</p>}
        {dragging && <p role="status">{t('collaboration.attachment.dropHint')}</p>}
        <textarea
          ref={input}
          aria-label={t('collaboration.composer.aria')}
          placeholder={t('collaboration.composer.placeholder', { name: group.name })}
          maxLength={16000}
          value={text}
          disabled={write.busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.ctrlKey &&
              !e.metaKey &&
              !e.altKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault()
              void send()
            }
          }}
        />
        <footer>
          <input
            type="file"
            ref={fileInput}
            multiple
            accept={groupFileAccept}
            className={css.fileInput}
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              if (e.currentTarget.files) addFiles(e.currentTarget.files)
              e.currentTarget.value = ''
            }}
          />
          <button
            type="button"
            className={clsx(css.toolButton, css.addAttachment)}
            aria-label={t('collaboration.attachment.add')}
            title={t('collaboration.attachment.add')}
            disabled={write.busy}
            onClick={() => fileInput.current?.click()}
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            className={css.toolButton}
            aria-label={t('group.history.attachEdition')}
            disabled={refs.length + draft.items.length >= limit || write.busy}
            onClick={() => setPick(true)}
          >
            <Paperclip size={16} />
          </button>
          <button
            type="submit"
            className={css.send}
            aria-label={t('collaboration.composer.send')}
            disabled={write.busy || !ready || (!text.trim() && !refs.length && !draft.items.length)}
          >
            <SendHorizontal size={16} />
          </button>
        </footer>
        {write.error && <p role="alert">{write.error}</p>}
      </form>
      {pick && (
        <ContextDrawer title={t('group.history.attachEdition')} close={() => setPick(false)} padded>
          <label className={css.search}>
            <input
              type="search"
              aria-label={t('library.search')}
              value={term}
              maxLength={240}
              onChange={(e) => {
                setTerm(e.target.value)
                setPages([])
              }}
            />
          </label>
          {fileList.data?.files
            .filter((file) =>
              file.name.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase()),
            )
            .map((file) => (
              <button
                type="button"
                key={file.id}
                className={css.fileRow}
                disabled={
                  refs.length + draft.items.length >= groupFileLimit ||
                  draft.items.some((r) => r.fileId === file.id)
                }
                onClick={() => {
                  draft.select(file, refs.length)
                  setPick(false)
                }}
              >
                <Paperclip size={14} />
                {file.name}
              </button>
            ))}
          {!list.data ? (
            <RequestStatus error={list.error} />
          ) : (
            list.data.items.map((doc) => (
              <button
                type="button"
                key={doc.id}
                className={css.fileRow}
                disabled={refs.some(
                  (a) => a.documentId === doc.id && a.version === doc.latest.version,
                )}
                onClick={() => {
                  setRefs([
                    ...refs,
                    { documentId: doc.id, version: doc.latest.version, title: doc.latest.title },
                  ])
                  setPick(false)
                }}
              >
                <Paperclip size={14} />
                {doc.latest.title} · v{doc.latest.version}
              </button>
            ))
          )}
          {pages.length > 0 && (
            <button type="button" onClick={() => setPages(pages.slice(0, -1))}>
              {t('collaboration.form.back')}
            </button>
          )}
          {list.data?.next && (
            <button type="button" onClick={() => setPages([...pages, list.data!.next!])}>
              {t('group.messages.moreResults')}
            </button>
          )}
        </ContextDrawer>
      )}
    </>
  )
}
