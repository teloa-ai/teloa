import { useState } from 'react'
import type { DialogueEmployee, DialogueTaskLink, VisibleMessage } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { directoryLink } from '../work/directory-route.ts'
import { useDirectoryPages } from '../work/directory-data.ts'
import css from '../projects/ProjectWorkspace.module.css'

export function DialogueAssignment({
  conversation,
  message,
  employee,
  session,
  revision,
  close,
}: {
  conversation: string
  message: VisibleMessage
  employee: DialogueEmployee
  session: string
  revision: number
  close: () => void
}) {
  const { t } = useI18n(),
    write = useWorkbenchWrite(session, 'conversation-task')
  const path = '/conversations/' + conversation + '/messages/' + message.id + '/tasks'
  const list = useDirectoryPages<DialogueTaskLink>(path, revision)
  const [title, setTitle] = useState(''),
    [goal, setGoal] = useState(message.body.length <= 8000 ? message.body : ''),
    [criteria, setCriteria] = useState('')
  async function submit() {
    const saved = await write.send<{ taskId: string; teamId: string }>(path, {
      title: title.trim(),
      goal: goal.trim(),
      criteria: criteria.trim(),
    })
    if (saved) {
      close()
      location.hash = directoryLink('tasks', { item: saved.taskId, team: saved.teamId })
    }
  }
  return (
    <ContextDrawer
      title={t('task.form.createTask')}
      close={close}
      canClose={!write.busy}
      padded
      className={css.dialog!}
    >
      {list.error && <RequestStatus error={list.error} />}
      {list.page && list.page.items.length > 0 && (
        <section>
          <h3>{t('project.tasks')}</h3>
          <ul>
            {list.page.items.map((item) => (
              <li key={item.id}>
                <a href={directoryLink('tasks', { item: item.id, team: item.teamId })}>
                  {item.title}
                </a>
              </li>
            ))}
          </ul>
          {list.page.next && (
            <button type="button" onClick={() => void list.more()}>
              {t('plan.directory.more')}
            </button>
          )}
        </section>
      )}
      <form
        className={css.form}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <p>
          {t('task.form.owner')} · {employee.name}
          {employee.projectTitle && ' · ' + employee.projectTitle}
        </p>
        <label>
          {t('task.form.title')}
          <input
            required
            maxLength={160}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={write.busy}
          />
        </label>
        <label>
          {t('task.form.goal')}
          <textarea
            required
            maxLength={8000}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            disabled={write.busy}
          />
        </label>
        <label>
          {t('project.staffing.criteria')}
          <textarea
            required
            maxLength={4000}
            value={criteria}
            onChange={(e) => setCriteria(e.target.value)}
            disabled={write.busy}
          />
        </label>
        {!employee.available && <p role="status">{t('employeeDialogue.unavailable')}</p>}
        {write.error && <p role="alert">{write.error}</p>}
        <footer>
          <button type="button" onClick={close} disabled={write.busy}>
            {t('task.form.cancel')}
          </button>
          <button
            className={css.primary}
            type="submit"
            disabled={
              !employee.available || write.busy || !title.trim() || !goal.trim() || !criteria.trim()
            }
          >
            {t('task.form.createTask')}
          </button>
        </footer>
      </form>
    </ContextDrawer>
  )
}
