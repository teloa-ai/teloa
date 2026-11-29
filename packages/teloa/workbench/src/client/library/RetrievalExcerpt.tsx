import { useState } from 'react'
import type { MaterialExcerpt } from '@teloa/protocol'
import { RequestStatus, scopePath, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { scopedLibraryLink } from './scoped-route.ts'
import css from './RetrievalCitation.module.css'

export function RetrievalExcerpt({
  team,
  employee,
  documentId,
  version,
  passage,
  digest,
  revision,
}: {
  team: string
  employee: string | null
  documentId: string
  version: number
  passage: string
  digest: string | null
  revision: number
}) {
  const { t } = useI18n()
  const [attempt, retry] = useState(0)
  const path =
    '/api/teams/' +
    encodeURIComponent(team) +
    '/materials/' +
    encodeURIComponent(documentId) +
    '/versions/' +
    version +
    '/excerpt'
  const read = useBusinessRead<MaterialExcerpt>(
    scopePath(path, employee, { passage, digest }),
    revision + attempt,
    'error',
  )
  const item = read.data
  const data =
    item?.documentId === documentId &&
    item.version === version &&
    item.digest === digest &&
    item.start + '-' + item.end === passage
      ? item
      : undefined
  return (
    <MaterialExcerptContent
      data={data}
      error={read.error ?? (item ? t('library.sourceReadFailed') : undefined)}
      retry={() => retry((n) => n + 1)}
      href={scopedLibraryLink(team, employee, { documentId, version })}
    />
  )
}

export function MaterialExcerptContent({
  data,
  additional = [],
  error,
  retry,
  href,
}: {
  data: MaterialExcerpt | undefined
  additional?: MaterialExcerpt[]
  error?: string | undefined
  retry: () => void
  href?: string
}) {
  const { t } = useI18n()
  return (
    <article
      className={css.source}
      aria-label={t('retrieval.citation.original')}
      data-retrieval-excerpt
    >
      {data ? (
        <>
          <header>
            <h2>{href ? <a href={href}>{data.title}</a> : data.title}</h2>
            <span>{t('retrieval.citation.version', { version: data.version })}</span>
          </header>
          <p className={css.caption}>{t('retrieval.citation.snapshot')}</p>
          {[data, ...additional].map((part) => (
            <section key={part.start + '-' + part.end}>
              <header>
                <span>
                  {t('retrieval.citation.lines', { start: part.firstLine, end: part.lastLine })}
                </span>
              </header>
              <pre>{part.text}</pre>
            </section>
          ))}
        </>
      ) : (
        <RequestStatus error={error} retry={retry} />
      )}
    </article>
  )
}
