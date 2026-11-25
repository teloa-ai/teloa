import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { GroupArtifactEntry } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, scopePath } from '../business/read.tsx'
import { WorkArtifactCard } from '../conversation/overview/WorkArtifactCard.tsx'
import css from '../conversation/overview/ConversationWorkOverview.module.css'
import { useI18n } from '../i18n/provider.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'

export function GroupWorkResults({
  root,
  employee,
  revision,
  preview,
  source,
  close,
}: {
  root: string
  employee: string | null
  revision: number
  preview: (row: GroupArtifactEntry) => void
  source: (message: string) => void
  close: () => void
}) {
  const { t, time } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const path = root + '/published-artifacts'
  const current = useDirectoryPages<GroupArtifactEntry>(scopePath(path, employee), revision)
  const earlier = useDirectoryPages<GroupArtifactEntry>(
    scopePath(path, employee, { history: 'earlier' }),
    revision,
  )
  function cards(read: typeof current) {
    if (!read.fresh || read.error) return <RequestStatus error={read.error} />
    return (
      <>
        <div className={css.artifacts}>
          {read.page?.items.map((row) => (
            <div key={row.id}>
              <WorkArtifactCard
                label={row.title}
                detail={
                  <>
                    v{row.version} ·{' '}
                    {row.author.kind === 'owner'
                      ? t('collaboration.message.self')
                      : (row.author.name ?? t('collaboration.message.historicalMember'))}{' '}
                    · {row.targetName}
                  </>
                }
                onPreview={() => preview(row)}
              />
              <div className={css.workMeta}>
                <button
                  type="button"
                  className={css.textButton}
                  onClick={() => source(row.messageId)}
                >
                  {t('collaboration.results.sourceMessage')}
                </button>
                <time dateTime={row.createdAt}>{time(row.createdAt)}</time>
              </div>
            </div>
          ))}
        </div>
        {read.page?.next && (
          <button
            type="button"
            className={css.textButton}
            disabled={read.loadingMore}
            onClick={() => void read.more()}
          >
            {t('group.messages.moreResults')}
          </button>
        )}
      </>
    )
  }
  return (
    <ContextDrawer title={t('collaboration.view.results')} close={close} padded titleHidden>
      <section className={css.section}>
        <h2 className={css.heading}>
          {t('collaboration.view.results')}
          {current.fresh && !!current.page?.total && (
            <span className={css.count}>{current.page.total}</span>
          )}
        </h2>
        {current.fresh && current.page?.total === 0 ? (
          <p className={css.note}>{t('collaboration.view.resultsEmpty')}</p>
        ) : (
          cards(current)
        )}
        {earlier.fresh && earlier.page && earlier.page.total > 0 ? (
          <details
            className={css.history}
            open={expanded}
            onToggle={(event) => setExpanded(event.currentTarget.open)}
          >
            <summary>
              <ChevronRight size={14} />
              {t('knowledge.ui.035')} · {earlier.page.total}
            </summary>
            {expanded && cards(earlier)}
          </details>
        ) : (
          earlier.error && <RequestStatus error={earlier.error} />
        )}
      </section>
    </ContextDrawer>
  )
}
