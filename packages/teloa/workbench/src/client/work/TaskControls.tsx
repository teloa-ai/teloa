import { useRef, useState } from 'react'
import {
  controlAssignment,
  taskControlReceipt,
  type AssignmentControl,
  type DialogueTaskCard,
  type TaskDirectoryRow,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { usePendingCommand } from '../use-pending-command.ts'
import { useMousePress } from '../use-mouse-press.ts'
import { useTaskCommand, ResubmitTaskCommand, type TaskCommandAction } from './use-task-command.tsx'
import css from './TaskPage.module.css'

export function TaskControls({
  task,
  session,
  refresh,
  sourceAction,
}: {
  task: Pick<TaskDirectoryRow, 'id' | 'teamId' | 'state'>
  session: string
  refresh: () => void
  sourceAction?: NonNullable<DialogueTaskCard['assignmentAction']>['kind']
}) {
  const { t } = useI18n()
  const press = useMousePress()
  const [action, setAction] = useState<AssignmentControl['action'] | null>(null),
    [reason, setReason] = useState('')
  const path = '/api/teams/' + task.teamId + '/assignments/' + task.id + '/control'
  const { pending, remember, storageError } = usePendingCommand(
    'teloa:pending-task-control:' + session + ':' + path,
    controlAssignment,
  )
  const write = useTaskCommand(session, task.teamId, task.id, path, 'control', taskControlReceipt)
  const sending = useRef(false)
  const closed = task.state === 'cancelled' || task.state === 'completed'
  const requested = pending === 'damaged' ? null : pending
  const offered: AssignmentControl['action'][] = []
  if (sourceAction === undefined) {
    const canResume = ['paused', 'blocked', 'waiting'].includes(task.state)
    offered.push(canResume ? 'resume' : 'pause', 'cancel')
  } else if (sourceAction === 'pause' || sourceAction === 'resume') {
    offered.push(sourceAction)
  }
  const label = (value: AssignmentControl['action']) => {
    if (sourceAction && value === 'pause') return t('conversationStatus.stopRemaining')
    if (sourceAction && value === 'resume' && task.state === 'blocked')
      return t('conversationStatus.retryIncomplete')
    return t(
      value === 'pause'
        ? 'task.detail.action.pause'
        : value === 'resume'
          ? 'task.detail.action.resume'
          : 'task.detail.action.cancel',
      { demo: '' },
    )
  }
  function reset() {
    setAction(null)
    setReason('')
    write.clearError()
  }
  async function send(mode: TaskCommandAction = 'send') {
    const recovering = mode !== 'send'
    if (
      sending.current ||
      pending === 'damaged' ||
      recovering !== Boolean(requested) ||
      (!requested && (!action || !offered.includes(action) || !reason.trim() || closed))
    )
      return
    const command = requested ?? {
      requestId: crypto.randomUUID(),
      action: action!,
      reason: reason.trim(),
    }
    if (!requested && !remember(command)) return
    sending.current = true
    try {
      const receipt = await write.submit(command, mode)
      if (receipt && remember(null)) reset()
    } finally {
      sending.current = false
      refresh()
    }
  }
  if ((closed || !offered.length) && !pending && !storageError) return null
  return (
    <section className={css.block}>
      {!closed && !pending && (
        <div className={css.buttons}>
          {offered.map((value) => (
            <button
              type="button"
              key={value}
              {...press}
              onClick={() => {
                write.clearError()
                setAction(value)
              }}
            >
              {label(value)}
            </button>
          ))}
        </div>
      )}
      {requested && (
        <div className={css.pendingAction}>
          <strong>{label(requested.action)}</strong>
          <p>{requested.reason}</p>
          {write.rejected ? (
            <button
              type="button"
              onClick={() => {
                if (remember(null)) {
                  reset()
                  refresh()
                }
              }}
            >
              {t('task.detail.reviewCurrent')}
            </button>
          ) : (
            <button
              type="button"
              {...press}
              disabled={write.busy}
              onClick={() => void send('check')}
            >
              {t('collaboration.action.recover')}
            </button>
          )}
          {write.canResubmit(requested.requestId) && (
            <ResubmitTaskCommand busy={write.busy} submit={() => void send('resubmit')} />
          )}
        </div>
      )}
      {pending === 'damaged' && (
        <div role="alert">
          <p>{t('recovery.nextStep')}</p>
          <button
            type="button"
            onClick={() => {
              if (remember(null)) {
                reset()
                refresh()
              }
            }}
          >
            {t('recovery.discard')}
          </button>
        </div>
      )}
      {!closed && !pending && action && offered.includes(action) && (
        <form
          className={css.form}
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <label>
            {t('work.controlReason')}
            <textarea
              required
              maxLength={2048}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <button type="submit" {...press} disabled={write.busy || !reason.trim()}>
            {label(action)}
          </button>
          <button type="button" onClick={reset}>
            {t('task.form.cancel')}
          </button>
        </form>
      )}
      {storageError && <p role="alert">{t(storageError)}</p>}
      {write.error && <p role="alert">{write.error}</p>}
    </section>
  )
}
