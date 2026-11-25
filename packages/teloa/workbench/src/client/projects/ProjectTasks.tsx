import type { ProjectDetail, TaskDirectoryRow } from '@teloa/protocol'
import { useDirectoryPages } from '../work/directory-data.ts'
import { directoryLink } from '../work/directory-route.ts'
import { taskStateLabel } from '../work/TaskList.tsx'
import { RequestStatus } from '../business/read.tsx'
import { ProjectTaskEntry } from './ProjectTaskEntry.tsx'
import { useI18n } from '../i18n/provider.tsx'
import css from './ProjectWorkspace.module.css'

export function ProjectTasks({
  project,
  scope,
  team,
  revision,
  refresh,
}: {
  project: ProjectDetail
  scope: string
  team: string
  revision: number
  refresh: () => void
}) {
  const { t } = useI18n(),
    list = useDirectoryPages<TaskDirectoryRow>('/api/work/tasks?project=' + project.id, revision)
  return (
    <section className={css.relationSection} aria-label={t('project.tasks')}>
      <header>
        <h3>{t('project.tasks')}</h3>
        <span>{list.page?.total}</span>
        <a href={directoryLink('tasks', { project: project.id, team })}>
          {t('project.task.directory')}
        </a>
        <ProjectTaskEntry
          key={scope + ':' + project.id}
          project={project}
          scope={scope}
          team=""
          refresh={refresh}
        />
      </header>
      {list.error || !list.page ? (
        <RequestStatus error={list.error} />
      ) : list.page.items.length ? (
        <ul>
          {list.page.items.map((task) => (
            <li key={task.id}>
              <div>
                <a
                  className={css.itemOpen}
                  href={directoryLink('tasks', { item: task.id, team: task.teamId })}
                >
                  {task.title}
                </a>
                <small>
                  {task.teamName} · {task.employeeName} · {taskStateLabel(task.state, t)}
                </small>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className={css.muted}>{t('project.noneLinked')}</p>
      )}
      {list.page?.next && (
        <button type="button" onClick={() => void list.more()}>
          {t('project.overview.loadMore')}
        </button>
      )}
    </section>
  )
}
