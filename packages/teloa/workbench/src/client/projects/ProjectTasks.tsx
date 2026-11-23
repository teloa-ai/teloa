import { useState } from 'react'
import { Plus } from 'lucide-react'
import type { ProjectDetail, TaskDirectoryRow } from '@teloa/protocol'
import { useDirectoryPages } from '../work/directory-data.ts'
import { directoryLink } from '../work/directory-route.ts'
import { taskStateLabel } from '../work/TaskList.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { RequestStatus } from '../business/read.tsx'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import css from './ProjectWorkspace.module.css'

export function ProjectTasks({
  project,
  scope,
  revision,
  refresh,
}: {
  project: ProjectDetail
  scope: string
  revision: number
  refresh: () => void
}) {
  const { t } = useI18n(),
    list = useDirectoryPages<TaskDirectoryRow>('/api/work/tasks?project=' + project.id, revision)
  const eligible = project.members.filter((m) => m.status === 'active' && !m.teamArchived)
  const write = useWorkbenchWrite(scope, 'project')
  const [base, setBase] = useState<number | null>(null),
    [title, setTitle] = useState(''),
    [goal, setGoal] = useState(''),
    [criteria, setCriteria] = useState(''),
    [employee, setEmployee] = useState('')
  const available = !['completed', 'archived'].includes(project.state) && eligible.length > 0
  const close = () => setBase(null)
  async function submit() {
    if (
      base === null ||
      base !== project.revision ||
      !available ||
      !eligible.some((m) => m.id === employee)
    )
      return
    const receipt = await write.send<{ taskId: string }>('/api/projects/' + project.id + '/tasks', {
      expectedRevision: base,
      employeeId: employee,
      title,
      goal,
      criteria,
    })
    if (receipt) close()
    refresh()
  }
  return (
    <section className={css.relationSection} aria-label={t('project.tasks')}>
      <header>
        <h3>{t('project.tasks')}</h3>
        <span>{list.page?.total}</span>
        {available && (
          <button
            type="button"
            onClick={() => {
              setBase(project.revision)
              setTitle('')
              setGoal('')
              setCriteria('')
              setEmployee(eligible.find((m) => m.id === project.leaderId)?.id ?? eligible[0]!.id)
            }}
          >
            <Plus size={16} />
            {t('task.form.createTask')}
          </button>
        )}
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
      {base !== null && (
        <ContextDrawer
          title={t('task.form.createTask')}
          close={close}
          canClose={!write.busy}
          padded
        >
          <form
            className={css.form}
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <label>
              {t('task.form.title')}
              <input
                required
                maxLength={160}
                value={title}
                disabled={write.busy}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              {t('task.form.goal')}
              <textarea
                required
                maxLength={8000}
                value={goal}
                disabled={write.busy}
                onChange={(e) => setGoal(e.target.value)}
              />
            </label>
            <label>
              {t('project.staffing.criteria')}
              <textarea
                required
                maxLength={4000}
                value={criteria}
                disabled={write.busy}
                onChange={(e) => setCriteria(e.target.value)}
              />
            </label>
            <label>
              {t('task.form.owner')}
              <select
                aria-label={t('task.form.owner')}
                required
                value={employee}
                disabled={write.busy}
                onChange={(e) => setEmployee(e.target.value)}
              >
                {eligible.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.teamName} · {m.name}
                  </option>
                ))}
              </select>
            </label>
            {base !== project.revision && available && (
              <button
                type="button"
                onClick={() => {
                  setBase(project.revision)
                  if (!eligible.some((m) => m.id === employee)) setEmployee(eligible[0]!.id)
                }}
              >
                {t('project.staffing.rebase')}
              </button>
            )}
            {write.error && <p role="alert">{write.error}</p>}
            <footer>
              <button type="button" onClick={close} disabled={write.busy}>
                {t('task.form.cancel')}
              </button>
              <button
                className={css.primary}
                type="submit"
                disabled={
                  write.busy ||
                  base !== project.revision ||
                  !available ||
                  !title.trim() ||
                  !goal.trim() ||
                  !criteria.trim()
                }
              >
                {t('task.form.createTask')}
              </button>
            </footer>
          </form>
        </ContextDrawer>
      )}
    </section>
  )
}
