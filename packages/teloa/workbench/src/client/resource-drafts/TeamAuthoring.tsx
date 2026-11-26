import { useState } from 'react'
import { ArrowUpRight, FilePenLine, RefreshCw } from 'lucide-react'
import type { CreateResourceDraft, ResourceDraftSummary } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { CreateDraftForm } from './CreateDraftForm.tsx'
import { authoringLink } from './links.ts'
import { DraftReader } from './Editor.tsx'
import css from './BusinessBuilderDirectory.module.css'

export default function TeamAuthoring({
  scope,
  team,
  origin,
  id,
  revision,
}: {
  scope: string
  team: string | null
  origin: CreateResourceDraft['origin']
  id: string | null
  revision: number
}) {
  const { t, dateTime } = useI18n(),
    [local, tick] = useState(0),
    [before, setBefore] = useState<string>()
  const root = '/api/resource-drafts'
  const { data, error } = useBusinessRead<{ items: ResourceDraftSummary[]; next: string | null }>(
    root + '?team=' + (team ?? 'new') + (before ? '&before=' + before : ''),
    revision + local,
    true,
  )
  const refresh = () => tick((n) => n + 1)
  if (id)
    return (
      <>
        <a href={authoringLink(team, origin)}>{t('business.builder.directory')}</a>
        <DraftReader
          key={id}
          scope={scope}
          team={team}
          id={id}
          revision={revision + local}
          refresh={refresh}
        />
      </>
    )
  return (
    <section className={css.directory} aria-label={t('business.builder.directory')}>
      <header>
        <h2>{team ? t('business.builder.title') : t('resourceDraft.team')}</h2>
        <button
          type="button"
          aria-label={t('business.records.refresh')}
          onClick={() => {
            setBefore(undefined)
            refresh()
          }}
        >
          <RefreshCw size={16} />
        </button>
      </header>
      <div className={css.cards}>
        <CreateDraftForm
          key={(team ?? 'new') + ':' + origin}
          scope={scope}
          team={team}
          origin={origin}
          revision={revision + local}
          open={(target, draftId) => {
            refresh()
            location.hash = authoringLink(target, origin, draftId)
          }}
        />
        {!data ? (
          <RequestStatus error={error} />
        ) : (
          data.items.map((row) => (
            <article className={css.draftCard} key={row.id}>
              <a className={css.item} href={authoringLink(team, origin, row.id)}>
                <span className={css.tile}>
                  <FilePenLine size={17} />
                </span>
                <span className={css.copy}>
                  <strong>{row.title}</strong>
                  <small>
                    {row.status === 'adopted'
                      ? t('resourceDraft.applied')
                      : row.status === 'discarded'
                        ? t('business.builder.discard')
                        : t('business.manual.editTab')}{' '}
                    · v{row.revision}
                  </small>
                </span>
                <ArrowUpRight size={16} />
              </a>
              <footer className={css.footer}>
                <time>{dateTime(row.updatedAt)}</time>
              </footer>
            </article>
          ))
        )}
      </div>
      {data?.next && (
        <button type="button" onClick={() => setBefore(data.next!)}>
          {t('resourceDraft.next')}
        </button>
      )}
    </section>
  )
}
