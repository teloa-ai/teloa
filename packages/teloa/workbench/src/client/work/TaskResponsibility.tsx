import { useState } from 'react'
import {
  changeTaskResponsibility,
  taskAssigneeReceipt,
  type ChangeTaskResponsibility,
  type TaskAssigneeReceipt,
  type TaskDirectoryRow,
  type TaskResponsibility,
} from '@teloa/protocol'
import { StatusPill } from '../StatusPill.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useLightDraft } from '../light-dialog-drafts.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useTaskCommand, ResubmitTaskCommand, type TaskCommandAction } from './use-task-command.tsx'
import { taskOwnerLabel } from './TaskList.tsx'
import css from './TaskPage.module.css'

type Target = ChangeTaskResponsibility['target']
const emptyDraft = () => ({ expected: '', target: null as Target | null, note: '' })

/** Original TaskHandoffs form. The server resolves the acting owner, eligible employees and existing work. */
export function TaskResponsibilityPanel({
  task,
  revision,
  session,
  refresh,
}: {
  task: TaskDirectoryRow
  revision: number
  session: string
  refresh: () => void
}) {
  const { t, dateTime } = useI18n()
  const path = '/api/teams/' + task.teamId + '/assignments/' + task.id + '/responsibility'
  const [expanded, setExpanded] = useState(false),
    [cursors, setCursors] = useState<number[]>([]),
    [readRevision, reload] = useState(0)
  const [draft, setDraft, clearDraft] = useLightDraft(
    'task-responsibility:' + session + ':' + task.id,
    emptyDraft,
  )
  const [mode, setMode] = useState<'employee' | 'owner' | null>(null)
  const [saved, setSaved] = useState<TaskAssigneeReceipt>()
  const write = useTaskCommand(
    session,
    task.teamId,
    task.id,
    path,
    'responsibility',
    taskAssigneeReceipt,
  )
  const { pending, remember, storageError } = usePendingCommand(
    'teloa:pending-task-responsibility:' + session + ':' + task.id,
    changeTaskResponsibility,
  )
  const cursor = cursors.at(-1)
  const result = useBusinessRead<TaskResponsibility>(
    path + (cursor ? '?before=' + cursor : ''),
    revision + readRevision,
    true,
  )
  const data = result.data,
    requested = pending === 'damaged' ? null : pending
  const passive = data?.needsSuccessor ?? task.attention === 'task-assignee'
  const open = requested !== null || pending === 'damaged' || (passive ? mode !== null : expanded)
  const target = requested?.target ?? draft.target
  const isOwner = target?.kind === 'owner'
  const selected =
    target?.kind === 'employee'
      ? data?.candidates.find((p) => p.employeeId === target.employeeId)
      : null
  const changed =
    !!data &&
    !!draft.expected &&
    (data.expected !== draft.expected ||
      (target?.kind === 'employee' &&
        (!selected ||
          selected.profileRevision !== target.profileRevision ||
          selected.lifecycleRevision !== target.lifecycleRevision)))
  const stale = changed || write.status === 409
  const note = requested?.note ?? draft.note
  function edit(target: Target | null) {
    if (!data) return
    setDraft((prior) => ({ ...prior, expected: prior.expected || data.expected, target }))
  }
  function reset() {
    setDraft(emptyDraft())
    clearDraft()
    write.clearError()
  }
  function selectMode(value: 'employee' | 'owner') {
    reset()
    if (mode === value) {
      setMode(null)
      return
    }
    setMode(value)
    setDraft({
      expected: data!.expected,
      target: value === 'owner' ? { kind: 'owner' } : null,
      note: '',
    })
  }
  async function confirm(mode: TaskCommandAction = 'send') {
    const recovering = mode !== 'send'
    if (
      write.busy ||
      pending === 'damaged' ||
      recovering !== Boolean(requested) ||
      (!requested && (!data || !target || stale || !note.trim()))
    )
      return
    const command = requested ?? {
      requestId: crypto.randomUUID(),
      expected: draft.expected,
      target: target!,
      note: note.trim(),
    }
    if (!requested && !remember(command)) return
    const receipt = await write.submit(command, mode)
    if (receipt && remember(null)) {
      reset()
      setSaved(receipt)
      setMode(null)
      setExpanded(false)
      setCursors([])
    }
    reload((n) => n + 1)
    refresh()
  }
  function recheck() {
    if (!remember(null)) return
    reset()
    setMode(null)
    setExpanded(false)
    reload((n) => n + 1)
  }
  const self = t('taskHandoff.self')
  const owner = data ? (data.ownerHandles ? self : data.employeeName) : taskOwnerLabel(task, t)
  return (
    <section
      aria-label={t(passive ? 'task.detail.handoffWork' : 'task.detail.handoffForm')}
      data-teloa-handoff-section
      className={passive ? css.handoffPanel : css.assigneeControl}
    >
      {passive ? (
        <>
          <header>
            <div>
              <span className={css.sectionEyebrow}>{t('task.detail.arrangeSuccessor')}</span>
              <h3>{t('task.detail.successorPlaceholder')}</h3>
            </div>
            <StatusPill tone="warn">{t('task.detail.handoffPending')}</StatusPill>
          </header>
          {data?.departureReason && <p>{data.departureReason}</p>}
          <p className={css.muted}>{t('task.detail.handoffDescription')}</p>
        </>
      ) : (
        <header>
          <dl>
            <dt>{t('task.detail.currentOwnerLabel')}</dt>
            <dd>{owner}</dd>
          </dl>
          {!data && !result.error && <RequestStatus />}
          {!passive &&
            data &&
            !pending &&
            (data.canChange || data.history.length > 0 || cursor) && (
              <button
                type="button"
                aria-expanded={expanded}
                disabled={write.busy}
                onClick={() => {
                  setExpanded((v) => !v)
                  if (!expanded && !draft.expected)
                    setDraft((v) => ({ ...v, expected: data.expected }))
                }}
              >
                {t(expanded ? 'task.detail.collapseHandoff' : 'task.detail.expandHandoff')}
              </button>
            )}
        </header>
      )}
      {passive && data?.canChange && !pending && (
        <div className={css.handoffChoices} aria-label={t('task.detail.handoffForm')}>
          <button
            type="button"
            aria-pressed={mode === 'employee'}
            onClick={() => selectMode('employee')}
          >
            <strong>{t('task.detail.arrangeSuccessor')}</strong>
            <span>{t('task.detail.successorPlaceholder')}</span>
          </button>
          <button type="button" aria-pressed={mode === 'owner'} onClick={() => selectMode('owner')}>
            <strong>{self}</strong>
            <span>{t('task.detail.handoffDescription')}</span>
          </button>
        </div>
      )}
      {!data && (passive || result.error) && <RequestStatus error={result.error} />}
      {data?.reason === 'reconcile' && (
        <p role="status">{t('task.attention.reason.taskBlocked')}</p>
      )}
      {saved && (
        <p role="status">
          {saved.previousEmployeeName ?? self} → {saved.employeeName ?? self} · {saved.note}
        </p>
      )}
      {storageError && <p role="alert">{t(storageError)}</p>}
      {pending === 'damaged' && (
        <div role="alert">
          <p>{t('recovery.nextStep')}</p>
          <button type="button" onClick={recheck}>
            {t('recovery.discard')}
          </button>
        </div>
      )}
      {requested && (
        <div className={css.pendingAction}>
          <p>{requested.note}</p>
          {write.rejected ? (
            <button type="button" onClick={recheck}>
              {t('task.detail.reviewCurrent')}
            </button>
          ) : (
            <button type="button" disabled={write.busy} onClick={() => void confirm('check')}>
              {t('collaboration.action.recover')}
            </button>
          )}
          {write.canResubmit(requested.requestId) && (
            <ResubmitTaskCommand busy={write.busy} submit={() => void confirm('resubmit')} />
          )}
        </div>
      )}
      {write.error && (
        <p role="alert">{write.status === 409 ? t('task.detail.reviewCurrent') : write.error}</p>
      )}
      {open && data && !pending && data.canChange && (
        <form
          className={css.assigneeForm}
          aria-label={t('task.detail.handoffForm')}
          onSubmit={(e) => {
            e.preventDefault()
            void confirm()
          }}
        >
          {(!passive || mode === 'employee') && (
            <label>
              {t('task.detail.successorRole')}
              <select
                aria-label={t('task.detail.successorRole')}
                value={isOwner ? 'owner' : (selected?.employeeId ?? '')}
                disabled={write.busy || stale}
                onChange={(e) => {
                  const candidate = data.candidates.find((p) => p.employeeId === e.target.value)
                  edit(
                    e.target.value === 'owner'
                      ? { kind: 'owner' }
                      : candidate
                        ? {
                            kind: 'employee',
                            employeeId: candidate.employeeId,
                            profileRevision: candidate.profileRevision,
                            lifecycleRevision: candidate.lifecycleRevision,
                          }
                        : null,
                  )
                }}
              >
                <option value="">{t('task.detail.successorPlaceholder')}</option>
                {!passive && !data.ownerHandles && <option value="owner">{self}</option>}
                {data.candidates.map((p) => (
                  <option key={p.employeeId} value={p.employeeId}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {mode === 'employee' && !data.candidates.length && <p>{t('task.detail.noSuccessor')}</p>}
          <div className={css.assigneeReview}>
            <span>
              {t('task.detail.currentOwnerLabel')}
              <strong>{owner}</strong>
            </span>
            <span>
              {t('task.detail.successorRole')}
              <strong>
                {isOwner ? self : (selected?.name ?? t('task.detail.successorPlaceholder'))}
              </strong>
            </span>
          </div>
          <label>
            {t('task.detail.handoffNote')}
            <textarea
              required
              maxLength={4000}
              rows={3}
              value={note}
              disabled={write.busy || stale}
              onChange={(e) => setDraft((v) => ({ ...v, note: e.target.value }))}
            />
          </label>
          <p className={css.muted}>{t('handoff.active.boundary')}</p>
          {stale && (
            <button type="button" onClick={recheck}>
              {t('task.detail.reviewCurrent')}
            </button>
          )}
          <div className={css.assigneeActions}>
            <button
              type="button"
              disabled={write.busy}
              onClick={() => {
                reset()
                setMode(null)
                setExpanded(false)
              }}
            >
              {t('collaboration.form.cancel')}
            </button>
            <button type="submit" disabled={write.busy || stale || !target || !note.trim()}>
              {t(isOwner ? 'task.detail.confirmTakeOver' : 'task.detail.confirmHandoff')}
            </button>
          </div>
        </form>
      )}
      {(expanded || !!pending) && data && (data.history.length > 0 || cursor) && (
        <section>
          <h3>{t('capability.history.title')}</h3>
          <ol>
            {data.history.map((row) => (
              <li key={row.revision}>
                <strong>
                  {row.previousEmployeeName ?? self} → {row.employeeName ?? self}
                </strong>
                <p>{row.note}</p>
                <time dateTime={row.changedAt}>{dateTime(row.changedAt)}</time>
              </li>
            ))}
          </ol>
          {cursor && (
            <button type="button" onClick={() => setCursors((v) => v.slice(0, -1))}>
              {t('workspaceSearch.previous')}
            </button>
          )}
          {data.nextBefore !== null && (
            <button type="button" onClick={() => setCursors((v) => [...v, data.nextBefore!])}>
              {t('plan.directory.more')}
            </button>
          )}
        </section>
      )}
    </section>
  )
}
