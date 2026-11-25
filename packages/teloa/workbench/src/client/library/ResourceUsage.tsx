import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { MaterialUsage } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { projectLink } from '../projects/route.ts'
import { groupLink } from '../groups/route.ts'
import { directoryLink } from '../work/directory-route.ts'
import { useDirectoryPages } from '../work/directory-data.ts'
import css from '../conversation/overview/ResourceCitationHistory.module.css'

function openUsage(item: MaterialUsage) {
  switch (item.kind) {
    case 'conversation':
      return (
        '#' +
        new URLSearchParams({
          conversation: item.targetId,
          message: item.messageId,
          materialSource: item.sourceId,
        })
      )
    case 'project':
      return projectLink(item.targetId, null, item.shareId)
    case 'group':
      return groupLink(item.targetId, item.messageId)
    case 'task':
      return directoryLink('tasks', { team: item.teamId, item: item.targetId })
    case 'employee':
      return '#employees?' + new URLSearchParams({ team: item.teamId, employee: item.targetId })
  }
}

function UsageRows({
  path,
  revision,
  section,
}: {
  path: string
  revision: number
  section: 'conversations' | 'work'
}) {
  const { t } = useI18n(),
    [retry, again] = useState(0)
  const { page, fresh, error, more, loadingMore } = useDirectoryPages<MaterialUsage>(
    path + '?section=' + section,
    revision + retry,
    { preserveVisibleRange: true },
  )
  if (error)
    return (
      <p role="alert">
        {t('library.sourceReadFailed')}{' '}
        <button type="button" onClick={() => again((v) => v + 1)}>
          {t('common.retry')}
        </button>
      </p>
    )
  if (!fresh || !page) return <p role="status">{t('knowledge.ui.085')}</p>
  if (!page.items.length)
    return (
      <p className={css.hint}>
        {t(section === 'work' ? 'library.noRelatedWork' : 'library.noCitations')}
      </p>
    )
  return (
    <>
      {page.items.map((item) => (
        <div key={item.id} className={css.reference}>
          <button
            type="button"
            onClick={() => {
              location.hash = openUsage(item)
            }}
          >
            {item.title}
          </button>
          <span>
            {item.kind === 'group'
              ? t('library.groupCitation', { version: item.version, count: item.count })
              : item.kind === 'conversation'
                ? 'v' + item.version
                : t(
                    item.kind === 'employee'
                      ? 'library.assignedEmployee'
                      : item.kind === 'project'
                        ? 'navigation.projects'
                        : 'navigation.tasks',
                  ) +
                  ' · v' +
                  item.version}
          </span>
        </div>
      ))}
      {page.next && (
        <button type="button" disabled={loadingMore} onClick={() => void more()}>
          {t('knowledge.ui.102')}
        </button>
      )}
    </>
  )
}

/** The personal reader opens original-message and work destinations separately, as in the source UI. */
export function ResourceUsage({
  documentId,
  revision,
  localFile,
}: {
  documentId: string
  revision: number
  localFile: boolean
}) {
  const { t } = useI18n(),
    [retry, again] = useState(0)
  const [expanded, expand] = useState(false)
  const path = '/api/material-library/' + encodeURIComponent(documentId) + '/usage'
  const panel = (
    <section data-material-usage className={css.root} aria-label={t('library.citedIn')}>
      <header className={css.usageHeader}>
        <h3>{t('library.citedIn')}</h3>
        <button
          type="button"
          aria-label={t('library.refreshCitations')}
          onClick={() => again((v) => v + 1)}
        >
          <RefreshCw size={14} />
        </button>
      </header>
      <p className={css.hint}>{t('library.citationHint')}</p>
      <UsageRows path={path} revision={revision + retry} section="conversations" />
      <h3>{t('library.relatedWork')}</h3>
      <UsageRows path={path} revision={revision + retry} section="work" />
    </section>
  )
  if (!localFile) return panel
  return (
    <details onToggle={(event) => expand(event.currentTarget.open)}>
      <summary>{t('library.usage')}</summary>
      {expanded && panel}
    </details>
  )
}
