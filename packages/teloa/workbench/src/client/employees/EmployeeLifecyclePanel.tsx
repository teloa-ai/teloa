import {
  changeEmployeeStatus,
  type ChangeEmployeeStatus,
  type EmployeeLifecycle,
  type EmployeeRetirementReview,
  type EmployeeStatusReceipt,
} from '@teloa/protocol'
import { EmployeeRetirementPanel } from './EmployeeRetirementPanel.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useLightDraft } from '../light-dialog-drafts.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from '../work/TaskPage.module.css'

const blank = () => ({
  action: null as ChangeEmployeeStatus['action'] | null,
  reason: '',
  revision: 0,
})
export function EmployeeLifecyclePanel({
  team,
  employee,
  session,
  revision,
  refresh,
}: {
  team: string
  employee: string
  session: string
  revision: number
  refresh: () => void
}) {
  const { t, dateTime } = useI18n()
  const path = '/api/teams/' + team + '/employees/' + employee + '/lifecycle'
  const scope = session + ':' + path
  const current = useBusinessRead<EmployeeLifecycle>(path, revision, true)
  const retirementPath = '/api/teams/' + team + '/employees/' + employee + '/retirement'
  const retirement = useBusinessRead<EmployeeRetirementReview>(retirementPath, revision, true)
  const write = useWorkbenchWrite(session, 'employee-lifecycle')
  const { pending, remember, storageError } = usePendingCommand(
    'teloa:pending-employee-lifecycle:' + scope,
    changeEmployeeStatus,
  )
  const [draft, setDraft, clearDraft] = useLightDraft(scope, blank)
  const employeeState = current.data
  const action = employeeState?.status === 'paused' ? 'resume' : 'pause'
  function closeDraft() {
    setDraft(blank())
    clearDraft()
    write.clearError()
  }
  async function save(command: ChangeEmployeeStatus) {
    if (write.busy || (!pending && !remember(command))) return
    const result = await write.send<EmployeeStatusReceipt>(path, command, 'POST', command.requestId)
    if (result && remember(null)) closeDraft()
    refresh()
  }
  const stale = !!draft.action && draft.revision !== employeeState?.revision
  return (
    <section className={css.block} aria-label={t('roleLifecycle.aria')}>
      {pending === 'damaged' ? (
        <div role="alert">
          <p>{t('recovery.nextStep')}</p>
          <button type="button" disabled={!employeeState} onClick={() => remember(null)}>
            {t('recovery.discard')}
          </button>
        </div>
      ) : pending ? (
        <div className={css.block}>
          <p>{t('roleLifecycle.pending', { id: employee, version: pending.expectedRevision })}</p>
          <p>{pending.reason}</p>
          <button type="button" disabled={write.busy} onClick={() => void save(pending)}>
            {t('roleLifecycle.recover')}
          </button>
          {employeeState && write.status !== undefined && write.status < 500 && (
            <button
              type="button"
              onClick={() => {
                if (remember(null)) closeDraft()
              }}
            >
              {t('continuous.form.reload')}
            </button>
          )}
        </div>
      ) : null}
      {!employeeState ? (
        <RequestStatus error={current.error} />
      ) : employeeState.status === 'retired' ? (
        <p>{t('roleLifecycle.retired')}</p>
      ) : (
        <p>{t('team.roster.status.' + employeeState.status)}</p>
      )}
      <div className={css.buttons}>
        {employeeState &&
          employeeState.status !== 'retired' &&
          (employeeState.status === 'active' ||
            (retirement.data && !retirement.data.retirement)) && (
            <button
              type="button"
              disabled={write.busy || !!pending}
              onClick={() => {
                setDraft({ action, revision: employeeState.revision, reason: draft.reason })
                write.clearError()
              }}
            >
              {t(action === 'pause' ? 'roleLifecycle.pause' : 'roleLifecycle.resume')}
            </button>
          )}
        <EmployeeRetirementPanel
          path={retirementPath}
          session={session}
          review={retirement.data}
          error={retirement.error}
          otherPending={write.busy || !!pending}
          refresh={refresh}
        />
      </div>
      {employeeState && employeeState.status !== 'retired' && (
        <>
          {!pending && draft.action && (
            <form
              className={css.form}
              onSubmit={(e) => {
                e.preventDefault()
                if (!draft.action || !draft.reason.trim() || stale) return
                void save({
                  requestId: crypto.randomUUID(),
                  action: draft.action,
                  reason: draft.reason.trim(),
                  expectedRevision: draft.revision,
                })
              }}
            >
              <label>
                {t('roleLifecycle.reason')}
                <textarea
                  required
                  maxLength={4000}
                  aria-label={t('roleLifecycle.reason')}
                  value={draft.reason}
                  onChange={(e) => setDraft({ ...draft, reason: e.target.value })}
                />
              </label>
              {stale && <p role="alert">{t('error.versionConflict')}</p>}
              <div className={css.buttons}>
                <button type="submit" disabled={write.busy || stale || !draft.reason.trim()}>
                  {t(
                    draft.action === 'pause'
                      ? 'roleLifecycle.confirmPause'
                      : 'roleLifecycle.confirmResume',
                  )}
                </button>
                <button type="button" disabled={write.busy} onClick={closeDraft}>
                  {t('p5.cancel')}
                </button>
              </div>
            </form>
          )}
          {employeeState.lastChange && (
            <p>
              {employeeState.lastChange.reason} · {dateTime(employeeState.lastChange.changedAt)}
            </p>
          )}
        </>
      )}
      {write.error && (
        <p role="alert">
          {write.error === 'employee_state_changed' ? t('error.versionConflict') : write.error}
        </p>
      )}
      {storageError && <p role="alert">{t(storageError)}</p>}
    </section>
  )
}
