import { useRef, useState } from 'react'
import type {
  BusinessEvidence,
  DeliveryCommand,
  DeliveryReceipt,
  ReportDetail,
  WorkDelivery,
} from '@teloa/protocol'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import css from './TaskPage.module.css'

type WithoutRequest<T> = T extends { requestId: string } ? Omit<T, 'requestId'> : never
type Command = WithoutRequest<DeliveryCommand>

/** The original completion form selects a concrete version, opens it, and records the reviewer's reason. */
export function TaskCompletion({
  team,
  taskId,
  basis,
}: {
  team: string
  taskId: string
  basis: { recordVersionId: string; factId: string }
}) {
  const { t, dateTime } = useI18n()
  const path = '/api/teams/' + team + '/assignments/' + taskId + '/delivery'
  const [revision, setRevision] = useState(0),
    [version, setVersion] = useState<number | null>(null),
    [before, setBefore] = useState<number | null>(null)
  const [reason, setReason] = useState(''),
    [title, setTitle] = useState(''),
    [body, setBody] = useState(''),
    [gaps, setGaps] = useState('')
  const [evidence, setEvidence] = useState<string[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const pending = useRef<DeliveryCommand>()
  const history = useBusinessRead<WorkDelivery>(
    path + (before ? '?before=' + before : ''),
    revision,
    true,
  )
  const work = history.data
  const shown = version ?? work?.versions[0]?.version
  const detail = useBusinessRead<ReportDetail>(shown ? path + '/versions/' + shown : null, revision)
  const candidates = useBusinessRead<{ evidence: BusinessEvidence[] }>(
    work?.task.ownerHandles
      ? '/api/teams/' +
          team +
          '/records/' +
          work.task.recordId +
          '/versions/' +
          basis.recordVersionId +
          '/evidence'
      : null,
    revision,
  )
  async function run(input: Command | DeliveryCommand) {
    if (busy) return
    const request = 'requestId' in input ? input : { ...input, requestId: crypto.randomUUID() }
    setBusy(true)
    setError('')
    pending.current = request
    try {
      const receipt = await teamRequest<DeliveryReceipt>(path + '/commands', 'POST', request)
      pending.current = undefined
      if (input.action === 'submit') {
        setBody('')
        setTitle('')
        setGaps('')
        setEvidence([])
      }
      setReason('')
      setBefore(null)
      setVersion(receipt.version || null)
      setRevision((v) => v + 1)
    } catch (e) {
      if (e instanceof TeamRequestError && e.status >= 400 && e.status < 500)
        pending.current = undefined
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (!work) return <RequestStatus error={history.error} />
  const { task } = work,
    latest = work.versions[0],
    atHead = before === null && detail.data?.version === work.latestVersion
  const open = !['cancelled', 'completed'].includes(task.state)
  const formDisabled = busy || !!pending.current
  return (
    <section
      className={css.block}
      aria-label={t('taskCompletion.aria')}
      data-work-delivery={taskId}
    >
      <h3>{t('taskCompletion.record')}</h3>
      <p>
        {t('delivery.reviewer')} ·{' '}
        {task.reviewer.kind === 'owner'
          ? t('business.task.self')
          : task.reviewer.kind === 'automatic'
            ? t('delivery.automatic')
            : task.reviewer.employeeId}
      </p>
      {error && (
        <p role="alert">
          {error}
          {pending.current && (
            <button type="button" onClick={() => pending.current && void run(pending.current)}>
              {t('delivery.retry')}
            </button>
          )}
        </p>
      )}
      <div className={css.buttons}>
        {open && !task.ownerHandles && (
          <button
            type="button"
            disabled={formDisabled}
            onClick={() => void run({ action: 'take-over' })}
          >
            {t('delivery.take')}
          </button>
        )}
        {open && task.reviewer.kind !== 'owner' && (
          <button
            type="button"
            disabled={formDisabled}
            onClick={() => void run({ action: 'review-myself' })}
          >
            {t('delivery.mine')}
          </button>
        )}
      </div>
      {task.ownerHandles && open && !['paused', 'awaiting-review'].includes(task.state) && (
        <form
          className={css.form}
          onSubmit={(e) => {
            e.preventDefault()
            const refs = (candidates.data?.evidence ?? [])
              .filter((v) => evidence.includes(v.id))
              .map(({ id, digest, recordVersionId }) => ({ id, digest, recordVersionId }))
            const missing = gaps
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean)
              .map((s, i) => ({ key: 'item-' + (i + 1), title: s }))
            void run({
              action: 'submit',
              expectedVersion: work.latestVersion,
              report: { title, body, basis, evidence: refs, gaps: missing },
            })
          }}
        >
          <label>
            {t('delivery.title')}
            <input
              required
              maxLength={240}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label>
            {t('delivery.body')}
            <textarea
              required
              rows={5}
              maxLength={64000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </label>
          {candidates.data?.evidence.length ? (
            <fieldset>
              <legend>{t('delivery.evidence')}</legend>
              {candidates.data.evidence.map((ref) => (
                <label key={ref.id}>
                  <input
                    type="checkbox"
                    checked={evidence.includes(ref.id)}
                    onChange={(e) =>
                      setEvidence(
                        e.target.checked
                          ? [...evidence, ref.id]
                          : evidence.filter((id) => id !== ref.id),
                      )
                    }
                  />
                  {ref.title}
                </label>
              ))}
            </fieldset>
          ) : null}
          <label>
            {t('delivery.gaps')}
            <textarea rows={2} value={gaps} onChange={(e) => setGaps(e.target.value)} />
          </label>
          <button type="submit" disabled={formDisabled || !title.trim() || !body.trim()}>
            {t('delivery.submit')}
          </button>
        </form>
      )}
      {work.versions.length > 0 && (
        <>
          <label>
            {t('delivery.versions')}
            <select value={shown ?? ''} onChange={(e) => setVersion(Number(e.target.value))}>
              {work.versions.map((row) => (
                <option key={row.id} value={row.version}>
                  {row.title} · v{row.version} · {t('delivery.' + row.status)}
                </option>
              ))}
            </select>
          </label>
          {work.nextBefore && (
            <button
              onClick={() => {
                setBefore(work.nextBefore)
                setVersion(null)
              }}
            >
              {t('business.records.more')}
            </button>
          )}
          {before && (
            <button
              onClick={() => {
                setBefore(null)
                setVersion(null)
              }}
            >
              {t('taskCompletion.load')}
            </button>
          )}
        </>
      )}
      {shown &&
        (detail.data ? (
          <article data-report-version={detail.data.version}>
            <h4>
              {detail.data.title} · v{detail.data.version}
            </h4>
            <p style={{ whiteSpace: 'pre-wrap' }}>{detail.data.report.body}</p>
            <time>{dateTime(new Date(detail.data.createdAt))}</time>
            <ul>
              {detail.data.report.evidence.map((ref) => (
                <li key={ref.id}>
                  <a download href={'/api/teams/' + team + '/evidence/' + ref.id + '/content'}>
                    {ref.id}
                  </a>{' '}
                  · {ref.digest}
                </li>
              ))}
              {detail.data.report.gaps.map((g) => (
                <li key={g.key}>{g.title}</li>
              ))}
            </ul>
            {detail.data.decisions.map((d, i) => (
              <p key={i}>
                {t(
                  d.decision === 'accept'
                    ? 'delivery.accept'
                    : d.decision === 'return'
                      ? 'task.detail.operation.changes'
                      : d.decision === 'refer'
                        ? 'delivery.referred'
                        : 'delivery.withdraw',
                )}{' '}
                · {d.reason}
              </p>
            ))}
          </article>
        ) : (
          <RequestStatus error={detail.error} />
        ))}
      {atHead &&
        latest &&
        ((latest.status === 'submitted' && task.reviewer.kind === 'owner') ||
          (latest.status === 'accepted' && task.state === 'completed')) && (
          <form className={css.form} onSubmit={(e) => e.preventDefault()}>
            <label>
              {t('taskCompletion.note')}
              <textarea
                required
                rows={3}
                maxLength={4000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            {latest.status === 'submitted' ? (
              <div className={css.buttons}>
                {(['accept', 'return'] as const).map((decision) => (
                  <button
                    key={decision}
                    type="button"
                    disabled={!reason.trim() || formDisabled}
                    onClick={() =>
                      void run({
                        action: 'review',
                        reportId: latest.id,
                        version: latest.version,
                        decision,
                        reason,
                      })
                    }
                  >
                    {t(decision === 'accept' ? 'delivery.accept' : 'task.detail.operation.changes')}
                  </button>
                ))}
              </div>
            ) : (
              <div className={css.buttons}>
                <button
                  type="button"
                  disabled={!reason.trim() || formDisabled}
                  onClick={() =>
                    void run({
                      action: 'request-revision',
                      reportId: latest.id,
                      version: latest.version,
                      reason,
                    })
                  }
                >
                  {t('delivery.amend')}
                </button>
                {detail.data?.decisions.at(-1)?.actor.kind === 'employee' && (
                  <button
                    type="button"
                    disabled={!reason.trim() || formDisabled}
                    onClick={() =>
                      void run({
                        action: 'withdraw-review',
                        reportId: latest.id,
                        version: latest.version,
                        reason,
                      })
                    }
                  >
                    {t('delivery.withdraw')}
                  </button>
                )}
              </div>
            )}
          </form>
        )}
    </section>
  )
}
