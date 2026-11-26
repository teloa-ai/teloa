import { useState } from 'react'
import {
  assignmentBudget,
  type AssignmentBudget,
  type PlanBudgetView,
  type QuotaScope,
  type StoredBudget,
  type WorkMeter,
  type WorkCapacityView,
  type WorkRunsView,
} from '@teloa/protocol'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { WorkMeterSummary } from './WorkMeterSummary.tsx'
import { WorkBudgetFields } from './WorkBudgetFields.tsx'
import css from './TaskPage.module.css'
import panel from './WorkBudgetPanel.module.css'

const scopeLabel = {
  work: 'planWork.budget.account',
  plan: 'quota.plan',
  workspace: 'planWork.budget.owner',
} as const

type Settings = {
  scope: QuotaScope
  path: string
  policy: StoredBudget
  meter: WorkMeter
  issued: number
  reserved: number
  assignment?: AssignmentBudget
  capacity?: WorkCapacityView
}
function BudgetForm({ settings, refresh }: { settings: Settings; refresh: () => void }) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<AssignmentBudget>(),
    [nextAssignment, setNextAssignment] = useState<AssignmentBudget>()
  const [checked, setChecked] = useState<number | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false)
  const { scope, policy, assignment, capacity } = settings
  const label = t(scopeLabel[scope])
  const value = draft ?? {
    rounds: policy.rounds,
    autoCeiling: policy.autoCeiling,
    resources: policy.resources,
  }
  const future = nextAssignment ?? assignment
  const valid =
    assignmentBudget.safeParse(value).success &&
    (!future || assignmentBudget.safeParse(future).success)
  async function save() {
    if (busy || checked !== policy.version || !valid) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const input = capacity
        ? {
            expectedVersion: policy.version,
            totalRounds: value.rounds,
            resources: value.resources,
            concurrent: capacity.concurrent,
            perNode: capacity.perNode,
            queueLimit: capacity.queueLimit,
          }
        : scope === 'plan'
          ? { expectedVersion: policy.version, ...value, assignment: future }
          : { expectedVersion: policy.version, ...value }
      await teamRequest(settings.path, 'PUT', input)
      setDraft(undefined)
      setNextAssignment(undefined)
      setNotice(t('planWork.budget.saved', { scope: label, version: policy.version + 1 }))
    } catch (e) {
      setError(
        e instanceof TeamRequestError && e.status === 409
          ? t('planWork.budget.newConflict')
          : (e as Error).message,
      )
    } finally {
      setChecked(null)
      setBusy(false)
      refresh()
    }
  }
  return (
    <form
      className={css.form}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <p className={panel.hint}>
        {t('quota.used', { issued: settings.issued, reserved: settings.reserved })}
      </p>
      <WorkMeterSummary meter={settings.meter} />
      <WorkBudgetFields
        value={value}
        automatic={scope !== 'workspace'}
        legend={label}
        onChange={(v) => {
          setDraft(v)
          setChecked(null)
          setNotice('')
        }}
      />
      {future && (
        <WorkBudgetFields
          value={future}
          legend={t('planWork.budget.newTitle')}
          onChange={(v) => {
            setNextAssignment(v)
            setChecked(null)
            setNotice('')
          }}
        />
      )}
      <label className={panel.confirm}>
        <input
          type="checkbox"
          checked={checked === policy.version}
          onChange={(e) => setChecked(e.target.checked ? policy.version : null)}
        />
        {t('planWork.budget.confirm')}
      </label>
      <div className={css.buttons}>
        <button type="submit" disabled={busy || !valid || checked !== policy.version}>
          {t('planWork.budget.save')}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </form>
  )
}
export function PlanQuotaSettings({
  team,
  plan,
  revision,
}: {
  team: string
  plan: string
  revision: number
}) {
  const path = '/api/teams/' + team + '/plans/' + plan + '/budget'
  const [saved, setSaved] = useState(0),
    { data, error } = useBusinessRead<PlanBudgetView>(path, revision + saved, true)
  return data ? (
    <BudgetForm
      key={path}
      settings={{
        scope: 'plan',
        path,
        policy: data,
        assignment: data.assignment,
        meter: data.meter,
        issued: data.issued,
        reserved: data.reserved,
      }}
      refresh={() => setSaved((v) => v + 1)}
    />
  ) : (
    <RequestStatus error={error} />
  )
}
function QuotaDetails({
  team,
  taskId,
  revision,
  runs,
  turnId,
  refresh,
}: {
  team: string
  taskId: string
  revision: number
  runs: WorkRunsView
  turnId?: string | undefined
  refresh: () => void
}) {
  const { t } = useI18n()
  const [selected, setSelected] = useState<QuotaScope>()
  // Runs are newest first. A notice opened from an attention entry stays on its original turn.
  const held = runs.turns.find(
    (turn) =>
      (!turnId || turn.id === turnId) &&
      turn.status === 'queued' &&
      (turn.reason === 'work_quota' || turn.reason === 'resource_busy') &&
      turn.quotaScope &&
      turn.quotaMeasure,
  )
  const scope = selected ?? held?.quotaScope ?? 'work'
  const capacity = useBusinessRead<WorkCapacityView>(
    scope === 'workspace' ? '/api/work-capacity' : null,
    revision,
    true,
  )
  const base = '/api/teams/' + team + '/assignments/' + taskId
  const settings: Settings | undefined =
    scope === 'work'
      ? {
          scope,
          path: base + '/budget',
          policy: runs.budget,
          meter: runs.meter,
          issued: runs.issued,
          reserved: runs.reserved,
        }
      : scope === 'workspace' && capacity.data
        ? {
            scope,
            path: '/api/work-capacity',
            policy: {
              rounds: capacity.data.totalRounds,
              resources: capacity.data.resources,
              autoCeiling: null,
              version: capacity.data.version,
            },
            meter: capacity.data.meter,
            issued: capacity.data.issued,
            reserved: capacity.data.reserved,
            capacity: capacity.data,
          }
        : undefined
  return (
    <>
      <label>
        {t('planWork.budget.scope')}
        <select value={scope} onChange={(e) => setSelected(e.target.value as QuotaScope)}>
          <option value="work">{t('planWork.budget.account')}</option>
          {runs.task.planId && <option value="plan">{t('quota.plan')}</option>}
          <option value="workspace">{t('planWork.budget.owner')}</option>
        </select>
      </label>
      {held?.quotaMeasure && held.quotaScope && (
        <p role="status" data-quota-turn={held.id}>
          <strong>{t(scopeLabel[held.quotaScope])}</strong>
          {' · '}
          {t(
            held.quotaMeasure === 'price_unknown'
              ? 'quota.priceMissing'
              : held.quotaMeasure === 'usage_unknown'
                ? 'quota.measureMissing'
                : 'quota.limited',
            {
              resource: t(
                (
                  {
                    rounds: 'planWork.rounds',
                    tokens: 'planWork.tokens',
                    duration: 'planWork.elapsed',
                    concurrency: 'planWork.concurrent',
                    cost: 'quota.money',
                    price_unknown: 'quota.money',
                    usage_unknown: 'planWork.tokens',
                  } as const
                )[held.quotaMeasure],
              ),
            },
          )}
        </p>
      )}
      {scope === 'plan' && runs.task.planId ? (
        <PlanQuotaSettings team={team} plan={runs.task.planId} revision={revision} />
      ) : settings ? (
        <BudgetForm key={scope} settings={settings} refresh={refresh} />
      ) : (
        <RequestStatus error={capacity.error} />
      )}
    </>
  )
}
export function WorkBudgetPanel({
  team,
  taskId,
  turnId,
  revision,
}: {
  team: string
  taskId: string
  turnId?: string | undefined
  revision: number
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(!!turnId),
    [saved, setSaved] = useState(0)
  const path = '/api/teams/' + team + '/assignments/' + taskId + '/runs',
    read = useBusinessRead<WorkRunsView>(open ? path : null, revision + saved, true)
  return (
    <details className={panel.panel} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('planWork.budget.title')}</summary>
      {open &&
        (read.data ? (
          <QuotaDetails
            key={taskId}
            team={team}
            taskId={taskId}
            revision={revision + saved}
            runs={read.data}
            refresh={() => setSaved((v) => v + 1)}
            turnId={turnId}
          />
        ) : (
          <RequestStatus error={read.error} />
        ))}
    </details>
  )
}
