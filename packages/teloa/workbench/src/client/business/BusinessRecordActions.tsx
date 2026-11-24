import { useState } from 'react'
import {
  recordAssignment,
  assignmentBudget,
  type AssignmentBudget,
  type PlanBudgetView,
  type AssignmentAction,
  type AssignmentSummary,
  type BusinessFact,
  type DeploymentSession,
  type RecordAssignment,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { TaskCompletion } from '../work/TaskCompletion.tsx'
import { WorkBudgetFields } from '../work/WorkBudgetFields.tsx'
import { WorkBudgetPanel } from '../work/WorkBudgetPanel.tsx'
import { businessLink, navigate, useBusinessLocation } from './route.ts'
import { RequestStatus, useBusinessRead } from './read.tsx'
import base from '../work/TaskPage.module.css'
import css from './BusinessPage.module.css'

function savedRequest(key: string) {
  try {
    const raw = sessionStorage.getItem(key)
    if (raw) {
      const value = recordAssignment.safeParse(JSON.parse(raw))
      if (value.success) return value.data
    }
  } catch {
    /* The open tab can still retry an interrupted request. */
  }
}

/** The original record action form binds its goal and chosen assignee to the exact visible snapshot. */
function ActionForm({
  fact,
  actions,
  sessionId,
}: {
  fact: BusinessFact
  actions: AssignmentAction[]
  sessionId: string
}) {
  const { t, locale } = useI18n(),
    zh = locale.startsWith('zh')
  const key = 'teloa:record-assignment:' + sessionId + ':' + fact.teamId + ':' + fact.id
  const [pending, setPending] = useState<RecordAssignment | undefined>(() => savedRequest(key))
  const [selected, setSelected] = useState(''),
    [plan, setPlan] = useState(''),
    [goal, setGoal] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [revision, setRevision] = useState(0)
  const route = useBusinessLocation()
  const inspected = route.get('task')
  const path = '/api/teams/' + fact.teamId + '/assignments',
    action = actions.find((a) => a.id === selected)
  const defaults = useBusinessRead<PlanBudgetView>(
    plan ? '/api/teams/' + fact.teamId + '/plans/' + plan + '/budget' : null,
  )
  const [chosenBudget, setChosenBudget] = useState<AssignmentBudget>()
  const budget = chosenBudget ?? defaults.data?.assignment
  const assigned = useBusinessRead<{ tasks: AssignmentSummary[] }>(
    path + '?record=' + encodeURIComponent(fact.recordId),
    revision,
    true,
  )
  const detail = useBusinessRead<AssignmentSummary>(
    inspected ? path + '/' + encodeURIComponent(inspected) : null,
    revision,
  )
  const selectedTask = detail.data
  const task =
    selectedTask?.teamId === fact.teamId &&
    selectedTask.recordId !== null &&
    selectedTask.recordId === fact.recordId
      ? selectedTask
      : null
  function remember(request: RecordAssignment | undefined) {
    setPending(request)
    try {
      if (request) sessionStorage.setItem(key, JSON.stringify(request))
      else sessionStorage.removeItem(key)
    } catch {
      /* Keep the in-memory request. */
    }
  }
  async function submit(input: RecordAssignment) {
    remember(input)
    setBusy(true)
    setError('')
    try {
      const task = await teamRequest<AssignmentSummary>(path, 'POST', input)
      remember(undefined)
      navigate(route, { task: task.taskId })
      setSelected('')
      setPlan('')
      setChosenBudget(undefined)
      setGoal('')
      setRevision((r) => r + 1)
    } catch (e) {
      if (e instanceof TeamRequestError && e.status >= 400 && e.status < 500) remember(undefined)
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (!actions.length && !assigned.data?.tasks.length && !pending && !inspected) return null
  return (
    <section aria-label={t('market.industry.resource.business-action')}>
      {error && (
        <p className={base.error} role="alert">
          {t('business.task.failed')} · {error}
        </p>
      )}
      <div className={base.buttons}>
        {actions.map((a) => {
          const available = a.assignees.some((p) => p.available)
          return (
            <button
              key={a.id}
              type="button"
              disabled={!available || !!pending}
              aria-expanded={a.id === selected}
              onClick={() => {
                setSelected(a.id === selected ? '' : a.id)
                setPlan('')
                setChosenBudget(undefined)
                setError('')
              }}
            >
              {a.title}
              {!available && <> · {t('market.industry.directory.needsSetup')}</>}
            </button>
          )
        })}
      </div>
      {pending ? (
        <section className={css.realDataDetail} aria-label={t('business.task.recover')}>
          <p>
            {t('business.task.recoveryPending', {
              type: fact.externalId ?? fact.recordId,
              id: fact.recordId,
              version: fact.version,
            })}
          </p>
          <button type="button" disabled={busy} onClick={() => void submit(pending)}>
            {t('business.task.recover')}
          </button>
        </section>
      ) : (
        action && (
          <section className={css.realDataDetail} aria-label={t('business.task.create')}>
            <header>
              <div>
                <span>
                  {t('business.real.pinnedSnapshotPrefix')} {fact.externalId ?? fact.recordId} · v
                  {fact.version}
                </span>
                <h3>{t('business.task.create')}</h3>
              </div>
            </header>
            <form
              className={base.form}
              onSubmit={(e) => {
                e.preventDefault()
                const choice = action.assignees.find((p) => p.planId === plan && p.available)
                if (choice && budget && assignmentBudget.safeParse(budget).success)
                  void submit({
                    requestId: crypto.randomUUID(),
                    factId: fact.id,
                    planId: choice.planId,
                    action: 'assign',
                    goal: goal.trim(),
                    budget,
                    via: {
                      actionId: action.id,
                      actionVersionId: action.versionId,
                      recordVersionId: fact.recordVersionId,
                      employeeId: choice.employeeId,
                    },
                  })
              }}
            >
              <label>
                {t('business.task.goal')}
                <textarea
                  required
                  rows={3}
                  maxLength={8000}
                  value={goal}
                  placeholder={t('business.task.goalPlaceholder')}
                  onChange={(e) => setGoal(e.target.value)}
                />
              </label>
              <label>
                {t('continuous.form.selectSavedRole')}
                <select
                  required
                  value={plan}
                  onChange={(e) => {
                    setPlan(e.target.value)
                    setChosenBudget(undefined)
                  }}
                >
                  <option value="">{t('continuous.form.selectRole')}</option>
                  {action.assignees.map((p) => (
                    <option key={p.planId} value={p.planId} disabled={!p.available}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {plan &&
                (budget ? (
                  <WorkBudgetFields
                    key={plan}
                    value={budget}
                    onChange={setChosenBudget}
                    legend={t('planWork.budget.newTitle')}
                  />
                ) : (
                  <RequestStatus error={defaults.error} />
                ))}
              <footer className={base.buttons}>
                <button
                  type="submit"
                  disabled={
                    busy || !goal.trim() || !budget || !assignmentBudget.safeParse(budget).success
                  }
                >
                  {t('business.task.create')}
                </button>
              </footer>
            </form>
          </section>
        )
      )}
      <div className={base.buttons}>
        {assigned.data?.tasks.map((task) => (
          <button
            key={task.taskId}
            type="button"
            aria-expanded={task.taskId === inspected}
            onClick={() =>
              navigate(route, { task: task.taskId === inspected ? null : task.taskId })
            }
          >
            {task.title} · {zh ? '第 ' + task.round + ' 轮' : 'Round ' + task.round}
          </button>
        ))}
      </div>
      {inspected &&
        (task ? (
          <section className={css.realDataDetail} data-assignment={task.taskId}>
            <header>
              <h3>{task.title}</h3>
            </header>
            <p>
              {zh ? '任务编号' : 'Task ID'} · {task.taskId}
            </p>
            {task.factId !== fact.id && (
              <a
                href={businessLink(route, {
                  fact: task.factId,
                  version: task.recordVersionId,
                  task: task.taskId,
                })}
              >
                {t('business.task.openDispatchRecord')}
              </a>
            )}
            <TaskCompletion
              key={sessionId + ':' + task.taskId}
              session={sessionId}
              team={fact.teamId}
              taskId={task.taskId}
              basis={{ factId: task.factId, recordVersionId: task.recordVersionId }}
            />
            <WorkBudgetPanel
              key={task.taskId + '-budget'}
              team={fact.teamId}
              taskId={task.taskId}
            />
          </section>
        ) : selectedTask ? (
          <p role="status">{t('business.task.unrelatedRecord')}</p>
        ) : (
          <RequestStatus error={detail.error} />
        ))}
    </section>
  )
}
export function BusinessRecordActions({ fact }: { fact: BusinessFact }) {
  const session = useBusinessRead<DeploymentSession>('/api/session')
  const options = useBusinessRead<{ actions: AssignmentAction[] }>(
    '/api/teams/' +
      fact.teamId +
      '/records/' +
      fact.recordId +
      '/versions/' +
      fact.recordVersionId +
      '/assignment-actions?fact=' +
      encodeURIComponent(fact.id),
  )
  if (!options.data || session.data?.status !== 'signed-in')
    return <RequestStatus error={options.error ?? session.error} />
  return (
    <ActionForm
      key={session.data.sessionId + fact.id}
      sessionId={session.data.sessionId}
      fact={fact}
      actions={options.data.actions}
    />
  )
}
