import { useState } from 'react'
import {
  projectAdjustmentReceipt,
  reviewProjectAdjustment,
  type ProjectAdjustment,
  type ProjectAdjustmentDetail,
  type ProjectAdjustmentSettings,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import { directoryLink } from '../work/directory-route.ts'
import { useProjectCommand } from './project-command.ts'
import css from './ProjectWorkspace.module.css'

const fields = {
  goal: 'project.goal',
  scope: 'project.staffing.scope',
  outOfScope: 'project.staffing.outOfScope',
  dueDate: 'project.dueDate',
  employeeIds: 'collaboration.form.selectMembers',
} satisfies Record<Exclude<keyof ProjectAdjustmentSettings, 'milestones'>, string>
const status = {
  proposed: 'delivery.submitted',
  adopted: 'project.adjustment.adopted',
  returned: 'delivery.returned',
}
export const adjustmentLink = (id: string) => '#attention?' + new URLSearchParams({ item: id })

export function ProjectAdjustments({
  project,
  revision,
  refresh,
}: {
  project: string
  revision: number
  refresh: () => void
}) {
  const { t } = useI18n()
  const history = useDirectoryPages<Pick<ProjectAdjustment, 'id' | 'reason' | 'status'>>(
    '/api/projects/' + encodeURIComponent(project) + '/adjustments',
    revision,
    { preserveVisibleRange: true, cursorParameter: 'before' },
  )
  if (!history.error && !history.page?.items.length) return null
  return (
    <section className={css.relationSection} aria-label={t('project.adjustment.title')}>
      <header>
        <h3>{t('project.adjustment.title')}</h3>
      </header>
      {history.error && <RequestStatus error={history.error} retry={refresh} />}
      {history.page?.items.map((item) => (
        <p key={item.id}>
          <a href={adjustmentLink(item.id)}>{item.reason}</a> · {t(status[item.status])}
        </p>
      ))}
      {history.page?.next && (
        <button
          type="button"
          disabled={!history.fresh || history.loadingMore}
          onClick={() => void history.more()}
        >
          {t('common.loadMore')}
        </button>
      )}
    </section>
  )
}

export function ProjectAdjustmentReview({
  project,
  id,
  scope,
  revision,
  refresh,
}: {
  project: string
  id: string
  scope: string
  revision: number
  refresh: () => void
}) {
  const path =
    '/api/projects/' + encodeURIComponent(project) + '/adjustments/' + encodeURIComponent(id)
  const read = useBusinessRead<ProjectAdjustmentDetail>(path, revision, true)
  if (read.data?.id !== id || read.data.projectId !== project)
    return <RequestStatus error={read.error} retry={refresh} />
  return (
    <Review key={scope + ':' + id} item={read.data} path={path} scope={scope} refresh={refresh} />
  )
}

function Review({
  item,
  path,
  scope,
  refresh,
}: {
  item: ProjectAdjustmentDetail
  path: string
  scope: string
  refresh: () => void
}) {
  const { t, number } = useI18n()
  const [reason, setReason] = useState('')
  const [settled, setSettled] = useState(false)
  const stale = item.projectRevision !== item.currentRevision || item.milestonePlanChanged === true
  const { book, pending, busy, error, missing, check, send } = useProjectCommand({
    schema: reviewProjectAdjustment,
    receiptSchema: projectAdjustmentReceipt,
    key: 'teloa:project-adjustment:' + scope + ':' + item.id,
    path: path + '/review',
    operation: (input) => ({
      kind: 'review-adjustment',
      projectId: item.projectId,
      adjustmentId: item.id,
      ...input,
    }),
    matches: (receipt, input) =>
      receipt.id === item.projectId &&
      receipt.adjustmentId === item.id &&
      (input.decision !== 'adopt' || receipt.revision === item.projectRevision + 1),
    onSaved: () => setSettled(true),
    refresh,
  })
  const canReview = item.status === 'proposed' && !settled
  const canResend = canReview && pending && (!stale || pending.decision === 'return')
  function save(decision: 'adopt' | 'return') {
    if (!canReview || (decision === 'adopt' && stale)) return
    const input = reviewProjectAdjustment.safeParse({
      requestId: crypto.randomUUID(),
      decision,
      reason,
    })
    if (input.success) void send(input.data)
  }
  function value(raw?: string | string[] | null) {
    if (Array.isArray(raw))
      return (
        raw.map((id) => item.members.find((member) => member.id === id)?.name ?? id).join('、') ||
        '—'
      )
    return raw || '—'
  }
  function plan(stages: ProjectAdjustmentSettings['milestones']) {
    if (!stages?.length) return <p>—</p>
    return (
      <ol>
        {stages.map((stage, position) => (
          <li key={stage.id ?? position}>
            <strong>{stage.title}</strong>
            <p>{stage.acceptance}</p>
            {!!stage.taskIds?.length && (
              <ul>
                {stage.taskIds.map((id) => {
                  const task = item.tasks.find((entry) => entry.id === id)
                  return (
                    <li key={id}>
                      {task ? (
                        <a
                          href={directoryLink('tasks', {
                            team: task.teamId,
                            item: id,
                            project: item.projectId,
                          })}
                        >
                          {task.title}
                        </a>
                      ) : (
                        id
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </li>
        ))}
      </ol>
    )
  }
  const author = item.members.find((member) => member.id === item.authorId)
  return (
    <section
      aria-label={t('project.adjustment.title')}
      className={css.form}
      data-project-adjustment={item.id}
    >
      <header>
        <strong>{t('project.adjustment.title')}</strong>
        <span>
          {author?.name ?? item.authorId} · {t(status[item.status])}
        </span>
      </header>
      <p>{item.reason}</p>
      <p>
        {t('project.staffing.saved')} · {number(item.projectRevision)}
      </p>
      {(Object.keys(fields) as (keyof typeof fields)[])
        .filter((field) => field in item.settings)
        .map((field) => (
          <fieldset key={field}>
            <legend>{t(fields[field])}</legend>
            <p>
              {t('project.adjustment.before')} · {value(item.previous[field])}
            </p>
            <p>
              {t('project.adjustment.after')} · {value(item.settings[field])}
            </p>
          </fieldset>
        ))}
      {item.settings.milestones && (
        <fieldset>
          <legend>{t('project.milestones.title')}</legend>
          <p>{t('project.adjustment.before')}</p>
          {plan(item.previous.milestones)}
          <p>{t('project.adjustment.after')}</p>
          {plan(item.settings.milestones)}
        </fieldset>
      )}
      <div>
        {item.impact.budget && (
          <p>
            {t('project.adjustment.budget')} · {item.impact.budget}
          </p>
        )}
        {item.tasks
          .filter((task) => item.impact.taskIds.includes(task.id))
          .map((task) => (
            <p key={task.id}>
              <a
                href={directoryLink('tasks', {
                  team: task.teamId,
                  item: task.id,
                  project: item.projectId,
                })}
              >
                {task.title}
              </a>
            </p>
          ))}
      </div>
      {item.review && (
        <p>
          {item.review.reason}
          {item.review.appliedRevision != null &&
            ' · ' + t('project.staffing.saved') + ' ' + number(item.review.appliedRevision)}
        </p>
      )}
      {canReview && stale && <p role="status">{t('error.conflict')}</p>}
      {error && <p role="alert">{error}</p>}
      {book.storageError && <p role="alert">{t(book.storageError)}</p>}
      {book.pending === 'damaged' && <p role="alert">{t('error.browserRecoveryStorage')}</p>}
      {pending && (
        <button type="button" disabled={busy} onClick={() => void check()}>
          {t('project.context.check')}
        </button>
      )}
      {missing && canResend && (
        <button type="button" disabled={busy} onClick={() => void send()}>
          {t('project.task.resend')}
        </button>
      )}
      {((missing && !canResend) || book.pending === 'damaged') && (
        <button type="button" disabled={busy} onClick={() => book.remember(null)}>
          {t('recovery.discard')}
        </button>
      )}
      {canReview && !book.pending && (
        <fieldset disabled={busy}>
          <label>
            {t('project.milestones.reviewNote')}
            <textarea
              rows={3}
              maxLength={4000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <button type="button" disabled={!reason.trim() || stale} onClick={() => save('adopt')}>
            {t('business.changes.adopt')}
          </button>
          <button type="button" disabled={!reason.trim()} onClick={() => save('return')}>
            {t('task.detail.operation.changes')}
          </button>
        </fieldset>
      )}
    </section>
  )
}
