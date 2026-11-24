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
    revision,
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
    <article
      className={css.source}
      aria-label={t('retrieval.citation.original')}
      data-retrieval-excerpt
    >
      {data ? (
        <>
          <header>
            <h2>
              <a href={scopedLibraryLink(team, employee, { documentId, version })}>{data.title}</a>
            </h2>
            <span>{t('retrieval.citation.version', { version })}</span>
          </header>
          <p className={css.caption}>{t('retrieval.citation.snapshot')}</p>
          <section>
            <header>
              <span>
                {t('retrieval.citation.lines', { start: data.firstLine, end: data.lastLine })}
              </span>
            </header>
            <pre>{data.text}</pre>
          </section>
        </>
      ) : (
        <RequestStatus error={read.error ?? (item ? t('library.sourceReadFailed') : undefined)} />
      )}
    </article>
  )
}
