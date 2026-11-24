import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { TaskDirectoryRow } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import { ArtifactReader } from '../artifacts/ArtifactReader.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import { directoryLink } from '../work/directory-route.ts'
import { taskOwnerLabel, taskStateLabel } from '../work/TaskList.tsx'
import { businessLink, navigate, useBusinessLocation } from './route.ts'
import css from './BusinessTaskList.module.css'

function progressKey(task: TaskDirectoryRow) {
  if (task.acceptedReport) return 'business.tasks.progress.accepted'
  if (task.state === 'awaiting-review') return 'business.tasks.progress.review'
  if (task.executionState === 'needs-review') return 'taskExecution.phase.submissionUnknown'
  if (task.executionState === 'cancelled') return 'business.tasks.progress.stopped'
  if (task.executionState === 'failed') return 'business.tasks.progress.failed'
  if (task.stopping && task.executionState !== 'completed')
    return 'business.tasks.progress.stopping'
  if (task.executionState === 'running') return 'business.tasks.progress.running'
  if (task.executionState === 'completed') return 'status.completed'
  if (task.executionState === 'waiting') return 'status.waiting'
  return task.executionState ? 'business.tasks.progress.pending' : 'business.tasks.progress.none'
}

/** The original business task card, backed by the owner's team or record-scoped directory. */
export function BusinessTaskList({
  team,
  record,
  revision,
}: {
  team: string
  record?: string
  revision: number
}) {
  const { t, dateTime } = useI18n()
  const route = useBusinessLocation()
  const [refreshes, setRefreshes] = useState(0)
  const [selectedReport, preview] = useState<{ task: string; id: string; version: number } | null>(
    null,
  )
  const filters = new URLSearchParams({ team, limit: '20' })
  if (record) filters.set('record', record)
  const read = useDirectoryPages<TaskDirectoryRow>(
    '/api/work/tasks?' + filters,
    revision + refreshes,
    { preserveVisibleRange: true },
  )
  const title = t(record ? 'business.tasks.objectTitle' : 'business.tasks.title')
  const busy = (!read.fresh && !read.error) || read.loadingMore
  const refresh = () => setRefreshes((n) => n + 1)
  return (
    <section
      className={css.card}
      aria-label={title}
      aria-busy={busy}
      data-business-task-list={record ?? team}
    >
      <header className={css.header}>
        <h2>{title}</h2>
        <ToolbarIconButton
          label={t('taskExecution.refresh')}
          icon={RefreshCw}
          disabled={busy}
          onClick={refresh}
        />
      </header>
      <p className={css.hint}>{t('business.tasks.description')}</p>
      {!read.page && !read.error && <p role="status">{t('taskExecution.loading')}</p>}
      {read.error && (
        <div role="alert">
          <p>{t('business.tasks.failed')}</p>
          <button type="button" onClick={refresh}>
            {t('business.records.retry')}
          </button>
        </div>
      )}
      {read.page && !read.error && !read.page.items.length && (
        <p className={css.hint}>{t('business.tasks.empty')}</p>
      )}
      {!!read.page?.items.length && (
        <ul className={css.list}>
          {read.page.items.map((task) => {
            const report = task.acceptedReport
            return (
              <li key={task.id} className={css.row} data-business-task={task.id}>
                <div className={css.details}>
                  <h3>{task.title}</h3>
                  <dl>
                    <div>
                      <dt>{t('task.form.owner')}</dt>
                      <dd>{taskOwnerLabel(task, t)}</dd>
                    </div>
                    <div>
                      <dt>{t('task.status.aria')}</dt>
                      <dd>{taskStateLabel(task.state, t)}</dd>
                    </div>
                    <div>
                      <dt>{t('business.tasks.progress.label')}</dt>
                      <dd>{t(progressKey(task))}</dd>
                    </div>
                    {report && (
                      <div>
                        <dt>{t('business.tasks.artifact.label')}</dt>
                        <dd>
                          {report.title} ·{' '}
                          {t('business.tasks.artifact.version', { version: report.version })}
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt>{t('task.detail.updatedTime')}</dt>
                      <dd>
                        <time dateTime={task.updatedAt}>{dateTime(task.updatedAt)}</time>
                      </dd>
                    </div>
                  </dl>
                </div>
                <div className={css.actions}>
                  <button
                    type="button"
                    onClick={() => {
                      if (report) preview({ task: task.id, id: report.id, version: report.version })
                      else location.hash = directoryLink('tasks', { team, item: task.id })
                    }}
                  >
                    {t(report ? 'business.tasks.artifact.open' : 'business.tasks.openTask')}
                  </button>
                  {task.recordId && task.factId && task.recordVersionId && (
                    <button
                      type="button"
                      onClick={() => {
                        location.hash = businessLink(new URLSearchParams(), {
                          team,
                          section: 'data',
                          record: task.recordId,
                          version: task.recordVersionId,
                          fact: task.factId,
                          task: task.id,
                        })
                      }}
                    >
                      {t('business.tasks.openSource')}
                    </button>
                  )}
                  {record && task.round !== null && (
                    <button
                      type="button"
                      aria-expanded={route.get('task') === task.id}
                      onClick={() =>
                        navigate(route, { task: route.get('task') === task.id ? null : task.id })
                      }
                    >
                      {t('business.tasks.round', { round: task.round })}
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {read.page?.next && (
        <button type="button" disabled={busy || !read.fresh} onClick={() => void read.more()}>
          {t(read.loadingMore ? 'taskExecution.loading' : 'business.tasks.more')}
        </button>
      )}
      {selectedReport && (
        <ArtifactReader
          key={selectedReport.id}
          team={team}
          task={selectedReport.task}
          version={selectedReport.version}
          expectedId={selectedReport.id}
          revision={revision}
          fixed
          close={() => preview(null)}
        />
      )}
    </section>
  )
}
