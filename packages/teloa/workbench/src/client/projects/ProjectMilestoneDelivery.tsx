import { useState } from 'react'
import {
  milestoneDeliveryReceipt,
  reviewMilestoneDelivery,
  type MilestoneDelivery,
  type ReviewMilestoneDelivery,
} from '@teloa/protocol'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { directoryLink } from '../work/directory-route.ts'
import { useProjectCommand } from './project-command.ts'
import css from './ProjectWorkspace.module.css'

export function ProjectMilestoneDelivery({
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
  const { t } = useI18n()
  const path =
    '/api/projects/' +
    encodeURIComponent(project) +
    '/milestone-deliveries/' +
    encodeURIComponent(id)
  const read = useBusinessRead<MilestoneDelivery>(path, revision, true)
  const delivery = read.data
  if (!delivery || delivery.id !== id || delivery.projectId !== project)
    return (
      <RequestStatus
        error={
          read.error ?? (read.data !== undefined ? t('task.directory.responseMismatch') : undefined)
        }
        retry={refresh}
      />
    )
  return (
    <DeliveryReview
      key={scope + ':' + id}
      delivery={delivery}
      path={path}
      scope={scope}
      refresh={refresh}
    />
  )
}

function DeliveryReview({
  delivery,
  path,
  scope,
  refresh,
}: {
  delivery: MilestoneDelivery
  path: string
  scope: string
  refresh: () => void
}) {
  const { t, number } = useI18n()
  const [checks, setChecks] = useState(() => delivery.criteria.map(() => false))
  const [reason, setReason] = useState('')
  const [settled, setSettled] = useState(false)
  const { book, pending, busy, error, missing, check, send } = useProjectCommand({
    receiptSchema: milestoneDeliveryReceipt,
    key: 'teloa:milestone-review:' + scope + ':' + delivery.projectId + ':' + delivery.id,
    schema: reviewMilestoneDelivery,
    path: path + '/review',
    operation: (input) => ({
      kind: 'review-milestone',
      projectId: delivery.projectId,
      id: delivery.id,
      ...input,
    }),
    matches: (saved) =>
      saved.id === delivery.projectId &&
      saved.deliveryId === delivery.id &&
      saved.version === delivery.version,
    onSaved: () => setSettled(true),
    refresh,
  })
  function save(decision: ReviewMilestoneDelivery['decision']) {
    if (settled || delivery.status !== 'submitted') return
    const input = reviewMilestoneDelivery.safeParse({
      requestId: crypto.randomUUID(),
      decision,
      checks,
      reason,
    })
    if (input.success) void send(input.data)
  }

  return (
    <div className={css.form} data-milestone-delivery={delivery.id}>
      <header>
        <h3>{delivery.title}</h3>
        <small>
          v{number(delivery.version)} · {t('delivery.' + delivery.status)}
        </small>
      </header>
      <MarkdownPreview markdown={delivery.body} images={false} />
      {delivery.reports.length > 0 && (
        <section className={css.relationSection} aria-label={t('delivery.evidence')}>
          <h3>{t('delivery.evidence')}</h3>
          <ul>
            {delivery.reports.map((report) => (
              <li key={report.reportId}>
                <a
                  className={css.itemOpen}
                  href={directoryLink('tasks', {
                    project: delivery.projectId,
                    team: report.teamId,
                    item: report.taskId,
                    report: String(report.version),
                  })}
                >
                  {report.title} · v{number(report.version)}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {pending && (
        <div className={css.notice}>
          <button type="button" disabled={busy} onClick={() => void check()}>
            {t('project.context.check')}
          </button>
          {missing && delivery.status === 'submitted' && (
            <button type="button" disabled={busy} onClick={() => void send()}>
              {t('project.task.resend')}
            </button>
          )}
          {missing && delivery.status !== 'submitted' && (
            <button type="button" onClick={() => book.remember(null)}>
              {t('recovery.discard')}
            </button>
          )}
        </div>
      )}
      {book.pending === 'damaged' && (
        <p role="alert">
          {t('error.browserRecoveryStorage')}{' '}
          <button type="button" onClick={() => book.remember(null)}>
            {t('recovery.discard')}
          </button>
        </p>
      )}
      {book.storageError && <p role="alert">{t(book.storageError)}</p>}
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy || !!book.pending || settled || delivery.status !== 'submitted'}>
        <legend>{t('project.staffing.criteria')}</legend>
        {delivery.criteria.map((criterion, index) => (
          <label key={index}>
            <span>
              <input
                type="checkbox"
                checked={delivery.review?.checks[index] ?? pending?.checks[index] ?? checks[index]}
                onChange={(e) => {
                  const value = e.target.checked
                  setChecks((current) =>
                    current.map((checked, i) => (i === index ? value : checked)),
                  )
                }}
              />{' '}
              {criterion}
            </span>
          </label>
        ))}
        {delivery.review ? (
          <p>{delivery.review.reason}</p>
        ) : (
          <label>
            {t('project.milestones.reviewNote')}
            <textarea
              rows={3}
              maxLength={4000}
              value={pending?.reason ?? reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        )}
        {delivery.status === 'submitted' && (
          <div>
            <button
              type="button"
              disabled={!reason.trim() || !checks.every(Boolean)}
              onClick={() => save('accept')}
            >
              {t('delivery.accept')}
            </button>
            <button type="button" disabled={!reason.trim()} onClick={() => save('return')}>
              {t('task.detail.operation.changes')}
            </button>
          </div>
        )}
      </fieldset>
    </div>
  )
}
