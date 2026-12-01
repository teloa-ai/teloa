import { useState } from 'react'
import {
  canonicalJson,
  recordAssignmentReceipt,
  recordAssignment,
  type PlanDirectoryRow,
  type PlanInputPage,
  type RecordAssignment,
} from '@teloa/protocol'
import { contentDigest } from '../content-digest.ts'
import { ResubmitTaskCommand } from './use-task-command.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useMousePress } from '../use-mouse-press.ts'
import { isWorkQueueFull, teamRequest, TeamRequestError } from '../teams-client.ts'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { businessLink } from '../business/route.ts'
import { directoryLink } from './directory-route.ts'
import { PlanActivityRange, readPlanActivityPeriod } from './PlanActivityRange.tsx'
import css from './PlanCatchupPanel.module.css'
const triggerLabels = {
  before_plan_activation: 'work.trigger.beforePlan',
  before_source_activation: 'work.trigger.beforeSource',
  plan_was_paused: 'work.trigger.paused',
  workspace_was_paused: 'work.trigger.paused',
  team_was_archived: 'teamWork.archived',
  source_order_unknown: 'work.trigger.unknown',
  source_time_unknown: 'work.trigger.unknown',
  current_condition_false: 'work.trigger.noMatch',
  condition_unchanged: 'work.trigger.unchanged',
  superseded_source_change: 'work.trigger.superseded',
  source_change_expired: 'work.trigger.expired',
  existing_round: 'work.trigger.existing',
  owner_backfill: 'work.trigger.chosen',
  assigned: 'work.trigger.assigned',
  optional: 'work.trigger.optional',
  skipped: 'work.trigger.skipped',
} as const
function savedBatch(key: string, plan: string): RecordAssignment[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]')
    if (Array.isArray(value) && value.length <= 100)
      return value
        .map((item) => recordAssignment.parse(item))
        .filter((r) => r.planId === plan && r.action === 'backfill')
  } catch {
    /* The platform still retains every accepted request by identity. */
  }
  return []
}
export function PlanCatchupPanel({
  plan,
  revision,
  refresh,
  session,
}: {
  plan: PlanDirectoryRow
  revision: number
  refresh: () => void
  session: string
}) {
  const { t, dateTime } = useI18n(),
    key = 'teloa:catchup:' + session + ':' + plan.teamId + ':' + plan.id
  const [onlyOptional, setOnlyOptional] = useState(false),
    [pages, setPages] = useState<(string | null)[]>([null]),
    [selected, setSelected] = useState<string[]>([])
  const [period, setPeriod] = useState(() => readPlanActivityPeriod(key))
  const [periodEdited, setPeriodEdited] = useState(false)
  const [readAttempt, retryRead] = useState(0)
  const confirmPress = useMousePress()
  const [pending, setPending] = useState(() => savedBatch(key, plan.id)),
    [canResubmit, setCanResubmit] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const cursor = pages.at(-1),
    query = new URLSearchParams({ optional: String(onlyOptional) })
  if (cursor) query.set('before', cursor)
  if (period) {
    query.set('fromAt', period.fromAt)
    query.set('throughAt', period.throughAt)
    query.set('limit', String(period.limit))
  }
  const root = '/api/teams/' + plan.teamId
  const read = useBusinessRead<PlanInputPage>(
    root + '/plans/' + plan.id + '/activity?' + query,
    revision + readAttempt,
    true,
  )
  const activity =
    read.data?.planId === plan.id &&
    read.data.teamId === plan.teamId &&
    Array.isArray(read.data.inputs)
      ? read.data
      : undefined
  const canSend = activity !== undefined && !periodEdited && plan.state === 'active'
  function remember(rest: RecordAssignment[]) {
    setPending(rest)
    try {
      if (rest.length) sessionStorage.setItem(key, JSON.stringify(rest))
      else sessionStorage.removeItem(key)
    } catch {
      /* In-memory retry still has the original request id. */
    }
  }
  async function receipt(input: RecordAssignment) {
    const proof = contentDigest(new TextEncoder().encode(canonicalJson(input)))
    const parsed = recordAssignmentReceipt.safeParse(
      await teamRequest(root + '/assignments/requests/' + input.requestId + '?proof=' + proof),
    )
    if (
      !parsed.success ||
      parsed.data.teamId !== plan.teamId ||
      parsed.data.requestId !== input.requestId ||
      parsed.data.proof !== proof
    )
      throw Error(t('artifact.panel.text.014'))
    return parsed.data
  }
  async function confirm(mode: 'send' | 'check' | 'resubmit') {
    if (
      busy ||
      (mode === 'send' && !canSend) ||
      (mode === 'resubmit' && (!canResubmit || plan.state !== 'active'))
    )
      return
    const batch = pending.length
      ? pending
      : selected.map((factId) => ({
          requestId: crypto.randomUUID(),
          factId,
          planId: plan.id,
          action: 'backfill' as const,
        }))
    if (!batch.length) return
    remember(batch)
    setCanResubmit(false)
    setBusy(true)
    setError('')
    let left = batch
    try {
      for (const input of batch) {
        try {
          if (mode === 'check') {
            if ((await receipt(input)).state === 'missing') continue
          } else {
            const result = await teamRequest<{ teamId: string; taskId: string }>(
              root + '/assignments',
              'POST',
              input,
            )
            const saved = await receipt(input)
            if (
              saved.state !== 'received' ||
              saved.taskId !== result?.taskId ||
              result.teamId !== plan.teamId
            )
              throw Error(t('artifact.panel.text.014'))
          }
        } catch (e) {
          if (!(
            mode !== 'check' &&
            e instanceof TeamRequestError &&
            e.status === 409 &&
            e.message === 'backfill_no_longer_available'
          ))
            throw e
          setError(e.message)
        }
        left = left.filter((item) => item.requestId !== input.requestId)
        setSelected((ids) => ids.filter((id) => id !== input.factId))
        remember(left)
      }
      if (mode === 'check' && left.length) setCanResubmit(true)
    } catch (e) {
      setError(isWorkQueueFull(e) ? t('task.queueFull') : (e as Error).message)
    } finally {
      setBusy(false)
      refresh()
    }
  }
  return (
    <section className={css.panel} aria-label={t('work.planActivity')}>
      <h3>{t('work.planActivity')}</h3>
      <PlanActivityRange
        initial={period}
        onEdit={() => {
          setPeriodEdited(true)
          setSelected([])
        }}
        onApply={(value) => {
          history.replaceState(
            { ...history.state, teloaPlanActivity: value ? { key, period: value } : null },
            '',
          )
          setPeriod(value)
          setPeriodEdited(false)
          setPages([null])
          setSelected([])
        }}
      />
      {periodEdited && <p role="status">{t('work.periodChanged')}</p>}
      <label>
        <input
          type="checkbox"
          checked={onlyOptional}
          onChange={(e) => {
            setOnlyOptional(e.target.checked)
            setPages([null])
            setSelected([])
          }}
        />
        {t('work.optionalInputs')}
      </label>
      {activity ? (
        <>
          <ul className={css.items}>
            {activity.inputs.map((input) => (
              <li key={input.factId}>
                <label>
                  {input.outcome === 'optional' && (
                    <input
                      type="checkbox"
                      disabled={busy || periodEdited || !!pending.length || plan.state !== 'active'}
                      checked={selected.includes(input.factId)}
                      onChange={(e) =>
                        setSelected((ids) =>
                          e.target.checked
                            ? [...ids, input.factId]
                            : ids.filter((id) => id !== input.factId),
                        )
                      }
                    />
                  )}
                  <span>
                    {input.externalId ?? input.recordId}
                    <small>
                      {input.occurredAt ? dateTime(input.occurredAt) : t('security.timeUnknown')} ·{' '}
                      {t(
                        triggerLabels[input.reason as keyof typeof triggerLabels] ??
                          triggerLabels[input.outcome],
                      )}
                    </small>
                  </span>
                </label>
                <a
                  href={businessLink(new URLSearchParams(), {
                    team: plan.teamId,
                    section: 'data',
                    record: input.recordId,
                    version: input.recordVersionId,
                    fact: input.factId,
                  })}
                >
                  {t('work.sourceRecord')}
                </a>
                {input.taskId && (
                  <a href={directoryLink('tasks', { team: plan.teamId, item: input.taskId })}>
                    {t('task.table.task')}
                  </a>
                )}
              </li>
            ))}
          </ul>
          {!activity.inputs.length && <p>{t('plan.catchup.noHistory')}</p>}
          {pages.length > 1 && (
            <button
              onClick={() => {
                setSelected([])
                setPages((p) => p.slice(0, -1))
              }}
            >
              {t('continuous.detail.back')}
            </button>
          )}
          {activity.next && (
            <button
              onClick={() => {
                setSelected([])
                setPages((p) => [...p, activity.next])
              }}
            >
              {t('plan.catchup.older')}
            </button>
          )}
        </>
      ) : (
        <RequestStatus
          error={
            read.error ??
            (read.data !== undefined ? t('task.directory.responseMismatch') : undefined)
          }
          retry={() => retryRead((n) => n + 1)}
        />
      )}
      {plan.state !== 'active' && <p>{t('plan.catchup.inactive')}</p>}
      {(selected.length > 0 || pending.length > 0) && (
        <button
          type="button"
          {...confirmPress}
          disabled={busy || (!pending.length && !canSend)}
          onClick={() => void confirm(pending.length ? 'check' : 'send')}
        >
          {t(pending.length ? 'plan.catchup.recover' : 'plan.catchup.confirm', {
            count: selected.length,
          })}
        </button>
      )}
      {canResubmit && (
        <ResubmitTaskCommand
          busy={busy || plan.state !== 'active'}
          submit={() => void confirm('resubmit')}
        />
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
