import { useState } from 'react'
import type {
  TaskDirectoryRow,
  HandoffDetail,
  HandoffSummary,
  HandoffChange,
} from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { useBusinessRead, RequestStatus } from '../../business/read.tsx'
import { useWorkbenchWrite } from '../../use-workbench-write.ts'
import { useMousePress } from '../../use-mouse-press.ts'
import { directoryLink } from '../directory-route.ts'
import { ReportPreviewButton } from '../../artifacts/ArtifactReader.tsx'
import { ContextDrawer } from '../../ContextDrawer.tsx'
import { HandoffForm } from './HandoffForm.tsx'
import { SourceChanges } from './SourceChanges.tsx'
import css from '../TaskPage.module.css'

export function CrossTeamHandoffs({
  task,
  initialHandoff,
  revision,
  refresh,
}: {
  task: TaskDirectoryRow
  initialHandoff: string | null
  revision: number
  refresh: () => void
}) {
  const { t } = useI18n(),
    root = '/api/teams/' + task.teamId + '/assignments/' + task.id + '/handoffs'
  const [attempt, retry] = useState(0),
    [selected, setSelected] = useState<string | null>(initialHandoff),
    [create, setCreate] = useState(false)
  const list = useBusinessRead<{ items: HandoffSummary[] }>(root, revision + attempt, true)
  const items = list.data?.items
  const handoffs =
    Array.isArray(items) &&
    items.every(
      (item) =>
        (item?.sourceTask === task.id && item.sourceTeam === task.teamId) ||
        (item?.childTask === task.id && item.targetTeam === task.teamId),
    )
      ? items
      : undefined
  const chosen = handoffs?.find((item) => item.id === selected)
  const startPress = useMousePress()
  const finalReview = task.state === 'completed'
  const canAssign = !['cancelled', 'paused'].includes(task.state)
  return (
    <section className={css.block} aria-label={t('workHandoff.title')}>
      <header>
        <h3>{t('workHandoff.title')}</h3>
        {canAssign && (
          <button type="button" {...startPress} onClick={() => setCreate(true)}>
            {t(finalReview ? 'workHandoff.finalReview' : 'workHandoff.assign')}
          </button>
        )}
      </header>
      {handoffs ? (
        <ul>
          {handoffs.map((h) => (
            <li key={h.id}>
              <button type="button" onClick={() => setSelected(h.id)}>
                {h.title}
                {h.finalReportId && ` · ${t('workHandoff.finalReview')}`}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <RequestStatus
          error={
            list.error ??
            (list.data !== undefined ? t('task.directory.responseMismatch') : undefined)
          }
          retry={() => retry((n) => n + 1)}
        />
      )}
      {create && (
        <HandoffForm
          team={task.teamId}
          task={task.id}
          finalReview={finalReview}
          revision={revision}
          refresh={refresh}
          close={() => setCreate(false)}
        />
      )}
      {chosen && (
        <HandoffReader
          key={chosen.id}
          summary={chosen}
          revision={revision}
          refresh={refresh}
          close={() => setSelected(null)}
        />
      )}
    </section>
  )
}
const activityLabels: Record<string, string> = {
  assigned: 'workHandoff.assign',
  supplemented: 'workHandoff.supplement',
  'request-material': 'workHandoff.request',
  'withdraw-edition': 'workHandoff.withdraw',
  'withdraw-file': 'workHandoff.withdraw',
  cancel: 'task.detail.action.cancel',
  submit: 'delivery.submitted',
  accept: 'delivery.accepted',
  return: 'delivery.returned',
  refer: 'delivery.referred',
  'request-revision': 'delivery.amend',
  'withdraw-review': 'delivery.withdraw',
  'review-myself': 'delivery.mine',
  'take-over': 'delivery.take',
}
function HandoffReader({
  summary,
  revision,
  refresh,
  close,
}: {
  summary: HandoffSummary
  revision: number
  refresh: () => void
  close: () => void
}) {
  const { id } = summary
  const [before, setBefore] = useState<string | null>(null),
    [attempt, retry] = useState(0)
  const { t, dateTime } = useI18n(),
    read = useBusinessRead<HandoffDetail>(
      '/api/handoffs/' + id + (before ? '?before=' + before : ''),
      revision + attempt,
      true,
    ),
    received = read.data?.handoff,
    data =
      received?.id === id &&
      received.sourceTask === summary.sourceTask &&
      received.sourceTeam === summary.sourceTeam &&
      received.childTask === summary.childTask &&
      received.targetTeam === summary.targetTeam
        ? read.data
        : undefined
  const write = useWorkbenchWrite(id, 'handoff'),
    [action, setAction] = useState<HandoffChange['action'] | null>(null),
    [reason, setReason] = useState(''),
    [supplement, setSupplement] = useState<string | null>(null)
  const begin = (a: HandoffChange['action']) => {
    setAction(a)
    setReason('')
  }
  async function change() {
    if (!data || !action || !reason.trim()) return
    if (
      await write.send('/api/handoffs/' + id + '/changes', {
        expectedRevision: data.handoff.revision,
        action,
        reason,
      })
    ) {
      setAction(null)
      setReason('')
    }
    refresh()
  }
  if (supplement !== null && data)
    return (
      <HandoffForm
        team={data.handoff.sourceTeam}
        task={data.handoff.sourceTask}
        handoff={data.handoff}
        revision={revision}
        refresh={refresh}
        initialFact={supplement}
        close={() => setSupplement(null)}
      />
    )
  return (
    <ContextDrawer
      title={data?.handoff.title ?? t('workHandoff.title')}
      close={close}
      canClose={!write.busy}
      compact={false}
      padded
    >
      {!data ? (
        <RequestStatus
          error={
            read.error ??
            (read.data !== undefined ? t('task.directory.responseMismatch') : undefined)
          }
          retry={() => retry((n) => n + 1)}
        />
      ) : (
        <>
          <div className={css.buttons}>
            <a
              href={directoryLink('tasks', {
                item: data.handoff.sourceTask,
                team: data.handoff.sourceTeam,
              })}
              onClick={close}
            >
              {t('workHandoff.original')}
            </a>
            <a
              href={directoryLink('tasks', {
                item: data.handoff.childTask,
                team: data.handoff.targetTeam,
              })}
              onClick={close}
            >
              {t('workHandoff.child')}
            </a>
          </div>
          {data.materials.map((m) => (
            <section key={m.id} className={css.block}>
              <header>
                <h3>
                  {t('workHandoff.sharedEdition', { number: m.number })}
                  {m.recordVersion && (
                    <>
                      {' '}
                      · {t('workHandoff.sourceVersion')} v{m.recordVersion}
                    </>
                  )}
                  {m.withdrawn && <> · {t('common.withdrawn')}</>}
                </h3>
                <button
                  type="button"
                  onClick={() => begin({ kind: 'withdraw-edition', editionId: m.id })}
                >
                  {t('workHandoff.withdraw')}
                </button>
              </header>
              <dl>
                {Object.entries(m.fields).map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{String(v)}</dd>
                  </div>
                ))}
              </dl>
              {m.report && (
                <>
                  <h4>
                    {m.report.title} · v{m.report.version}
                  </h4>
                  {m.report.body && <blockquote>{m.report.body}</blockquote>}
                </>
              )}
              <ul>
                {m.files.map((f) => (
                  <li key={f.id}>
                    <a
                      download={f.title}
                      href={'/api/handoffs/' + id + '/editions/' + m.id + '/files/' + f.id}
                    >
                      {f.title}
                    </a>{' '}
                    · {f.bytes} B{' '}
                    <button
                      type="button"
                      onClick={() =>
                        begin({ kind: 'withdraw-file', editionId: m.id, evidenceId: f.id })
                      }
                    >
                      {t('workHandoff.withdraw')}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <div className={css.buttons}>
            <button type="button" onClick={() => setSupplement('')}>
              {t('workHandoff.supplement')}
            </button>
            <button type="button" onClick={() => begin({ kind: 'request-material' })}>
              {t('workHandoff.request')}
            </button>
          </div>
          <SourceChanges
            handoff={data.handoff}
            revision={revision}
            share={setSupplement}
            keep={(noticeId) => begin({ kind: 'keep-source', noticeId })}
          />
          {action && (
            <form
              className={css.form}
              onSubmit={(e) => {
                e.preventDefault()
                void change()
              }}
            >
              <label>
                {t('work.controlReason')}
                <textarea
                  required
                  maxLength={2000}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              {write.error && <p role="alert">{write.error}</p>}
              <div className={css.buttons}>
                <button type="button" disabled={write.busy} onClick={() => setAction(null)}>
                  {t('task.form.cancel')}
                </button>
                <button type="submit" disabled={write.busy || !reason.trim()}>
                  {t(
                    action.kind === 'keep-source'
                      ? 'workHandoff.keepVersion'
                      : action.kind === 'request-material'
                        ? 'workHandoff.request'
                        : 'workHandoff.withdraw',
                  )}
                </button>
              </div>
            </form>
          )}
          <section>
            <h3>{t('workHandoff.results')}</h3>
            <ol>
              {data.events.map((e) => (
                <li key={e.id}>
                  <time>{dateTime(new Date(e.createdAt))}</time> ·{' '}
                  {t(activityLabels[e.kind] ?? 'workHandoff.title')} {e.reason}{' '}
                  {e.reportId && e.version && (
                    <>
                      v{e.version}{' '}
                      <ReportPreviewButton
                        team={data.handoff.targetTeam}
                        task={data.handoff.childTask}
                        version={e.version}
                        fixed
                      />
                    </>
                  )}
                </li>
              ))}
            </ol>
            {data.nextEvents && (
              <button type="button" onClick={() => setBefore(data.nextEvents)}>
                {t('project.overview.loadMore')}
              </button>
            )}
            {before && (
              <button type="button" onClick={() => setBefore(null)}>
                {t('project.back')}
              </button>
            )}
          </section>
        </>
      )}
    </ContextDrawer>
  )
}
