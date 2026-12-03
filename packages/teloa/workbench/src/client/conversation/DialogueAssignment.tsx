import { environmentLabel } from '../environments/environment-label.ts'
import { useState } from 'react'
import type {
  ConversationPlace,
  DialogueTaskBatchReceipt,
  DialogueTaskBatchTargets,
  DialogueTaskLink,
  VisibleMessage,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { directoryLink } from '../work/directory-route.ts'
import { useDirectoryPages } from '../work/directory-data.ts'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import css from '../projects/ProjectWorkspace.module.css'

export function DialogueAssignment({
  conversation,
  message,
  place,
  session,
  revision,
  close,
}: {
  conversation: string
  message: VisibleMessage
  place: ConversationPlace
  session: string
  revision: number
  close: () => void
}) {
  const { t } = useI18n(),
    write = useWorkbenchWrite(session, 'conversation-task')
  const source = '/conversations/' + conversation + '/messages/' + message.id
  const path = source + '/tasks'
  const batches = source + '/task-batches'
  const [attempt, setAttempt] = useState(0)
  const list = useDirectoryPages<DialogueTaskLink>(path, revision + attempt)
  const availableTargets = useBusinessRead<DialogueTaskBatchTargets>(batches, revision)
  const [batch, setBatch] = useState<string[]>([])
  const [accepted, setAccepted] = useState(false)
  const employee = place.employee
  const team = employee?.teamId ?? place.teamId ?? place.teams.find((team) => team.isGeneral)?.id
  const data = availableTargets.data
  const targets =
    data?.conversationId === conversation &&
    data.messageId === message.id &&
    data.revision === place.revision &&
    data.teamId === team
      ? data.employees
      : []
  const selected = place.environments.find((item) => item.id === place.environmentId)
  const privatePlace =
    !employee && selected?.available && place.directory
      ? { environmentId: selected.id, directory: place.directory, revision: place.revision }
      : null
  const batchAvailable =
    batch.length >= 2 && batch.every((id) => targets.some((candidate) => candidate.id === id))
  const available = batch.length ? batchAvailable : (employee?.available ?? !!privatePlace)
  const [title, setTitle] = useState(''),
    [goal, setGoal] = useState(message.body.length <= 8000 ? message.body : ''),
    [criteria, setCriteria] = useState('')
  async function submit() {
    const brief = {
      title: title.trim(),
      goal: goal.trim(),
      criteria: criteria.trim(),
    }
    if (batch.length) {
      if (!data || !batchAvailable) return
      const command = {
        ...brief,
        teamId: data.teamId,
        expectedRevision: data.revision,
        employeeIds: batch,
      }
      const saved = await write.withRequest(batches, command, async (requestId, retrying) => {
        let receipt: DialogueTaskBatchReceipt | undefined
        if (retrying) {
          try {
            receipt = await teamRequest<DialogueTaskBatchReceipt>(batches + '/' + requestId)
          } catch (error) {
            if (
              !(error instanceof TeamRequestError) ||
              error.status !== 404 ||
              error.message !== 'conversation_task_batch_not_found'
            )
              throw error
          }
        }
        receipt ??= await teamRequest<DialogueTaskBatchReceipt>(batches, 'POST', {
          ...command,
          requestId,
        })
        if (
          receipt.requestId !== requestId ||
          receipt.conversationId !== conversation ||
          receipt.messageId !== message.id ||
          receipt.teamId !== data.teamId ||
          !Array.isArray(receipt.tasks) ||
          receipt.tasks.length !== batch.length ||
          receipt.tasks.some((task, i) => !task.taskId || task.employeeId !== batch[i]) ||
          new Set(receipt.tasks.map((task) => task.taskId)).size !== batch.length
        )
          throw Error(t('place.messageUnconfirmed'))
        return receipt
      })
      if (saved) {
        setAccepted(true)
        setAttempt((count) => count + 1)
      }
      return
    }
    const saved = await write.send<{ taskId: string; teamId: string }>(path, {
      ...brief,
      ...(privatePlace ? { place: privatePlace } : {}),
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
      {accepted ? (
        <p role="status">{t('group.task.batchAccepted')}</p>
      ) : (
        <form
          className={css.form}
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <p>
            {t('task.form.owner')} ·{' '}
            {batch.length
              ? targets
                  .filter((candidate) => batch.includes(candidate.id))
                  .map((candidate) => candidate.name)
                  .join(', ')
              : (employee?.name ?? t('workspaceModel.assistant'))}
            {employee?.projectTitle && ' · ' + employee.projectTitle}
          </p>
          {!employee && (
            <p>
              {place.teams.find((team) =>
                place.teamId ? team.id === place.teamId : team.isGeneral,
              )?.name ?? t('place.generalTeam')}
              {selected?.profile && ' · ' + environmentLabel(t, selected, place.environments)}
              {place.directory && (
                <>
                  {' '}
                  · <bdi>{place.directory}</bdi>
                </>
              )}
            </p>
          )}
          {(targets.length >= 2 || batch.length > 0) && (
            <details>
              <summary>{t('dialogue.task.sameTeam')}</summary>
              <fieldset disabled={write.busy}>
                <legend>{t('dialogue.task.chooseEmployees')}</legend>
                {targets.map((target) => {
                  const checked = batch.includes(target.id)
                  return (
                    <label key={target.id}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!checked && batch.length >= 20}
                        onChange={() =>
                          setBatch((items) =>
                            checked
                              ? items.filter((id) => id !== target.id)
                              : [...items, target.id],
                          )
                        }
                      />
                      {target.name}
                    </label>
                  )
                })}
                {batch.length > 0 && !batchAvailable && (
                  <button type="button" onClick={() => setBatch([])}>
                    {t('p5.cancel')}
                  </button>
                )}
              </fieldset>
            </details>
          )}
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
          {!available && !batch.length && (
            <p role="status">
              {t(employee ? 'employeeDialogue.unavailable' : 'place.unavailable')}
            </p>
          )}
          {write.error && (
            <p role="alert">
              {write.error === 'node_assistant_report_capability_required'
                ? t('place.reportUpgrade')
                : write.error === 'context_revision_changed'
                  ? t('place.changed')
                  : write.error}
            </p>
          )}
          <footer>
            <button type="button" onClick={close} disabled={write.busy}>
              {t('task.form.cancel')}
            </button>
            <button
              className={css.primary}
              type="submit"
              disabled={
                !available || write.busy || !title.trim() || !goal.trim() || !criteria.trim()
              }
            >
              {t('task.form.createTask')}
            </button>
          </footer>
        </form>
      )}
    </ContextDrawer>
  )
}
