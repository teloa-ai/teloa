import { useState } from 'react'
import type { AssignmentControl, TaskDirectoryRow } from '@teloa/protocol'
import { projectLink } from '../projects/route.ts'
import { businessLink } from '../business/route.ts'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { TaskMaterialReferences } from './TaskMaterialReferences.tsx'
import { TaskResponsibilityPanel } from './TaskResponsibility.tsx'
import { TaskSkillFacts } from './TaskSkillFacts.tsx'
import { TaskCompletion } from './TaskCompletion.tsx'
import { EmployeeApiWorkPanel } from '../integrations/EmployeeApiWorkPanel.tsx'
import { CrossTeamHandoffs } from './handoffs/CrossTeamHandoffs.tsx'
import { TaskExecutions } from './TaskExecutions.tsx'
import { WorkBudgetPanel } from './WorkBudgetPanel.tsx'
import { directoryLink } from './directory-route.ts'
import { taskOwnerLabel, taskStateLabel } from './TaskList.tsx'
import css from './TaskPage.module.css'
export function TaskDetail({
  task,
  handoff,
  reportVersion,
  through,
  revision,
  session,
  refresh,
}: {
  task: TaskDirectoryRow
  handoff: string | null
  reportVersion: number | null
  through: string | null
  revision: number
  session: string
  refresh: () => void
}) {
  const { t } = useI18n(),
    [reason, setReason] = useState(''),
    [action, setAction] = useState<AssignmentControl['action'] | null>(null)
  const [pending, setPending] = useState<AssignmentControl>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const label = (k: AssignmentControl['action']) =>
    t(
      k === 'pause'
        ? 'task.detail.action.pause'
        : k === 'resume'
          ? 'task.detail.action.resume'
          : 'task.detail.action.cancel',
      { demo: '' },
    )
  const closed = ['completed', 'cancelled'].includes(task.state)
  async function submit() {
    if (!action || !reason.trim() || busy) return
    const input = pending ?? { requestId: crypto.randomUUID(), action, reason: reason.trim() }
    setBusy(true)
    setPending(input)
    setError('')
    try {
      await teamRequest(
        '/api/teams/' + task.teamId + '/assignments/' + task.id + '/control',
        'POST',
        input,
      )
      setReason('')
      setAction(null)
      setPending(undefined)
    } catch (e) {
      setError((e as Error).message)
      if (e instanceof TeamRequestError && e.status >= 400 && e.status < 500) setPending(undefined)
    } finally {
      setBusy(false)
      refresh()
    }
  }
  const basis =
    task.factId && task.recordVersionId
      ? { factId: task.factId, recordVersionId: task.recordVersionId }
      : task.occurrence && task.planId
        ? { planId: task.planId, occurrenceId: task.occurrence.id }
        : task.briefId
          ? { briefId: task.briefId }
          : null
  if (through && basis)
    return (
      <TaskCompletion
        team={task.teamId}
        taskId={task.id}
        initialVersion={reportVersion}
        through={through}
        basis={basis}
      />
    )
  return (
    <>
      <header className={css.pageHeader}>
        <div>
          <h2>{task.title}</h2>
          <p>
            {task.teamName} · {taskStateLabel(task.state, t)}
          </p>
        </div>
      </header>
      {task.goal && <p>{task.goal}</p>}
      {task.templateVersionId && (
        <TaskSkillFacts team={task.teamId} task={task.id} revision={revision} />
      )}
      {task.briefKind === 'external' && (
        <EmployeeApiWorkPanel taskId={task.id} revision={revision} session={session} />
      )}
      {task.criteria && (
        <div>
          <h3>{t('project.staffing.criteria')}</h3>
          <p>{task.criteria}</p>
        </div>
      )}
      {task.employeeId &&
      (task.planId || task.briefId) &&
      task.briefKind !== 'handoff' &&
      task.briefKind !== 'external' ? (
        <TaskResponsibilityPanel
          key={session + ':' + task.id}
          task={task}
          revision={revision}
          session={session}
          refresh={refresh}
        />
      ) : (
        <dl>
          <dt>{t('task.detail.currentOwnerLabel')}</dt>
          <dd>{taskOwnerLabel(task, t)}</dd>
        </dl>
      )}
      <div className={css.buttons}>
        {task.sourceConversationId && (
          <a
            href={
              '#conversation=' +
              task.sourceConversationId +
              (task.sourceMessageId ? '&message=' + task.sourceMessageId : '')
            }
          >
            {t('memory.messageSource')}
          </a>
        )}
        {task.projectId && <a href={projectLink(task.projectId)}>{t('project.overview.title')}</a>}
        {task.occurrence && (
          <>
            <dt>{t('planWork.trigger')}</dt>
            <dd>
              <time dateTime={task.occurrence.scheduledAt}>
                {task.occurrence.localTime} · {task.occurrence.timezone}
              </time>
              {task.occurrence.missedCount > 0 && (
                <> · {t('work.cadence.clockGap', { count: task.occurrence.missedCount })}</>
              )}
            </dd>
          </>
        )}
        {task.recordId && (
          <a
            href={businessLink(new URLSearchParams(), {
              team: task.teamId,
              section: 'data',
              record: task.recordId,
              version: task.recordVersionId,
              fact: task.factId,
              task: task.id,
            })}
          >
            {t('planWork.businessRecords')}
          </a>
        )}
        {task.planId && (
          <a href={directoryLink('plans', { item: task.planId, team: task.teamId })}>
            {t('continuous.detail.planTitle')}
          </a>
        )}
      </div>
      {(task.planId || task.briefId) && !closed && (
        <section className={css.block}>
          <div className={css.buttons}>
            {(task.state === 'paused' || task.state === 'blocked' || task.state === 'waiting'
              ? (['resume', 'cancel'] as const)
              : (['pause', 'cancel'] as const)
            ).map((k) => (
              <button
                type="button"
                key={k}
                disabled={!!pending}
                onClick={() => {
                  setError('')
                  setAction(k)
                }}
              >
                {label(k)}
              </button>
            ))}
          </div>
          {action && (
            <form
              className={css.form}
              onSubmit={(e) => {
                e.preventDefault()
                void submit()
              }}
            >
              <label>
                {t('work.controlReason')}
                <textarea
                  required
                  maxLength={2048}
                  readOnly={!!pending}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <button type="submit" disabled={busy || !reason.trim()}>
                {label(action)}
              </button>
              {!pending && (
                <button
                  type="button"
                  onClick={() => {
                    setAction(null)
                    setReason('')
                  }}
                >
                  {t('task.form.cancel')}
                </button>
              )}
            </form>
          )}
          {error && <p role="alert">{error}</p>}
        </section>
      )}
      {(task.planId || task.briefId) && (
        <CrossTeamHandoffs
          task={task}
          initialHandoff={handoff}
          revision={revision}
          refresh={refresh}
        />
      )}
      {task.employeeId && (task.planId || task.briefId) && (
        <TaskMaterialReferences
          key={task.id + ':' + task.employeeId}
          team={task.teamId}
          taskId={task.id}
          employee={task.employeeId}
          revision={revision}
          closed={closed}
          refresh={refresh}
        />
      )}
      <TaskExecutions task={task} revision={revision} />
      {basis && (
        <TaskCompletion
          team={task.teamId}
          initialVersion={reportVersion}
          taskId={task.id}
          basis={basis}
        />
      )}
      {(task.planId || task.briefId) && <WorkBudgetPanel team={task.teamId} taskId={task.id} />}
    </>
  )
}
