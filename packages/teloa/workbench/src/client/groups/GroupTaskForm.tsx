import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import type {
  GroupDetail,
  GroupMessage,
  GroupMessageTasks,
  GroupTaskBatchReceipt,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useLightDraft } from '../light-dialog-drafts.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { directoryLink } from '../work/directory-route.ts'
import { taskStateLabel } from '../work/TaskList.tsx'
import css from './CollaborationPage.module.css'

interface Draft {
  title: string
  goal: string
  criteria: string
  team: string
  employee: string
  additionalEmployees?: string[]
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
  const [added, setAdded] = useState(false)
  const [listRevision, refreshTasks] = useState(0)
  const cursor = cursors.at(-1)
  const read = useBusinessRead<GroupMessageTasks>(
    path + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''),
    revision + listRevision,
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
  const additional = candidates.filter(
    (candidate) => person && candidate.teamId === person.teamId && candidate.id !== person.id,
  )
  const selected = additional.filter((candidate) =>
    draft.additionalEmployees?.includes(candidate.id),
  )
  const staleSelection = selected.length !== (draft.additionalEmployees?.length ?? 0)
  const prepared = draft.reviewedRevision !== null
  const available =
    !!person &&
    !staleSelection &&
    !!draft.goal.trim() &&
    (!prepared || (!!draft.title.trim() && !!draft.criteria.trim()))
  useEffect(() => {
    if (prepared) titleInput.current?.focus()
  }, [prepared])
  const changed = prepared && read.data && draft.reviewedRevision !== read.data.revision
  function change(fields: Partial<Draft>) {
    edit((prev) => ({ ...prev, ...fields, reviewedRevision: null }))
  }
  function selectTeam(team: string) {
    const selected =
      person && (!team || person.teamId === team)
        ? person
        : candidates.find((p) => p.teamId === team && p.isTeamCoordinator)
    change({ team, employee: selected?.id ?? '', additionalEmployees: [] })
  }
  async function submit() {
    if (!read.data || !available || changed || write.busy) return
    if (!prepared) {
      edit((prev) => ({ ...prev, reviewedRevision: read.data!.revision }))
      return
    }
    const brief = {
      expectedRevision: draft.reviewedRevision,
      title: draft.title.trim(),
      goal: draft.goal.trim(),
      criteria: draft.criteria.trim(),
    }
    if (person && selected.length) {
      const batchPath = path.replace(/\/tasks$/, '/task-batches')
      const employeeIds = [person.id, ...selected.map((p) => p.id)]
      const command = { ...brief, employeeIds, teamId: person.teamId }
      const saved = await write.withRequest(batchPath, command, async (requestId, retrying) => {
        let receipt: GroupTaskBatchReceipt | undefined
        if (retrying) {
          try {
            receipt = await teamRequest<GroupTaskBatchReceipt>(batchPath + '/' + requestId)
          } catch (error) {
            if (
              !(error instanceof TeamRequestError) ||
              error.status !== 404 ||
              error.message !== 'group_task_batch_not_found'
            )
              throw error
          }
        }
        receipt ??= await teamRequest<GroupTaskBatchReceipt>(batchPath, 'POST', {
          ...command,
          requestId,
        })
        if (
          receipt.requestId !== requestId ||
          receipt.groupId !== group.id ||
          receipt.messageId !== message.id ||
          receipt.teamId !== person.teamId ||
          !Array.isArray(receipt.tasks) ||
          receipt.tasks.length !== employeeIds.length ||
          receipt.tasks.some((task, i) => !task.taskId || task.employeeId !== employeeIds[i]) ||
          new Set(receipt.tasks.map((task) => task.taskId)).size !== employeeIds.length
        )
          throw Error(t('place.messageUnconfirmed'))
        return receipt
      })
      if (saved) {
        clear()
        setAdded(true)
        setCursors([])
        refreshTasks((value) => value + 1)
      }
      return
    }
    const saved = await write.send<{ taskId: string; teamId: string }>(path, {
      ...brief,
      employeeId: draft.employee,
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
              {selected.map((candidate) => (
                <strong key={candidate.id}>{candidate.name}</strong>
              ))}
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
              <select value={draft.team} onChange={(e) => selectTeam(e.target.value)}>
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
                onChange={(e) => change({ employee: e.target.value, additionalEmployees: [] })}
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
            {additional.length > 0 && (
              <fieldset>
                <legend>{t('group.task.additionalEmployees')}</legend>
                {additional.map((candidate) => {
                  const checked = draft.additionalEmployees?.includes(candidate.id) ?? false
                  return (
                    <label key={candidate.id}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!checked && selected.length >= 19}
                        onChange={() =>
                          change({
                            additionalEmployees: checked
                              ? (draft.additionalEmployees ?? []).filter(
                                  (id) => id !== candidate.id,
                                )
                              : [...(draft.additionalEmployees ?? []), candidate.id],
                          })
                        }
                      />
                      {candidate.name}
                    </label>
                  )
                })}
              </fieldset>
            )}
            <p className={css.hint}>{t('group.task.targetHint')}</p>
          </details>
        )}
        {(changed || staleSelection) && <p role="alert">{t('group.task.membersChanged')}</p>}
        {write.error && <p role="alert">{write.error}</p>}
        {added && <p role="status">{t('group.task.batchAccepted')}</p>}
        {!!read.data?.tasks.length && (
          <section>
            <h3>{t('project.tasks')}</h3>
            <ul>
              {read.data.tasks.map((task) => (
                <li key={task.id}>
                  <a href={directoryLink('tasks', { item: task.id, team: task.teamId })}>
                    {task.title}
                  </a>
                  {' · '}
                  {task.employeeName ? task.employeeName + ' · ' : null}
                  {taskStateLabel(task.state, t)}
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
                change({ additionalEmployees: selected.map((candidate) => candidate.id) })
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
