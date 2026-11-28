import { useRef, useState } from 'react'
import { deliveryCommand, deliveryReceipt, readReportEdition } from '@teloa/protocol'
import type {
  DeliveryCommand,
  ReportDetail,
  WorkDelivery,
  WorkFollowUp,
  WorkReport,
} from '@teloa/protocol'
import { usePendingCommand } from '../use-pending-command.ts'
import { useMousePress } from '../use-mouse-press.ts'
import { useTaskCommand, ResubmitTaskCommand, type TaskCommandAction } from './use-task-command.tsx'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { useRecordEvidence } from '../business/use-record-evidence.ts'
import { useI18n } from '../i18n/provider.tsx'
import css from './TaskPage.module.css'
import { ReportFollowUp } from './ReportFollowUp.tsx'
import { directoryLink } from './directory-route.ts'
import { evidenceDownloadPath } from '../artifacts/ArtifactAssetPreview.tsx'
import { ReportPreviewButton } from '../artifacts/ArtifactReader.tsx'

type WithoutRequest<T> = T extends { requestId: string } ? Omit<T, 'requestId'> : never
type Command = WithoutRequest<DeliveryCommand>

/** The original completion form selects a concrete version, opens it, and records the reviewer's reason. */
export function TaskCompletion({
  team,
  taskId,
  session,
  basis,
  initialVersion = null,
  through = null,
  notice,
}: {
  team: string
  taskId: string
  session: string
  basis: WorkReport['basis']
  initialVersion?: number | null
  through?: string | null
  notice?: { report: ReportDetail; revision: number; resolved: boolean; refresh: () => void }
}) {
  const { t, dateTime } = useI18n()
  const reviewPress = useMousePress()
  const path = '/api/teams/' + team + '/assignments/' + taskId + '/delivery'
  const [localRevision, setRevision] = useState(0),
    [version, setVersion] = useState<number | null>(initialVersion),
    [before, setBefore] = useState<number | null>(null)
  const [reason, setReason] = useState(''),
    [title, setTitle] = useState(''),
    [body, setBody] = useState(''),
    [gaps, setGaps] = useState('')
  const [evidence, setEvidence] = useState<string[]>([]),
    [invalid, setInvalid] = useState(false)
  const sending = useRef(false)
  const write = useTaskCommand(
    session,
    team,
    taskId,
    path + '/commands',
    'delivery',
    deliveryReceipt,
  )
  const { pending, remember, storageError } = usePendingCommand(
    'teloa:pending-work-delivery:' + session + ':' + path,
    deliveryCommand,
  )
  const requested =
    pending === 'damaged' ||
    (notice && pending && !('reportId' in pending && pending.reportId === notice.report.id))
      ? null
      : pending
  const revision = localRevision + (notice?.revision ?? 0)
  const reviewerNote = useRef<HTMLTextAreaElement>(null)
  const [resolutionEvidence, setResolutionEvidence] = useState<Record<string, string[]>>({})
  const history = useBusinessRead<WorkDelivery>(
    path + (before ? '?before=' + before : ''),
    revision,
    true,
  )
  const work =
    history.data?.task?.taskId === taskId && history.data.task.teamId === team
      ? history.data
      : undefined
  const follow = useBusinessRead<WorkFollowUp>(
    notice
      ? null
      : path + '/follow-up' + (through ? '?through=' + encodeURIComponent(through) : ''),
    revision,
    true,
  )
  const shown = notice?.report.version ?? version ?? work?.versions[0]?.version
  const selectedDetail = useBusinessRead<ReportDetail>(
    shown && !notice ? path + '/versions/' + shown : null,
    revision,
  )
  const raw = notice?.report ?? selectedDetail.data
  const header = work?.versions.find((item) => item.version === shown)
  const parsed = shown
    ? readReportEdition(raw, taskId, shown, header?.id ?? notice?.report.id)
    : undefined
  const edition = header && parsed?.status !== header.status ? undefined : parsed
  const detail = {
    data: edition,
    error:
      selectedDetail.error ??
      (raw !== undefined && !edition ? t('task.directory.responseMismatch') : undefined),
  }
  const retryRead = () => (notice ? notice.refresh() : setRevision((value) => value + 1))
  const [evidenceAttempt, retryEvidence] = useState(0)
  const candidates = useRecordEvidence(
    team,
    !notice && work?.task.ownerHandles ? work.task.recordId : null,
    'recordVersionId' in basis ? basis.recordVersionId : null,
    null,
    revision + evidenceAttempt,
  )
  async function run(input: Command | DeliveryCommand, mode: TaskCommandAction = 'send') {
    const recovering = mode !== 'send'
    if (
      sending.current ||
      pending === 'damaged' ||
      recovering !== Boolean(requested) ||
      (requested && (!('requestId' in input) || requested.requestId !== input.requestId))
    )
      return
    const checked = deliveryCommand.safeParse(
      'requestId' in input ? input : { ...input, requestId: crypto.randomUUID() },
    )
    if (!checked.success) {
      setInvalid(true)
      return
    }
    const request = checked.data
    if (!requested && !remember(request)) return
    setInvalid(false)
    sending.current = true
    try {
      const receipt = await write.submit(request, mode)
      if (!receipt || !remember(null)) return
      if (request.action === 'submit') {
        setBody('')
        setTitle('')
        setGaps('')
        setEvidence([])
        setResolutionEvidence({})
      }
      setReason('')
      setBefore(null)
      setVersion(receipt.version || null)
      setRevision((v) => v + 1)
      notice?.refresh()
    } finally {
      sending.current = false
    }
  }
  function recheck() {
    if (!remember(null)) return
    write.clearError()
    setRevision((v) => v + 1)
  }
  if (!work)
    return (
      <RequestStatus
        error={
          history.error ??
          (history.data !== undefined ? t('task.directory.responseMismatch') : undefined)
        }
        retry={() => setRevision((n) => n + 1)}
      />
    )
  if (through)
    return (
      <section className={css.block} data-work-delivery={taskId}>
        <h3>
          {work.task.title} · {t('delivery.boardSnapshot')}
        </h3>
        <a href={directoryLink('tasks', { team, item: taskId })}>{t('delivery.openCurrent')}</a>
        {initialVersion &&
          (detail.data ? (
            <article data-report-version={detail.data.version}>
              <h4>
                {detail.data.title} · v{detail.data.version}
              </h4>
              <ReportPreviewButton
                team={team}
                task={taskId}
                version={detail.data.version}
                expectedId={detail.data.id}
                fixed
              />
              <p style={{ whiteSpace: 'pre-wrap' }}>{detail.data.report.body}</p>
              <ul>
                {detail.data.files.map((ref) => (
                  <li key={ref.id}>
                    <a download href={evidenceDownloadPath({ file: ref, employee: null })}>
                      {ref.id}
                    </a>{' '}
                    · {ref.digest}
                  </li>
                ))}
              </ul>
            </article>
          ) : (
            <RequestStatus error={detail.error} retry={retryRead} />
          ))}
        {follow.data ? (
          <ReportFollowUp
            team={team}
            task={taskId}
            follow={follow.data}
            through={through}
            open={false}
            onSaved={() => setRevision((v) => v + 1)}
          />
        ) : (
          <RequestStatus error={follow.error} />
        )}
      </section>
    )
  const { task } = work,
    latest = work.versions[0],
    atHead = before === null && detail.data?.version === work.latestVersion
  const open = !['cancelled', 'completed'].includes(task.state)
  const formDisabled = write.busy || !!pending
  const canSubmit =
    !notice && task.ownerHandles && open && !['paused', 'awaiting-review'].includes(task.state)
  const child = !!task.parentTaskId
  const canReview =
    atHead &&
    latest &&
    latest.id === detail.data?.id &&
    (!notice ||
      (!notice.resolved &&
        latest.id === notice.report.id &&
        notice.report.status === 'submitted')) &&
    ((latest.status === 'submitted' && task.reviewer.kind === 'owner') ||
      (latest.status === 'accepted' &&
        (task.state === 'completed' || (child && task.state === 'waiting'))))
  const resolutions = (follow.data?.gaps ?? [])
    .filter((g) => g.status === 'open' && resolutionEvidence[g.id]?.length)
    .map((g) => ({ gapId: g.id, evidence: resolutionEvidence[g.id]! }))
  const selectedEvidence = child ? resolutions.flatMap((r) => r.evidence) : evidence
  const verifiedFiles = (candidates.data?.evidence ?? []).filter((file) =>
    selectedEvidence.includes(file.id),
  )
  const selectionAvailable = selectedEvidence.every((id) =>
    verifiedFiles.some((file) => file.id === id),
  )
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
            : task.reviewer.kind === 'direct'
              ? t('delivery.direct')
              : task.reviewer.employeeId}
      </p>
      {write.error && <p role="alert">{write.error}</p>}
      {invalid && <p role="alert">{t('task.detail.reviewCurrent')}</p>}
      {storageError && <p role="alert">{t(storageError)}</p>}
      {pending === 'damaged' && (
        <div role="alert">
          <p>{t('recovery.nextStep')}</p>
          <button type="button" onClick={recheck}>
            {t('recovery.discard')}
          </button>
        </div>
      )}
      {notice && pending && pending !== 'damaged' && !requested && (
        <a
          href={directoryLink('tasks', {
            team,
            item: taskId,
            report: 'version' in pending ? String(pending.version) : undefined,
          })}
        >
          {t('delivery.retry')}
        </a>
      )}
      {requested && (
        <div className={css.pendingAction}>
          {requested.action === 'submit' ? (
            <p>{requested.report.title}</p>
          ) : 'version' in requested ? (
            <p>
              v{requested.version} · {requested.reason}
            </p>
          ) : null}
          {write.rejected ? (
            <button type="button" onClick={recheck}>
              {t('task.detail.reviewCurrent')}
            </button>
          ) : (
            <button
              type="button"
              disabled={write.busy}
              onClick={() => void run(requested, 'check')}
            >
              {t('delivery.retry')}
            </button>
          )}
          {write.canResubmit(requested.requestId) && (
            <ResubmitTaskCommand busy={write.busy} submit={() => void run(requested, 'resubmit')} />
          )}
        </div>
      )}
      <div className={css.buttons}>
        {!notice && open && !task.ownerHandles && (
          <button
            type="button"
            disabled={formDisabled}
            onClick={() => void run({ action: 'take-over' })}
          >
            {t('delivery.take')}
          </button>
        )}
        {!notice && open && task.reviewer.kind !== 'owner' && (
          <button
            type="button"
            disabled={formDisabled}
            onClick={() => void run({ action: 'review-myself' })}
          >
            {t('delivery.mine')}
          </button>
        )}
      </div>
      {follow.data && (
        <ReportFollowUp
          team={team}
          task={taskId}
          follow={follow.data}
          open={open}
          onSaved={() => setRevision((v) => v + 1)}
        />
      )}
      {follow.error && <RequestStatus error={follow.error} />}
      {canSubmit && (
        <form
          className={css.form}
          onSubmit={(e) => {
            e.preventDefault()
            if (!selectionAvailable) return
            const refs = verifiedFiles.map(({ id, digest, recordVersionId }) => ({
              id,
              digest,
              recordVersionId,
            }))
            const missing = gaps
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean)
              .map((s, i) => ({ key: 'item-' + (i + 1), title: s }))
            void run({
              action: 'submit',
              expectedVersion: work.latestVersion,
              report: {
                title,
                body,
                basis,
                evidence: refs,
                gaps: missing,
                ...(child ? { resolutions } : {}),
              },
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
          {candidates.error && (
            <p role="alert">
              {t('delivery.evidence')} · {t('business.records.readError')}{' '}
              <button type="button" onClick={() => retryEvidence((n) => n + 1)}>
                {t('common.retry')}
              </button>
            </p>
          )}
          {child ? (
            follow.data?.gaps
              .filter((g) => g.status === 'open')
              .map((g) => (
                <fieldset data-gap-evidence={g.id} key={g.id}>
                  <legend>{g.title}</legend>
                  {(candidates.data?.evidence ?? []).map((ref) => (
                    <label key={ref.id}>
                      <input
                        type="checkbox"
                        checked={resolutionEvidence[g.id]?.includes(ref.id) ?? false}
                        onChange={(e) => {
                          const selected = resolutionEvidence[g.id] ?? []
                          setResolutionEvidence({
                            ...resolutionEvidence,
                            [g.id]: e.target.checked
                              ? [...selected, ref.id]
                              : selected.filter((id) => id !== ref.id),
                          })
                        }}
                      />
                      {ref.title}
                    </label>
                  ))}
                </fieldset>
              ))
          ) : candidates.data?.evidence.length ? (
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
          {!child && (
            <label>
              {t('delivery.gaps')}
              <textarea rows={2} value={gaps} onChange={(e) => setGaps(e.target.value)} />
            </label>
          )}
          <button
            type="submit"
            disabled={
              formDisabled ||
              !selectionAvailable ||
              !title.trim() ||
              !body.trim() ||
              (child && !resolutions.length)
            }
          >
            {t('delivery.submit')}
          </button>
        </form>
      )}
      {!notice && work.versions.length > 0 && (
        <>
          <label>
            {t('delivery.versions')}
            <select value={shown ?? ''} onChange={(e) => setVersion(Number(e.target.value))}>
              {shown && detail.data && !work.versions.some((v) => v.version === shown) && (
                <option value={shown}>
                  {detail.data.title} · v{shown}
                </option>
              )}
              {work.versions.map((row) => (
                <option key={row.id} value={row.version}>
                  {row.title} · v{row.version} ·{' '}
                  {t(
                    row.status === 'accepted' && task.reviewer.kind === 'direct'
                      ? 'delivery.direct'
                      : 'delivery.' + row.status,
                  )}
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
            <ReportPreviewButton
              team={team}
              task={taskId}
              expectedId={detail.data.id}
              version={detail.data.version}
              {...(canReview
                ? { edit: () => requestAnimationFrame(() => reviewerNote.current?.focus()) }
                : {})}
            />
            {!notice && <p style={{ whiteSpace: 'pre-wrap' }}>{detail.data.report.body}</p>}
            <time>{dateTime(new Date(detail.data.createdAt))}</time>
            <ul>
              {detail.data.files.map((ref) => (
                <li key={ref.id}>
                  <a download href={evidenceDownloadPath({ file: ref, employee: null })}>
                    {ref.id}
                  </a>{' '}
                  · {ref.digest}
                </li>
              ))}
              {detail.data.report.gaps.map((g) => (
                <li key={g.key}>{g.title}</li>
              ))}
              {detail.data.report.resolutions?.map((r) => (
                <li key={r.gapId}>
                  {follow.data?.gaps.find((g) => g.id === r.gapId)?.title ?? r.gapId} ·{' '}
                  {r.evidence.join(', ')}
                </li>
              ))}
            </ul>
            {detail.data.decisions.map((d, i) => (
              <p key={i}>
                {t(
                  d.actor.kind === 'direct'
                    ? 'delivery.direct'
                    : d.decision === 'end-follow-up'
                      ? 'delivery.superseded'
                      : d.decision === 'accept'
                        ? 'delivery.accept'
                        : d.decision === 'return'
                          ? 'task.detail.operation.changes'
                          : d.decision === 'refer'
                            ? 'delivery.referred'
                            : 'delivery.withdraw',
                )}{' '}
                {d.actor.kind === 'direct' ? '' : ' · ' + d.reason}
              </p>
            ))}
          </article>
        ) : (
          <RequestStatus error={detail.error} retry={retryRead} />
        ))}
      {canReview && (
        <form className={css.form} onSubmit={(e) => e.preventDefault()}>
          <label>
            {t('taskCompletion.note')}
            <textarea
              ref={reviewerNote}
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
                  {...reviewPress}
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
