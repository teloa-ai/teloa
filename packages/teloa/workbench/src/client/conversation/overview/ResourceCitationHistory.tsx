import { useEffect, useState } from 'react'
import { BookOpen, ChevronRight } from 'lucide-react'
import type { DialogueCitation } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { useDirectoryPages } from '../../work/directory-data.ts'
import { useMousePress } from '../../use-mouse-press.ts'
import css from './ResourceCitationHistory.module.css'

export function ResourceCitationHistory({
  conversation,
  revision,
}: {
  conversation: string
  revision: number
}) {
  const { t } = useI18n(),
    [open, setOpen] = useState(false),
    [count, setCount] = useState<{ revision: number; total: number }>()
  const headingPress = useMousePress()
  return (
    <details
      className={css.root}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary {...headingPress}>
        <ChevronRight size={14} />
        <BookOpen size={14} />
        {t('task.detail.materialSource')}
        {open && count?.revision === revision && <span>{count.total}</span>}
      </summary>
      {open && <CitationRecords conversation={conversation} revision={revision} count={setCount} />}
    </details>
  )
}
function CitationRecords({
  conversation,
  revision,
  count,
}: {
  conversation: string
  revision: number
  count: (v: { revision: number; total: number }) => void
}) {
  const { t, dateTime } = useI18n(),
    [retry, again] = useState(0)
  const { page, fresh, error, more, loadingMore } = useDirectoryPages<DialogueCitation>(
    '/conversations/' + conversation + '/material-history',
    revision + retry,
    { preserveVisibleRange: true },
  )
  useEffect(() => {
    if (fresh && page && !error) count({ revision, total: page.total })
  }, [fresh, page, error, revision, count])
  const byMessage = new Map<string, DialogueCitation[]>()
  if (fresh && !error)
    for (const row of page?.items ?? []) {
      const list = byMessage.get(row.messageId) ?? []
      list.push(row)
      byMessage.set(row.messageId, list)
    }
  return (
    <div className={css.body} aria-busy={!fresh && !error}>
      <p className={css.hint}>{t('retrieval.citation.snapshot')}</p>
      {error ? (
        <p role="alert">
          {t('library.sourceReadFailed')}{' '}
          <button onClick={() => again((v) => v + 1)}>{t('common.retry')}</button>
        </p>
      ) : !fresh ? (
        <p role="status">{t('knowledge.ui.085')}</p>
      ) : !page?.items.length ? (
        <p>{t('overview.noUsage')}</p>
      ) : null}
      {[...byMessage].map(([message, items]) => (
        <div key={message} className={css.record}>
          <header>
            <time dateTime={items[0]!.createdAt}>{dateTime(new Date(items[0]!.createdAt))}</time>
          </header>
          {items.map((item) => (
            <div key={item.id} className={css.reference} data-citation-document={item.documentId}>
              <button
                type="button"
                onClick={() => {
                  location.hash = new URLSearchParams({
                    conversation,
                    message,
                    materialSource: item.id,
                  }).toString()
                }}
              >
                {item.title}
              </button>
              <span>v{item.version}</span>
              <details>
                <summary>{t('knowledge.ui.096')}</summary>
                <dl>
                  <dt>{t('knowledge.ui.097')}</dt>
                  <dd>{item.documentId}</dd>
                  <dt>{t('knowledge.ui.101')}</dt>
                  <dd>{message}</dd>
                </dl>
              </details>
            </div>
          ))}
        </div>
      ))}
      {fresh && !error && page?.next && (
        <button type="button" disabled={loadingMore} onClick={() => void more()}>
          {t('knowledge.ui.102')}
        </button>
      )}
    </div>
  )
}
