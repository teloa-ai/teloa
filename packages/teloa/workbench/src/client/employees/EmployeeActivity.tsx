import { useRef, type ReactNode } from 'react'
import type { EmployeeActivityItem, EmployeeActivitySection } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import { taskStateLabel } from '../work/TaskList.tsx'
import { groupLink } from '../groups/route.ts'
import { directoryLink } from '../work/directory-route.ts'
import css from '../TeamPage.module.css'

export function activityPath(path: string, section: EmployeeActivitySection, q = '') {
  return path + '/activity?' + new URLSearchParams({ section, ...(q ? { q } : {}) })
}

export function EmployeeActivity({
  path,
  section,
  revision,
  refresh,
  action,
}: {
  path: string
  section: Exclude<EmployeeActivitySection, 'invitations'>
  revision: number
  refresh: () => void
  action?: ReactNode
}) {
  const { t, number, dateTime } = useI18n()
  const container = useRef<HTMLElement>(null)
  const { page, more, loadingMore, error, fresh } = useDirectoryPages<EmployeeActivityItem>(
    activityPath(path, section),
    revision,
    { preserveVisibleRange: true },
  )
  function entry(row: EmployeeActivityItem) {
    switch (row.kind) {
      case 'task':
        return {
          href: directoryLink('tasks', { item: row.id }),
          detail: [taskStateLabel(row.state, t), row.ownerHandles ? t('home.owner.me') : null]
            .filter(Boolean)
            .join(' · '),
        }
      case 'report':
        return {
          href: directoryLink('tasks', { item: row.taskId, report: String(row.version) }),
          detail:
            t('delivery.versions') +
            ' ' +
            number(row.version) +
            ' · ' +
            t(
              row.status === 'accepted'
                ? 'delivery.accepted'
                : row.status === 'returned'
                  ? 'delivery.returned'
                  : 'delivery.submitted',
            ) +
            ' · ' +
            dateTime(row.createdAt),
        }
      case 'group':
        return {
          href: groupLink(row.id),
          detail: row.coordinator ? t('templateShare.coordinator') : null,
        }
      case 'employee':
        return {
          href:
            '#employees?' +
            new URLSearchParams({ team: row.teamId, employee: row.id, profile: 'collaboration' }),
          detail:
            row.teamName +
            ' · ' +
            t('employeeProfile.sharedTasks', { count: number(row.sharedTasks) }),
        }
    }
  }
  const headings = {
    tasks: 'employeeProfile.allTasks',
    running: 'employeeProfile.running',
    reports: 'employeeProfile.results',
    groups: 'employeeProfile.groups',
    coworkers: 'employeeProfile.coworkers',
  } as const
  const empty = {
    tasks: 'team.work.empty',
    running: 'employeeProfile.noRunning',
    reports: 'employeeProfile.noResults',
    groups: 'employeeProfile.noGroups',
    coworkers: 'employeeProfile.noCoworkers',
  } as const
  return (
    <section ref={container} aria-label={t(headings[section])} tabIndex={-1}>
      <header>
        <h3>{t(headings[section])}</h3>
        {action}
        {page && page.total > 0 && <small>{number(page.total)}</small>}
      </header>
      {error && (
        <p role="alert">
          {t('business.home.directory.failed')}{' '}
          <button
            type="button"
            onClick={() => {
              container.current?.focus({ preventScroll: true })
              refresh()
            }}
          >
            {t('common.retry')}
          </button>
        </p>
      )}
      {!page && !error && <p role="status">{t('business.home.directory.loading')}</p>}
      {page &&
        (page.total ? (
          <div className={css.employeeWork}>
            {page.items.map((row) => {
              const item = entry(row)
              return (
                <a className={css.profileRow} key={row.id} href={item.href}>
                  <strong>{row.title}</strong>
                  {item.detail && <small>{item.detail}</small>}
                </a>
              )
            })}
            {page.next && (
              <button type="button" disabled={!fresh || loadingMore} onClick={() => void more()}>
                {t('common.loadMore')}
              </button>
            )}
          </div>
        ) : (
          <p className={css.muted}>{t(empty[section])}</p>
        ))}
    </section>
  )
}
