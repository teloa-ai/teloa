import { useRef, useState } from 'react'
import type { MaterialExcerptRange, MaterialIndexEntry } from '@teloa/protocol'
import { RequestStatus, scopePath, useBusinessRead } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { useSurfacePress } from '../../use-surface-press.ts'
import { scopedLibraryLink } from '../scoped-route.ts'
import css from './LocalRetrieval.module.css'

type Hit = Pick<MaterialIndexEntry, 'documentId' | 'title' | 'version' | 'digest'> & {
  excerpt: string
  range: MaterialExcerptRange | null
}
export function KeywordTrial({
  team,
  employee,
  revision,
  enabled,
  close,
}: {
  team: string
  employee: string | null
  revision: number
  enabled: boolean
  close: () => void
}) {
  const { t } = useI18n()
  const disclosure = useSurfacePress<HTMLDetailsElement>(team + '/' + (employee ?? 'owner'))
  const searchPress = useSurfacePress<HTMLFormElement>(team + '/' + (employee ?? 'owner'))
  const [query, setQuery] = useState('')
  const [submitted, setSubmitted] = useState<{
    term: string
    cursors: (string | null)[]
    attempt: number
  } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const active = enabled ? submitted : null
  const path =
    active &&
    scopePath('/api/teams/' + encodeURIComponent(team) + '/materials/search', employee, {
      q: active.term,
      before: active.cursors.at(-1) ?? null,
    })
  const { data, error } = useBusinessRead<{ items: Hit[]; next: string | null }>(
    path,
    revision + (active?.attempt ?? 0),
  )
  const busy = !!active && !data && !error
  function submit(term: string) {
    setSubmitted((previous) => ({ term, cursors: [null], attempt: (previous?.attempt ?? 0) + 1 }))
  }
  function page(cursors: (string | null)[]) {
    if (active) setSubmitted({ ...active, cursors })
  }
  return (
    <details className={css.panel} {...disclosure.surface}>
      <summary
        onPointerDown={(event) => {
          const details = disclosure.surface.ref.current
          if (!details) return
          const open = !details.open
          disclosure.begin(event, () => {
            if (details.isConnected) details.open = open
          })
        }}
      >
        {t('retrieval.keyword.trial')}
      </summary>
      <p>{t('retrieval.keyword.trialScope')}</p>
      <form
        {...searchPress.surface}
        className={css.trialForm}
        onSubmit={(event) => {
          event.preventDefault()
          if (enabled && !busy && query.trim()) submit(query.trim())
        }}
      >
        <label>
          {t('retrieval.trial.query')}
          <input
            ref={input}
            maxLength={120}
            disabled={busy}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setSubmitted(null)
            }}
          />
        </label>
        <button
          className={css.button}
          type="submit"
          disabled={!enabled || busy || !query.trim()}
          onPointerDown={(event) => {
            const term = query.trim()
            // Keep the pressed query while scope is checked. The read still waits for enabled.
            searchPress.begin(event, () => {
              if (input.current?.value.trim() === term) submit(term)
            })
          }}
        >
          {t(busy ? 'retrieval.trial.searching' : 'retrieval.trial.search')}
        </button>
        {busy && (
          <button
            type="button"
            className={css.button}
            onClick={() => {
              setSubmitted(null)
              requestAnimationFrame(() => input.current?.focus())
            }}
          >
            {t('retrieval.trial.cancel')}
          </button>
        )}
      </form>
      {active &&
        (data ? (
          <div className={css.trialResults}>
            {!data.items.length && <p role="status">{t('retrieval.trial.empty')}</p>}
            {data.items.map((hit) => {
              const edition = scopedLibraryLink(team, employee, hit)
              const link = hit.range
                ? edition +
                  '&passage=' +
                  hit.range.start +
                  '-' +
                  hit.range.end +
                  '&digest=' +
                  hit.digest
                : edition
              return (
                <article key={hit.documentId}>
                  <header>
                    <h4>
                      <a href={link} onClick={close}>
                        {hit.title} · v{hit.version}
                      </a>
                    </h4>
                  </header>
                  <pre
                    role="region"
                    tabIndex={0}
                    className={css.excerpt}
                    aria-label={t('retrieval.trial.excerpt', { title: hit.title })}
                  >
                    {hit.excerpt}
                  </pre>
                </article>
              )
            })}
            {active.cursors.length > 1 && (
              <button type="button" onClick={() => page(active.cursors.slice(0, -1))}>
                {t('library.back')}
              </button>
            )}
            {data.next && (
              <button type="button" onClick={() => page([...active.cursors, data.next])}>
                {t('plan.directory.more')}
              </button>
            )}
          </div>
        ) : (
          <RequestStatus error={error} />
        ))}
    </details>
  )
}
