import { useState } from 'react'
import { handOffPlan, type HandOffPlan } from '@teloa/protocol'
import type {
  PlanDirectoryRow,
  PlanHandoffHistory,
  PlanHandoffReceipt,
  TeamDetail,
} from '@teloa/protocol'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useLightDraft } from '../light-dialog-drafts.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from './TaskPage.module.css'

const emptyDraft = () => ({
  employeeId: '',
  note: '',
  expectedRevision: null as number | null,
})
export function PlanHandoff({
  plan,
  revision,
  session,
  refresh,
}: {
  plan: PlanDirectoryRow
  revision: number
  session: string
  refresh: () => void
}) {
  const { t, dateTime } = useI18n()
  const [open, setOpen] = useState(false)
  const [before, setBefore] = useState<number[]>([])
  const [saved, setSaved] = useState<PlanHandoffReceipt>()
  const [draft, setDraft, clearDraft] = useLightDraft(
    'plan-handoff:' + session + ':' + plan.id,
    emptyDraft,
  )
  const write = useWorkbenchWrite(session, 'plan-handoff')
  const teamPath = '/api/teams/' + plan.teamId
  const path = teamPath + '/plans/' + plan.id + '/handoffs'
  const pendingKey = 'teloa:pending-plan-handoff:' + session + ':' + path
  const [storageError, setStorageError] = useState('')
  const [pending, setPending] = useState<HandOffPlan | 'damaged' | null>(() => {
    try {
      const raw = sessionStorage.getItem(pendingKey)
      return raw === null ? null : handOffPlan.parse(JSON.parse(raw))
    } catch {
      return 'damaged'
    }
  })
  function remember(command: HandOffPlan | null) {
    try {
      if (command) sessionStorage.setItem(pendingKey, JSON.stringify(command))
      else sessionStorage.removeItem(pendingKey)
      setPending(command)
      setStorageError('')
      return true
    } catch {
      setStorageError(command ? 'error.browserRecoveryWrite' : 'error.browserRecoveryClear')
      return false
    }
  }
  const team = useBusinessRead<TeamDetail>(open ? teamPath : null, revision, true)
  const cursor = before.at(-1)
  const history = useBusinessRead<PlanHandoffHistory>(
    open ? path + (cursor ? '?before=' + cursor : '') : null,
    revision,
    true,
  )
  const people = team.data?.employees ?? []
  const choices = people.filter((p) => p.status === 'active' && p.id !== plan.employeeId)
  const requested = pending === 'damaged' ? null : pending
  const version = requested?.expectedRevision ?? draft.expectedRevision
  const stale = version !== null && version !== plan.assigneeRevision
  const patch = (values: Partial<ReturnType<typeof emptyDraft>>) =>
    setDraft((current) => ({
      ...current,
      expectedRevision: current.expectedRevision ?? plan.assigneeRevision,
      ...values,
    }))
  async function save() {
    if (write.busy || pending === 'damaged') return
    const command = requested ?? {
      employeeId: draft.employeeId,
      note: draft.note.trim(),
      expectedRevision: draft.expectedRevision ?? plan.assigneeRevision,
      requestId: crypto.randomUUID(),
    }
    if (!requested && !remember(command)) return
    const result = await write.send<PlanHandoffReceipt>(path, command, 'POST', command.requestId)
    if (result && remember(null)) {
      setDraft(emptyDraft())
      clearDraft()
      setSaved(result)
      setBefore([])
    }
    refresh()
  }
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? id
  return (
    <details className={css.block} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('continuous.detail.handoff.title')}</summary>
      {open && (
        <>
          {!team.data ? (
            <RequestStatus error={team.error} />
          ) : (
            !team.data.isExample && (
              <>
                <p>{t('continuous.detail.handoff.explanation')}</p>
                {pending === 'damaged' ? (
                  <div role="alert">
                    <p>{t('recovery.nextStep')}</p>
                    <button type="button" disabled={!history.data} onClick={() => remember(null)}>
                      {t('recovery.discard')}
                    </button>
                  </div>
                ) : requested || stale ? (
                  <div role="status">
                    <p>
                      {name(requested?.employeeId ?? draft.employeeId)} ·{' '}
                      {requested?.note ?? draft.note}
                    </p>
                    {requested && (
                      <button type="button" disabled={write.busy} onClick={() => void save()}>
                        {t('employeeProfile.retry')}
                      </button>
                    )}
                    {stale && (
                      <p>
                        {t('continuous.detail.handoff.changed')} · {plan.employeeName}
                      </p>
                    )}
                    {(!requested || (write.status !== undefined && write.status < 500)) && (
                      <button
                        type="button"
                        disabled={write.busy}
                        onClick={() => {
                          if (!remember(null)) return
                          const employeeId = requested?.employeeId ?? draft.employeeId
                          patch({
                            note: requested?.note ?? draft.note,
                            expectedRevision: plan.assigneeRevision,
                            employeeId: choices.some((e) => e.id === employeeId) ? employeeId : '',
                          })
                          write.clearError()
                        }}
                      >
                        {t('continuous.form.reload')}
                      </button>
                    )}
                  </div>
                ) : choices.length ? (
                  <form
                    className={css.form}
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (
                        !write.busy &&
                        choices.some((p) => p.id === draft.employeeId) &&
                        draft.note.trim()
                      )
                        void save()
                    }}
                  >
                    <fieldset className={css.planHandoffFields} disabled={write.busy}>
                      <label>
                        {t('continuous.detail.handoff.role')}
                        <select
                          aria-label={t('continuous.detail.handoff.role')}
                          value={draft.employeeId}
                          required
                          onChange={(e) => patch({ employeeId: e.target.value })}
                        >
                          <option value="">{t('continuous.detail.handoff.selectRole')}</option>
                          {choices.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        {t('continuous.detail.handoff.note')}
                        <textarea
                          required
                          maxLength={8000}
                          value={draft.note}
                          onChange={(e) => patch({ note: e.target.value })}
                        />
                      </label>
                      <button
                        type="submit"
                        disabled={
                          write.busy ||
                          !choices.some((p) => p.id === draft.employeeId) ||
                          !draft.note.trim()
                        }
                      >
                        {t('continuous.detail.handoff.save')}
                      </button>
                    </fieldset>
                  </form>
                ) : (
                  <>
                    <p>{t('continuous.detail.handoff.noCandidate')}</p>
                    <a href={'#employees?' + new URLSearchParams({ team: plan.teamId })}>
                      {t('continuous.detail.handoff.configure')}
                    </a>
                  </>
                )}
                {storageError && <p role="alert">{t(storageError)}</p>}
                {write.error && (
                  <p role="alert">
                    {write.error === 'plan_assignee_changed'
                      ? t('continuous.detail.handoff.changed')
                      : write.error}
                  </p>
                )}
                {saved && (
                  <p role="status">
                    {t('continuous.detail.handoff.saved')} · {name(saved.employeeId)} · v
                    {saved.revision}
                  </p>
                )}
              </>
            )
          )}
          {!history.data ? (
            <RequestStatus error={history.error} />
          ) : (
            (history.data.items.length > 0 || before.length > 0) && (
              <section>
                <h3>{t('capability.history.title')}</h3>
                <ol>
                  {history.data.items.map((row) => (
                    <li key={row.revision}>
                      <strong>
                        v{row.revision} · {name(row.previousEmployeeId)} → {name(row.employeeId)}
                      </strong>
                      <p>{row.note}</p>
                      <small>{dateTime(row.changedAt)}</small>
                    </li>
                  ))}
                </ol>
                {before.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setBefore((previous) => previous.slice(0, -1))}
                  >
                    {t('workspaceSearch.previous')}
                  </button>
                )}
                {history.data.nextBefore !== null && (
                  <button
                    type="button"
                    onClick={() =>
                      setBefore((previous) => [...previous, history.data!.nextBefore!])
                    }
                  >
                    {t('plan.directory.more')}
                  </button>
                )}
              </section>
            )
          )}
        </>
      )}
    </details>
  )
}
