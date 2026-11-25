import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import type { GroupDetail, GroupMessage, GroupMessageTasks } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useLightDraft } from '../light-dialog-drafts.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { directoryLink } from '../work/directory-route.ts'
import css from './CollaborationPage.module.css'

interface Draft {
  title: string
  goal: string
  criteria: string
  team: string
  employee: string
  reviewedRevision: number | null
}

export function GroupTaskForm({
  group,
  message,
  scope,
  draftScope,
  revision,
  close,
}: {
  group: GroupDetail
  message: GroupMessage
  scope: string
  draftScope: string
  revision: number
  close: () => void
}) {
  const { t } = useI18n()
  const goalInput = useRef<HTMLTextAreaElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const path = '/api/groups/' + group.id + '/messages/' + message.id + '/tasks'
  const [cursors, setCursors] = useState<string[]>([])
  const cursor = cursors.at(-1)
  const read = useBusinessRead<GroupMessageTasks>(
    path + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''),
    revision,
  )
  const write = useWorkbenchWrite(scope, 'group')
  const authorId = message.author.kind === 'employee' ? message.author.id : ''
  const [draft, edit, clear] = useLightDraft<Draft>(
    'group-task:' + draftScope + ':' + group.id + ':' + message.id,
    () => ({
      goal: message.body.length <= 8000 ? message.body : '',
      title: '',
      criteria: '',
      employee: authorId,
      team: '',
      reviewedRevision: null,
    }),
  )
  const candidates = read.data?.candidates ?? []
  const teams = new Map(candidates.map((person) => [person.teamId, person.teamName]))
  const person = candidates.find(
    (p) => p.id === draft.employee && (!draft.team || p.teamId === draft.team),
  )
  const prepared = draft.reviewedRevision !== null
  const available =
    !!person &&
    !!draft.goal.trim() &&
    (!prepared || (!!draft.title.trim() && !!draft.criteria.trim()))
  useEffect(() => {
    if (prepared) titleInput.current?.focus()
  }, [prepared])
  const changed = prepared && read.data && draft.reviewedRevision !== read.data.revision
  function change(fields: Partial<Draft>) {
    edit((prev) => ({ ...prev, ...fields, reviewedRevision: null }))
  }
  async function submit() {
    if (!read.data || !available || changed || write.busy) return
    if (!prepared) {
      edit((prev) => ({ ...prev, reviewedRevision: read.data!.revision }))
      return
    }
    const saved = await write.send<{ taskId: string; teamId: string }>(path, {
      expectedRevision: draft.reviewedRevision,
      employeeId: draft.employee,
      title: draft.title.trim(),
      goal: draft.goal.trim(),
      criteria: draft.criteria.trim(),
    })
    if (saved) {
      clear()
      close()
      location.hash = directoryLink('tasks', { item: saved.taskId, team: saved.teamId })
    }
  }
  return (
    <ContextDrawer
      title={t('collaboration.task.create')}
      close={close}
      canClose={!write.busy}
      className={clsx(css.dialog, css.lightDrawer, css.taskDrawer)}
      initialFocus={prepared ? titleInput : goalInput}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {!read.data && <RequestStatus error={read.error} />}
        <p className={css.taskContext}>
          <span>{group.name}</span>
          {person && (
            <>
              <span>·</span>
              <span>{person.teamName}</span>
              <strong>{person.name}</strong>
            </>
          )}
        </p>
        <label>
          {t('collaboration.task.goal')}
          <textarea
            ref={goalInput}
            rows={6}
            placeholder={t('group.task.goalExample')}
            required
            maxLength={8000}
            readOnly={prepared}
            value={draft.goal}
            onChange={(e) => change({ goal: e.target.value })}
          />
        </label>
        {prepared && (
          <>
            <label>
              {t('task.form.title')}
              <input
                ref={titleInput}
                required
                maxLength={160}
                disabled={write.busy}
                value={draft.title}
                onChange={(e) => edit({ ...draft, title: e.target.value })}
              />
            </label>
            <label>
              {t('project.staffing.criteria')}
              <textarea
                required
                maxLength={4000}
                disabled={write.busy}
                value={draft.criteria}
                onChange={(e) => edit({ ...draft, criteria: e.target.value })}
              />
            </label>
          </>
        )}
        {!prepared && (
          <details className={css.taskDetails}>
            <summary>{t(person ? 'group.task.adjust' : 'group.task.chooseAssignee')}</summary>
            <label>
              {t('group.task.business')}
              <select
                value={draft.team}
                onChange={(e) =>
                  change({
                    team: e.target.value,
                    employee:
                      person && (!e.target.value || person.teamId === e.target.value)
                        ? person.id
                        : '',
                  })
                }
              >
                <option value="">{t('group.task.allTeams')}</option>
                {Array.from(teams, ([id, name]) => (
                  <option value={id} key={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('collaboration.task.assignee')}
              <select
                value={person?.id ?? ''}
                onChange={(e) => change({ employee: e.target.value })}
              >
                <option value="">{t('collaboration.task.unassigned')}</option>
                {candidates
                  .filter((p) => !draft.team || p.teamId === draft.team)
                  .map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.name} · {p.teamName}
                    </option>
                  ))}
              </select>
            </label>
            <p className={css.hint}>{t('group.task.targetHint')}</p>
          </details>
        )}
        {changed && <p role="alert">{t('group.task.membersChanged')}</p>}
        {write.error && <p role="alert">{write.error}</p>}
        {!!read.data?.tasks.length && (
          <section>
            <h3>{t('project.tasks')}</h3>
            <ul>
              {read.data.tasks.map((task) => (
                <li key={task.id}>
                  <a href={directoryLink('tasks', { item: task.id, team: task.teamId })}>
                    {task.title}
                  </a>
                </li>
              ))}
            </ul>
            {cursors.length > 0 && (
              <button
                type="button"
                className={css.secondary}
                onClick={() => setCursors((pages) => pages.slice(0, -1))}
              >
                {t('group.task.previous')}
              </button>
            )}
            {read.data.next && (
              <button
                type="button"
                className={css.secondary}
                onClick={() => setCursors([...cursors, read.data!.next!])}
              >
                {t('group.messages.moreResults')}
              </button>
            )}
          </section>
        )}
        <footer>
          <span className={css.taskCreateHint}>
            {t(prepared ? 'group.task.dispatchHint' : 'collaboration.task.boundary')}
          </span>
          {prepared && (
            <button
              type="button"
              className={css.secondary}
              disabled={write.busy}
              onClick={() => {
                write.clearError()
                change({})
              }}
            >
              {t('task.detail.reviewCurrent')}
            </button>
          )}
          <button type="button" className={css.secondary} disabled={write.busy} onClick={close}>
            {t('collaboration.form.cancel')}
          </button>
          <button
            type="submit"
            className={css.primary}
            disabled={write.busy || !available || !!changed}
          >
            {t(prepared ? 'group.task.confirmDispatch' : 'collaboration.task.create')}
          </button>
        </footer>
      </form>
    </ContextDrawer>
  )
}
