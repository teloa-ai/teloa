import { useState } from 'react'
import { ListTodo, MessageSquareOff, Users } from 'lucide-react'
import { retireEmployee, type RetireEmployee, type EmployeeRetirementReview } from '@teloa/protocol'
import { DangerConfirm, type DangerImpact } from '../DangerConfirm.tsx'
import { RequestStatus } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useLightDraft } from '../light-dialog-drafts.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from '../work/TaskPage.module.css'

export function EmployeeRetirementPanel({
  path,
  session,
  review,
  error,
  otherPending,
  refresh,
}: {
  path: string
  session: string
  review: EmployeeRetirementReview | undefined
  error: string | undefined
  otherPending: boolean
  refresh: () => void
}) {
  const { t, dateTime } = useI18n()
  const scope = session + ':' + path
  const [snapshot, setSnapshot] = useState<{ name: string; revision: number }>()
  const [reason, setReason, clearReason] = useLightDraft(scope, () => '')
  const write = useWorkbenchWrite(session, 'employee-lifecycle')
  const { pending, remember, storageError } = usePendingCommand(
    'teloa:pending-employee-retirement:' + scope,
    retireEmployee,
  )
  const receipt = review?.retirement
  const stale =
    !!snapshot && (review?.revision !== snapshot.revision || review?.name !== snapshot.name)
  const busy = otherPending || write.busy
  async function save(command: RetireEmployee) {
    if (busy || (!pending && !remember(command))) return
    const result = await write.send<EmployeeRetirementReview>(
      path,
      command,
      'POST',
      command.requestId,
    )
    setSnapshot(undefined)
    if (result && remember(null)) {
      setReason('')
      clearReason()
    }
    refresh()
  }
  async function check(id: string) {
    await write.send<EmployeeRetirementReview>(path + '/' + id + '/check', {}, 'POST', id)
    refresh()
  }
  const impacts: DangerImpact[] = []
  if (review) {
    const { tasks, plans, reviews, executions, groups } = review.impact
    impacts.push({
      icon: ListTodo,
      text: tasks
        ? t('roleLifecycle.retireTasks', { count: tasks })
        : t('roleLifecycle.retireNoTasks'),
    })
    for (const [key, count] of [
      ['employeeProfile.retirementPlans', plans],
      ['employeeProfile.retirementReviews', reviews],
      ['employeeProfile.retirementRuns', executions],
    ] as const)
      if (count) impacts.push({ icon: ListTodo, text: t(key, { count }) })
    if (groups)
      impacts.push({ icon: Users, text: t('roleLifecycle.retireGroups', { count: groups }) })
    impacts.push({ icon: MessageSquareOff, text: t('roleLifecycle.retireKeeps') })
  }
  const failure =
    write.error === 'employee_state_changed' ||
    write.error === 'employee_retirement_request_changed'
      ? t('error.versionConflict')
      : write.error
  return (
    <>
      {pending === 'damaged' ? (
        <div role="alert">
          <p>{t('recovery.nextStep')}</p>
          <button type="button" disabled={!review || busy} onClick={() => remember(null)}>
            {t('recovery.discard')}
          </button>
        </div>
      ) : pending ? (
        <div className={css.block}>
          <p>
            {t('roleLifecycle.pending', {
              id: pending.confirmName,
              version: pending.expectedRevision,
            })}
          </p>
          <p>{pending.reason}</p>
          <button type="button" disabled={busy} onClick={() => void save(pending)}>
            {t('roleLifecycle.recover')}
          </button>
          {review && write.status !== undefined && write.status < 500 && (
            <button
              type="button"
              onClick={() => {
                if (remember(null)) write.clearError()
              }}
            >
              {t('continuous.form.reload')}
            </button>
          )}
        </div>
      ) : null}
      {!review ? (
        <RequestStatus error={error} />
      ) : receipt ? (
        <div className={css.block}>
          {!receipt.completedAt && <p role="status">{t('roleLifecycle.retiringDetail')}</p>}
          <p>
            {receipt.reason} · {dateTime(receipt.completedAt ?? receipt.requestedAt)}
          </p>
          {!receipt.completedAt && (
            <>
              <ul>
                {impacts.map(({ text }) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
              <button
                type="button"
                disabled={busy || !!pending}
                onClick={() => void check(receipt.requestId)}
              >
                {t('roleLifecycle.checkRetirement')}
              </button>
            </>
          )}
        </div>
      ) : (
        review.status !== 'retired' && (
          <button
            type="button"
            disabled={busy || !!pending}
            onClick={() => {
              write.clearError()
              setSnapshot({ name: review.name, revision: review.revision })
            }}
          >
            {t('roleLifecycle.retire')}
          </button>
        )
      )}
      {snapshot && !pending && (
        <DangerConfirm
          title={t('roleLifecycle.retireTitle', { name: snapshot.name })}
          intro={t('roleLifecycle.retireIntro')}
          impacts={impacts}
          note={t('roleLifecycle.retireWarning')}
          confirmName={snapshot.name}
          confirmLabel={t('roleLifecycle.confirmRetire')}
          ready={!!review && !!reason.trim() && !stale}
          busy={busy}
          error={stale ? t('error.versionConflict') : failure || undefined}
          confirm={() =>
            void save({
              requestId: crypto.randomUUID(),
              expectedRevision: snapshot.revision,
              confirmName: snapshot.name,
              reason: reason.trim(),
            })
          }
          close={() => {
            setSnapshot(undefined)
            write.clearError()
          }}
        >
          <label>
            {t('roleLifecycle.reason')}
            <textarea
              aria-label={t('roleLifecycle.reason')}
              required
              maxLength={4000}
              disabled={busy}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        </DangerConfirm>
      )}
      {(!snapshot || pending) && failure && <p role="alert">{failure}</p>}
      {storageError && <p role="alert">{t(storageError)}</p>}
    </>
  )
}
