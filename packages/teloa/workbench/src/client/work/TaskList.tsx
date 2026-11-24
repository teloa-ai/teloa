import { useRef, type KeyboardEvent } from 'react'
import clsx from 'clsx'
import type { TaskDirectoryRow } from '@teloa/protocol'
import type { TeloaTranslate } from '../i18n/index.ts'
import { useI18n } from '../i18n/provider.tsx'
import { StatusLabel } from '../StatusLabel.tsx'
import css from './TaskPage.module.css'

const stateKeys = {
  pending: 'status.ready',
  queued: 'status.ready',
  running: 'status.running',
  waiting: 'status.waiting',
  'waiting-approval': 'attention.approval',
  'awaiting-review': 'delivery.submitted',
  blocked: 'status.blocked',
  paused: 'status.paused',
  completed: 'status.completed',
  cancelled: 'status.cancelled',
} as const
export const taskStateLabel = (state: TaskDirectoryRow['state'], t: TeloaTranslate) =>
  t(stateKeys[state])

export function taskOwnerLabel(
  task: Pick<TaskDirectoryRow, 'ownerHandles' | 'employeeName'>,
  t: TeloaTranslate,
) {
  if (task.ownerHandles) return t('home.owner.me')
  return task.employeeName ?? t('workspaceModel.assistant')
}

export function TaskList({
  rows,
  selected,
  select,
}: {
  rows: TaskDirectoryRow[]
  selected: string | null
  select: (id: string) => void
}) {
  const { t, dateTime } = useI18n(),
    list = useRef<HTMLDivElement>(null)
  function navigateRows(event: KeyboardEvent<HTMLDivElement>) {
    const entry =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('tr[data-teloa-entry]')
        : null
    const index = rows.findIndex((row) => row.id === entry?.dataset.teloaEntry)
    if (index < 0) return
    const next =
      event.key === 'ArrowDown'
        ? Math.min(rows.length - 1, index + 1)
        : event.key === 'ArrowUp'
          ? Math.max(0, index - 1)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? rows.length - 1
              : undefined
    if (next === undefined) return
    event.preventDefault()
    select(rows[next]!.id)
    requestAnimationFrame(() =>
      list.current?.querySelectorAll<HTMLButtonElement>('[data-teloa-task-open]')[next]?.focus(),
    )
  }
  return (
    <div ref={list} className={css.tableWrap} onKeyDown={navigateRows}>
      <table aria-label={t('task.list.aria')}>
        <thead>
          <tr>
            <th scope="col">{t('task.table.task')}</th>
            {!selected && <th scope="col">{t('task.table.owner')}</th>}
            <th scope="col">{t('task.table.state')}</th>
            {!selected && (
              <>
                <th scope="col">{t('task.table.attention')}</th>
                <th scope="col">{t('task.table.updated')}</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((task) => {
            const attention =
              task.attention === 'approval'
                ? t('attention.approval')
                : task.attention === 'quota'
                  ? t('planWork.budget.title')
                  : task.attention === 'review'
                    ? t('attention.review')
                    : task.attention === 'task-assignee'
                      ? t('task.detail.handoffPending')
                      : ''
            const owner = taskOwnerLabel(task, t)
            const status = taskStateLabel(task.state, t)
            return (
              <tr
                key={task.id}
                className={clsx(css.listRow, !!attention && css.listPinned)}
                data-active={task.id === selected || undefined}
                data-teloa-entry={task.id}
              >
                <td>
                  <button
                    type="button"
                    className={css.tableLink}
                    title={task.title}
                    data-teloa-task-open
                    aria-current={task.id === selected ? 'page' : undefined}
                    onClick={() => select(task.id)}
                  >
                    {task.title}
                  </button>
                  <small>
                    {task.teamName}
                    {selected ? ' · ' + owner : ''}
                  </small>
                </td>
                {!selected && <td data-label={t('task.table.owner')}>{owner}</td>}
                <td data-label={t('task.table.state')}>
                  <StatusLabel
                    label={status}
                    mark={
                      task.state === 'completed'
                        ? 'complete'
                        : task.state === 'running'
                          ? 'running'
                          : task.state === 'blocked'
                            ? 'blocked'
                            : task.state === 'paused'
                              ? 'paused'
                              : 'waiting'
                    }
                    tone={attention ? 'warn' : task.state === 'completed' ? 'good' : 'info'}
                  />
                  {selected && attention && <small>{attention}</small>}
                </td>
                {!selected && (
                  <>
                    <td data-label={t('task.table.attention')}>{attention || '—'}</td>
                    <td data-label={t('task.table.updated')}>{dateTime(task.updatedAt)}</td>
                  </>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
