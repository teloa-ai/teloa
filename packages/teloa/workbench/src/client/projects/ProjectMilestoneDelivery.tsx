import { useEffect, useRef, useState } from 'react'
import {
  canonicalJson,
  milestoneDeliveryReceipt,
  projectCommandReceipt,
  reviewMilestoneDelivery,
  type MilestoneDelivery,
  type ReviewMilestoneDelivery,
} from '@teloa/protocol'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { contentDigest } from '../content-digest.ts'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { directoryLink } from '../work/directory-route.ts'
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
  const path =
    '/api/projects/' +
    encodeURIComponent(project) +
    '/milestone-deliveries/' +
    encodeURIComponent(id)
  const read = useBusinessRead<MilestoneDelivery>(path, revision, true)
  const delivery = read.data
  if (!delivery || delivery.id !== id || delivery.projectId !== project)
    return <RequestStatus error={read.error} retry={refresh} />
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
  const book = usePendingCommand(
    'teloa:milestone-review:' + scope + ':' + delivery.projectId + ':' + delivery.id,
    reviewMilestoneDelivery,
  )
  const [checks, setChecks] = useState(() => delivery.criteria.map(() => false))
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [missing, setMissing] = useState(false)
  const [settled, setSettled] = useState(false)
  const lock = useRef(false)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const pending = book.pending && book.pending !== 'damaged' ? book.pending : null

  async function perform(
    action: 'save' | 'check' | 'resend',
    decision?: ReviewMilestoneDelivery['decision'],
  ) {
    if (
      lock.current ||
      book.pending === 'damaged' ||
      (action === 'save' && (pending || settled || delivery.status !== 'submitted')) ||
      (action === 'resend' && (!pending || !missing || delivery.status !== 'submitted'))
    )
      return
    const command =
      pending ??
      reviewMilestoneDelivery.safeParse({
        requestId: crypto.randomUUID(),
        decision,
        checks,
        reason,
      }).data
    if (!command || (!pending && !book.remember(command))) return
    lock.current = true
    setBusy(true)
    setError('')
    setMissing(false)
    try {
      let saved
      if (action === 'check') {
        const { requestId, ...input } = command
        const receipt = projectCommandReceipt.parse(
          await teamRequest('/api/projects/requests/' + requestId),
        )
        const digest = contentDigest(
          new TextEncoder().encode(
            canonicalJson({
              kind: 'review-milestone',
              projectId: delivery.projectId,
              id: delivery.id,
              ...input,
            }),
          ),
        )
        if (receipt.requestId !== requestId || receipt.digest !== digest)
          throw Error(t('error.conflict'))
        saved = milestoneDeliveryReceipt.parse({
          id: receipt.id,
          revision: receipt.revision,
          deliveryId: receipt.deliveryId,
          version: receipt.version,
        })
      } else {
        saved = milestoneDeliveryReceipt.parse(await teamRequest(path + '/review', 'POST', command))
      }
      if (
        saved.id !== delivery.projectId ||
        saved.deliveryId !== delivery.id ||
        saved.version !== delivery.version
      )
        throw Error(t('error.conflict'))
      if (live.current) {
        setSettled(true)
        book.remember(null)
        refresh()
      }
    } catch (cause) {
      if (!live.current) return
      if (action === 'check' && cause instanceof TeamRequestError && cause.status === 404) {
        setMissing(true)
        setError(t('project.task.receiptMissing'))
      } else if (
        action !== 'check' &&
        cause instanceof TeamRequestError &&
        [400, 403, 404, 409, 413, 422].includes(cause.status) &&
        cause.message !== 'project_request_changed'
      ) {
        book.remember(null)
        setError(cause.status === 409 ? t('error.conflict') : cause.message)
        refresh()
      } else setError(action === 'check' ? (cause as Error).message : t('business.records.unknown'))
    } finally {
      lock.current = false
      if (live.current) setBusy(false)
    }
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
          <button type="button" disabled={busy} onClick={() => void perform('check')}>
            {t('project.context.check')}
          </button>
          {missing && delivery.status === 'submitted' && (
            <button type="button" disabled={busy} onClick={() => void perform('resend')}>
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
              onClick={() => void perform('save', 'accept')}
            >
              {t('delivery.accept')}
            </button>
            <button
              type="button"
              disabled={!reason.trim()}
              onClick={() => void perform('save', 'return')}
            >
              {t('task.detail.operation.changes')}
            </button>
          </div>
        )}
      </fieldset>
    </div>
  )
}
