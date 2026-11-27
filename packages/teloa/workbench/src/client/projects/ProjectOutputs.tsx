import type { ProjectTaskReport, PublicationRow } from '@teloa/protocol'
import { publicationLink } from '../artifacts/publication-requests.ts'
import { RequestStatus } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import { directoryLink } from '../work/directory-route.ts'
import css from './ProjectWorkspace.module.css'

export function ProjectOutputs({
  project,
  revision,
  refresh,
}: {
  project: string
  revision: number
  refresh: () => void
}) {
  const { t, number } = useI18n()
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
  const tasks = reports.fresh ? reports.page : undefined
  const published = copies.fresh ? copies.page : undefined
  const count = tasks && published ? tasks.total + published.items.length : undefined
  return (
    <section className={css.relationSection} aria-label={t('project.artifacts')}>
      <header>
        <h3>{t('project.artifacts')}</h3>
        {count !== undefined && (
          <span>
            {number(count)}
            {published?.next && '+'}
          </span>
        )}
      </header>
      {(!tasks || reports.error) && <RequestStatus error={reports.error} retry={refresh} />}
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
        <button type="button" disabled={reports.loadingMore} onClick={() => void reports.more()}>
          {t('project.overview.loadMore')}
        </button>
      )}
      {(!published || copies.error) && <RequestStatus error={copies.error} retry={refresh} />}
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
        <button type="button" disabled={copies.loadingMore} onClick={() => void copies.more()}>
          {t('artifact.publication.more')}
        </button>
      )}
      {count === 0 && <p className={css.muted}>{t('project.noneLinked')}</p>}
    </section>
  )
}
