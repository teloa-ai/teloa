import { useState } from 'react'
import type { HandoffSourceUpdate, HandoffSummary } from '@teloa/protocol'
import { useBusinessRead, RequestStatus } from '../../business/read.tsx'
import { businessLink } from '../../business/route.ts'
import { useI18n } from '../../i18n/provider.tsx'
import css from '../TaskPage.module.css'

export function SourceChanges({
  handoff,
  revision,
  keep,
  share,
}: {
  handoff: HandoffSummary
  revision: number
  keep: (id: string) => void
  share: (id: string) => void
}) {
  const { t, dateTime } = useI18n(),
    [before, setBefore] = useState<string | null>(null)
  const read = useBusinessRead<{ items: HandoffSourceUpdate[]; next: string | null }>(
    '/api/handoffs/' + handoff.id + '/source-changes' + (before ? '?before=' + before : ''),
    revision,
    true,
  )
  if (read.error) return <RequestStatus error={read.error} />
  if (!read.data?.items.length && !before) return null
  return (
    <section className={css.block}>
      <h3>{t('workHandoff.sourceChanges')}</h3>
      <ul>
        {read.data?.items.map((n) => (
          <li key={n.id}>
            <a
              href={businessLink(new URLSearchParams(), {
                team: handoff.sourceTeam,
                section: 'data',
                record: n.recordId,
                version: n.recordVersionId,
                fact: n.factId,
              })}
            >
              {t('workHandoff.sourceVersion')} · v{n.version}
            </a>
            {' · '}
            <time>{dateTime(new Date(n.createdAt))}</time>
            {n.withdrawn && <> · {t('submission.withdrawn')}</>}
            {n.decision ? (
              <p>
                {t('workHandoff.' + n.decision)} {n.reason}
              </p>
            ) : (
              <div className={css.buttons}>
                <button type="button" onClick={() => share(n.factId)}>
                  {t('workHandoff.shareVersion')}
                </button>
                <button type="button" onClick={() => keep(n.id)}>
                  {t('workHandoff.keepVersion')}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {read.data?.next && (
        <button type="button" onClick={() => setBefore(read.data!.next)}>
          {t('project.overview.loadMore')}
        </button>
      )}
      {before && (
        <button type="button" onClick={() => setBefore(null)}>
          {t('project.back')}
        </button>
      )}
    </section>
  )
}
