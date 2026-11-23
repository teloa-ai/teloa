import { useRef, useState } from 'react'
import { ArrowUp, Paperclip, X } from 'lucide-react'
import type { GroupDetail, MaterialDocument } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from './CollaborationPage.module.css'
type Selection = { documentId: string; version: number; title: string }

export function GroupComposer({
  group,
  scope,
  revision,
  sent,
}: {
  group: GroupDetail
  scope: string
  revision: number
  sent: () => void
}) {
  const { t } = useI18n()
  const [text, setText] = useState(''),
    [refs, setRefs] = useState<Selection[]>([]),
    [pick, setPick] = useState(false)
  const [term, setTerm] = useState(''),
    [pages, setPages] = useState<string[]>([])
  const input = useRef<HTMLTextAreaElement>(null)
  const query = new URLSearchParams({ q: term })
  const cursor = pages.at(-1)
  if (cursor) query.set('before', cursor)
  const list = useBusinessRead<{ items: MaterialDocument[]; next: string | null }>(
    pick ? '/api/materials?' + query : null,
    revision,
  )
  const write = useWorkbenchWrite(scope, 'group')
  async function send() {
    if (!text.trim() && !refs.length) return
    const result = await write.send('/api/groups/' + group.id + '/messages', {
      body: text.trim(),
      attachments: refs.map((a) => ({ documentId: a.documentId, version: a.version })),
    })
    if (result) {
      setText('')
      setRefs([])
      sent()
      input.current?.focus()
    }
  }
  return (
    <>
      <form
        className={css.composer}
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
        <textarea
          ref={input}
          aria-label={t('collaboration.composer.aria')}
          placeholder={t('collaboration.composer.placeholder', { name: group.name })}
          maxLength={16000}
          value={text}
          disabled={write.busy}
          onChange={(e) => setText(e.target.value)}
        />
        <footer>
          <button
            type="button"
            className={css.toolButton}
            aria-label={t('group.history.attachEdition')}
            disabled={refs.length >= 12 || write.busy}
            onClick={() => setPick(true)}
          >
            <Paperclip size={16} />
          </button>
          <button
            type="submit"
            className={css.send}
            aria-label={t('collaboration.composer.send')}
            disabled={write.busy || (!text.trim() && !refs.length)}
          >
            <ArrowUp size={16} />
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
