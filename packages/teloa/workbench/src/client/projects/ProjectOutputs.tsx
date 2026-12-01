import type { ProjectDetail, ProjectTaskReport, PublicationRow } from '@teloa/protocol'
import { publicationLink } from '../artifacts/publication-requests.ts'
import { RequestStatus } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useMousePress } from '../use-mouse-press.ts'
import { useDirectoryPages } from '../work/directory-data.ts'
import { directoryLink } from '../work/directory-route.ts'
import css from './ProjectWorkspace.module.css'

export function ProjectMetrics({ project }: { project: ProjectDetail }) {
  const { t, number, percent } = useI18n()
  const { progress, outputs } = project
  if (!progress || !outputs) return null
  const { completed, total, attention } = progress
  return (
    <dl className={css.metrics} data-project-metrics>
      <div>
        <dt>{t('project.progress')}</dt>
        <dd>
          {total ? percent(completed / total, { maximumFractionDigits: 0 }) : '—'}
          <small>{t('project.progressCount', { done: completed, total })}</small>
        </dd>
        {total > 0 && <progress max={total} value={completed} aria-label={t('project.progress')} />}
      </div>
      <div>
        <dt>{t('task.table.attention')}</dt>
        <dd>{number(attention)}</dd>
      </div>
      <div>
        <dt>{t('project.artifacts')}</dt>
        <dd>{number(outputs.reports + outputs.availableCopies)}</dd>
      </div>
    </dl>
  )
}

export function ProjectOutputs({
  project,
  counts,
  revision,
  refresh,
}: {
  project: string
  counts: ProjectDetail['outputs'] | undefined
  revision: number
  refresh: () => void
}) {
  const { t, number } = useI18n()
  const reportPagePress = useMousePress()
  const copyPagePress = useMousePress()
  const reports = useDirectoryPages<ProjectTaskReport>(
    '/api/projects/' + project + '/reports',
    revision,
    {
      preserveVisibleRange: true,
    },
  )
  const copies = useDirectoryPages<PublicationRow>(
    '/api/publications?' +
      new URLSearchParams({ kind: 'project', target: project, source: 'artifact' }),
    revision,
    { preserveVisibleRange: true, cursorParameter: 'before' },
  )
  const reportError =
    reports.error ??
    (reports.page?.items.some((row) => row?.projectId !== project)
      ? t('task.directory.responseMismatch')
      : undefined)
  const copyError =
    copies.error ??
    (copies.page?.items.some((row) => row?.target?.kind !== 'project' || row.target.id !== project)
      ? t('task.directory.responseMismatch')
      : undefined)
  const tasks = reportError ? undefined : reports.page
  const published = copyError ? undefined : copies.page
  const count =
    counts && reports.fresh && copies.fresh && tasks && published
      ? counts.reports + counts.availableCopies + counts.withdrawnCopies
      : undefined
  return (
    <section className={css.relationSection} aria-label={t('project.artifacts')}>
      <header>
        <h3>{t('project.artifacts')}</h3>
        {count !== undefined && <span>{number(count)}</span>}
      </header>
      {!tasks && <RequestStatus error={reportError} retry={refresh} />}
      {!!tasks?.items.length && (
        <ul>
          {tasks.items.map((row) => (
            <li key={row.id}>
              <div>
                <a
                  className={css.itemOpen}
                  data-project-item={row.id}
                  href={directoryLink('tasks', {
                    project,
                    team: row.teamId,
                    item: row.taskId,
                    report: String(row.version),
                  })}
                >
                  {row.title}
                </a>
                <small>
                  {t('delivery.' + row.status)} · {t('project.fromTask')} · {row.teamName} · v
                  {number(row.version)}
                </small>
              </div>
            </li>
          ))}
        </ul>
      )}
      {tasks?.next && (
        <button
          type="button"
          disabled={reports.loadingMore}
          {...reportPagePress}
          onClick={() => void reports.more()}
        >
          {t('project.overview.loadMore')}
        </button>
      )}
      {!published && <RequestStatus error={copyError} retry={refresh} />}
      {!!published?.items.length && (
        <ul aria-label={t('library.publications')}>
          {published.items.map((row) => (
            <li key={row.id}>
              <div>
                <a
                  className={css.itemOpen}
                  data-project-item={row.id}
                  href={publicationLink(row.id)}
                >
                  {row.title}
                </a>
                <small>
                  {t(
                    row.withdrawnAt
                      ? 'artifact.publication.withdrawn'
                      : 'artifact.publication.success',
                  )}{' '}
                  · {row.targetName} · v{number(row.version)}
                </small>
              </div>
            </li>
          ))}
        </ul>
      )}
      {published?.next && (
        <button
          type="button"
          disabled={copies.loadingMore}
          {...copyPagePress}
          onClick={() => void copies.more()}
        >
          {t('artifact.publication.more')}
        </button>
      )}
      {count === 0 && <p className={css.muted}>{t('project.noneLinked')}</p>}
    </section>
  )
}
