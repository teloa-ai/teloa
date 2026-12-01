import { useEffect, useRef, useState } from 'react'
import type { ExternalTaskDetail } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { useMousePress } from '../use-mouse-press.ts'
import { directoryLink } from '../work/directory-route.ts'
import css from '../work/TaskPage.module.css'

type FollowUp = { taskId: string; requestId: string; expectedVersion: number; input: string }

function requireTask(row: ExternalTaskDetail, taskId: string) {
  if (row?.taskId !== taskId) throw Error('unexpected_external_task')
  return row
}

function latestDetail(known: ExternalTaskDetail | undefined, incoming: ExternalTaskDetail) {
  return known && known.version > incoming.version ? known : incoming
}

function readSaved(key: string): FollowUp | null {
  const raw = sessionStorage.getItem(key)
  if (!raw) return null
  const row = JSON.parse(raw) as FollowUp
  if (
    !row ||
    ![row.taskId, row.requestId].every(
      (id) => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id),
    ) ||
    !Number.isSafeInteger(row.expectedVersion) ||
    row.expectedVersion < 1 ||
    typeof row.input !== 'string' ||
    !row.input.trim() ||
    row.input.length > 6000
  )
    throw Error('follow_up_journal_invalid')
  return row
}
export function EmployeeApiWorkPanel({
  taskId,
  session,
  revision,
}: {
  taskId: string
  session: string
  revision: number
}) {
  const { locale, t } = useI18n(),
    c = (zh: string, en: string) => (locale.startsWith('zh') ? zh : en)
  const path = '/api/work/tasks/' + taskId + '/external',
    key = 'teloa:external-follow-up:' + session
  const recoveryPress = useMousePress()
  const [view, setView] = useState<ExternalTaskDetail>(),
    [text, setText] = useState(''),
    [error, setError] = useState(''),
    [refresh, setRefresh] = useState(0),
    [pending, setPending] = useState<FollowUp | null>(null),
    [fault, setFault] = useState(false),
    [busy, setBusy] = useState(false)
  const locked = useRef(false),
    live = useRef(true)
  useEffect(() => {
    live.current = true
    try {
      setPending(readSaved(key))
      setFault(false)
    } catch {
      setFault(true)
    }
    return () => {
      live.current = false
    }
  }, [key])
  useEffect(() => {
    const controller = new AbortController()
    void teamRequest<ExternalTaskDetail>(path, 'GET', undefined, controller.signal)
      .then((row) => requireTask(row, taskId))
      .then((row) => {
        if (!controller.signal.aborted) {
          setView((known) => latestDetail(known, row))
          setError('')
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setView(undefined)
          setError(e.message)
        }
      })
    return () => controller.abort()
  }, [path, refresh, revision, taskId])
  async function send(command: FollowUp) {
    if (locked.current || fault) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      sessionStorage.setItem(key, JSON.stringify(command))
      setPending(command)
      const { taskId: selected, ...body } = command
      const row = await teamRequest<ExternalTaskDetail>(
        '/api/work/tasks/' + selected + '/external/inputs',
        'POST',
        body,
      )
      requireTask(row, selected)
      sessionStorage.removeItem(key)
      if (live.current) {
        setView((known) => latestDetail(known, row))
        setText('')
        setPending(null)
      }
    } catch (e) {
      if (live.current) {
        setError((e as Error).message)
        if (e instanceof TeamRequestError && e.status >= 400 && e.status < 500) {
          sessionStorage.removeItem(key)
          setPending(null)
          setText(command.input)
          setRefresh((n) => n + 1)
        }
      }
    } finally {
      locked.current = false
      if (live.current) setBusy(false)
    }
  }
  const states: Record<ExternalTaskDetail['state'], string> = {
    queued: c('排队中', 'Queued'),
    running: c('执行中', 'Running'),
    waiting: c('等待条件或审批', 'Waiting for a condition or approval'),
    'awaiting-review': c('待你验收', 'Awaiting your review'),
    succeeded: c('已交付', 'Delivered'),
    cancel_requested: c('正在停止', 'Stopping'),
    cancelled: c('已停止', 'Stopped'),
  }
  return (
    <section className={css.block} aria-label={c('原 API 工作', 'Original API work')}>
      <h3>{c('原 API 工作', 'Original API work')}</h3>
      {error && (
        <p role="alert">
          {error === 'unexpected_external_task' ? t('task.directory.responseMismatch') : error}
        </p>
      )}
      {view && (
        <>
          <p role="status">
            {view.callerName} · {c('第', 'Round ')}
            {view.currentRound}
            {c('轮', '')} · {states[view.state]}
          </p>
          <p>
            {c('工作编号', 'Work ID')} <code>{view.workId}</code>
          </p>
          {view.round !== view.currentRound && (
            <p>
              {c('当前查看第', 'Viewing round ')}
              {view.round}
              {c('轮的任务和成果。', ' of this work.')}
            </p>
          )}
          <p>
            {c(
              '每轮都有独立的任务和成果。打开本轮执行过程可以查看运行记录，在这里给同一项 API 工作提交后续要求。',
              'Each round has its own task and results. Open this round’s execution history to review its activity. Submit follow-up work here.',
            )}
          </p>
          <div className={css.buttons}>
            <button type="button" disabled={busy} onClick={() => setRefresh((n) => n + 1)}>
              {c('刷新原工作', 'Refresh work')}
            </button>
            <a
              className={css.actionLink}
              href={directoryLink('tasks', { item: taskId, section: 'executions' })}
            >
              {c('查看本轮执行过程', 'View this round’s execution history')}
            </a>
            {view.currentTaskId !== taskId && (
              <a
                className={css.actionLink}
                href={directoryLink('tasks', { item: view.currentTaskId })}
              >
                {c('打开最新轮次任务', 'Open latest round task')}
              </a>
            )}
            {view.versions.map((v) => (
              <a
                className={css.actionLink}
                key={v.version}
                href={directoryLink('tasks', { item: v.taskId, report: String(v.reportVersion) })}
              >
                {c('已交付版本', 'Delivered version')} {v.version}
              </a>
            ))}
          </div>
          {view.canContinue && !pending && !fault && (
            <form
              className={css.form}
              onSubmit={(event) => {
                event.preventDefault()
                if (text.trim())
                  void send({
                    taskId,
                    requestId: crypto.randomUUID(),
                    expectedVersion: view.version,
                    input: text,
                  })
              }}
            >
              <label>
                {c('继续原工作', 'Continue original work')}
                <textarea
                  rows={3}
                  maxLength={6000}
                  required
                  disabled={busy}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                />
              </label>
              <button type="submit" disabled={busy || !text.trim()}>
                {c('提交后续轮次', 'Submit follow-up round')}
              </button>
            </form>
          )}
          {!view.canContinue && ['succeeded', 'cancelled'].includes(view.state) && (
            <p>
              {c(
                '请在员工对外调用中核对续办授权。',
                'Review the caller’s grant in employee integrations before continuing.',
              )}
            </p>
          )}
        </>
      )}
      {pending?.taskId === taskId && (
        <>
          <p role="status">
            {busy
              ? c('正在核对原工作请求。', 'Checking the original work request.')
              : c(
                  '上次续办的结果待核对，已保留原输入。',
                  'The last follow-up needs reconciliation. Your input is preserved.',
                )}
          </p>
          <label>
            {c('上次续办输入', 'Previous follow-up input')}
            <textarea readOnly rows={3} value={pending.input} />
          </label>
          <button
            type="button"
            disabled={busy}
            {...recoveryPress}
            onClick={() => void send(pending)}
          >
            {c('核对上次续办', 'Recover previous submission')}
          </button>
        </>
      )}
      {pending && pending.taskId !== taskId && (
        <a href={directoryLink('tasks', { item: pending.taskId })}>
          {c('打开待核对的原任务', 'Open task with pending submission')}
        </a>
      )}
      {fault && (
        <p role="alert">
          {c(
            '续办恢复记录无法读取，请先核对原工作。',
            'The recovery record is unreadable. Check the original work first.',
          )}
        </p>
      )}
      {!view && !error && (
        <p role="status">{c('正在核对原 API 工作…', 'Checking original API work…')}</p>
      )}
      {!view && error && (
        <button type="button" disabled={busy} onClick={() => setRefresh((n) => n + 1)}>
          {c('重新读取', 'Reload work')}
        </button>
      )}
    </section>
  )
}
