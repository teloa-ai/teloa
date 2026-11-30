import { useState } from 'react'
import {
  milestoneDeliveryReceipt,
  submitMilestoneDelivery,
  type MilestoneDeliveryHistory,
  type ProjectDetail,
  type ProjectTaskReport,
  type WorkDelivery,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import { useProjectCommand } from './project-command.ts'
import css from './ProjectWorkspace.module.css'

type SelectedReport = { taskId: string; version: number; title: string }

export function ProjectMilestoneSubmission({
  project,
  stage,
  owner,
  scope,
  path,
  history,
  revision,
  refresh,
  onSaved,
}: {
  project: ProjectDetail
  stage: string
  owner: string
  scope: string
  path: string
  history: MilestoneDeliveryHistory | undefined
  revision: number
  refresh: () => void
  onSaved: (id: string) => void
}) {
  const { t, number } = useI18n()
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(''),
    [body, setBody] = useState('')
  const [sources, setSources] = useState<SelectedReport[]>([])
  const [draftRevision, setDraftRevision] = useState<number>()
  const [invalid, setInvalid] = useState(false)
  const current = history?.items[0]
  const version = current?.version ?? 0
  const canSubmit =
    history !== undefined &&
    (!current || current.status === 'returned') &&
    !project.leaderId &&
    project.state !== 'archived' &&
    project.state !== 'completed'
  const { book, pending, busy, error, missing, check, send } = useProjectCommand({
    receiptSchema: milestoneDeliveryReceipt,
    key: 'teloa:milestone-submit:' + scope + ':' + project.id + ':' + stage,
    schema: submitMilestoneDelivery,
    path,
    operation: (input) => ({
      kind: 'submit-milestone',
      projectId: project.id,
      milestone: stage,
      actor: { kind: 'owner', id: owner },
      ...input,
    }),
    matches: (saved, command) =>
      saved.id === project.id &&
      saved.revision === command.expectedRevision + 1 &&
      saved.version === command.baseVersion + 1,
    onSaved: (saved) => onSaved(saved.deliveryId),
    refresh,
  })
  const sameDraft = project.revision === draftRevision
  const resend =
    canSubmit &&
    !!pending &&
    pending.expectedRevision === project.revision &&
    pending.baseVersion === version
  function submit() {
    if (!canSubmit || !sameDraft) return
    const parsed = submitMilestoneDelivery.safeParse({
      requestId: crypto.randomUUID(),
      expectedRevision: draftRevision,
      baseVersion: version,
      title,
      body,
      reports: sources.map(({ taskId, version }) => ({ taskId, version })),
    })
    setInvalid(!parsed.success)
    if (parsed.success) void send(parsed.data)
  }

  if (!book.pending && !canSubmit && !editing && !error) return null
  return (
    <section className={css.form} aria-label={t('project.milestones.submit')}>
      {!book.pending && canSubmit && !editing && (
        <button
          type="button"
          onClick={() => {
            setDraftRevision(project.revision)
            setEditing(true)
          }}
        >
          {t('project.milestones.submit')}
        </button>
      )}
      {pending && (
        <div className={css.notice}>
          <p>
            {pending.title} · v{number(pending.baseVersion + 1)}
          </p>
          <button type="button" disabled={busy} onClick={() => void check()}>
            {t('project.context.check')}
          </button>
          {missing && resend && (
            <button type="button" disabled={busy} onClick={() => void send()}>
              {t('project.task.resend')}
            </button>
          )}
          {missing && !resend && (
            <button type="button" disabled={busy} onClick={() => book.remember(null)}>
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
      {invalid && <p role="alert">{t('error.invalidInput')}</p>}
      {editing && !book.pending && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <fieldset disabled={!canSubmit || busy}>
            <legend>{t('project.milestones.submit')}</legend>
            <label>
              {t('project.milestones.deliveryTitle')}
              <input
                required
                maxLength={160}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              {t('project.milestones.deliveryBody')}
              <textarea
                required
                maxLength={32000}
                rows={7}
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
            </label>
            <MilestoneReportPicker
              project={project.id}
              revision={revision}
              refresh={refresh}
              select={(selected) =>
                setSources((current) => [
                  ...current.filter((item) => item.taskId !== selected.taskId),
                  selected,
                ])
              }
            />
            {sources.length > 0 && (
              <ul className={css.relationSection}>
                {sources.map((report) => (
                  <li key={report.taskId}>
                    <span>
                      {report.title} · v{number(report.version)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSources((current) =>
                          current.filter((item) => item.taskId !== report.taskId),
                        )
                      }
                    >
                      {t('project.milestones.removeReport')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!sameDraft && (
              <div className={css.notice}>
                <p role="status">{t('error.conflict')}</p>
                <button type="button" onClick={() => setDraftRevision(project.revision)}>
                  {t('project.staffing.rebase')}
                </button>
              </div>
            )}
            <button type="submit" disabled={!sameDraft || !title.trim() || !body.trim()}>
              {t('project.milestones.submit')}
            </button>
          </fieldset>
        </form>
      )}
    </section>
  )
}

function MilestoneReportPicker({
  project,
  revision,
  refresh,
  select,
}: {
  project: string
  revision: number
  refresh: () => void
  select: (item: SelectedReport) => void
}) {
  const { t, number } = useI18n()
  const tasks = useDirectoryPages<ProjectTaskReport>(
    '/api/projects/' + project + '/reports',
    revision,
    { preserveVisibleRange: true },
  )
  const [task, setTask] = useState<ProjectTaskReport>()
  const [cursors, setCursors] = useState<number[]>([])
  const [selected, setSelected] = useState<number>()
  const before = cursors.at(-1)
  const versions = useBusinessRead<WorkDelivery>(
    task
      ? '/api/teams/' +
          task.teamId +
          '/assignments/' +
          task.taskId +
          '/delivery' +
          (before === undefined ? '' : '?before=' + before)
      : null,
    revision,
    true,
  )
  const edition = versions.data?.versions.find((entry) => entry.version === selected)
  const next = versions.data?.nextBefore
  function move(cursor?: number) {
    setSelected(undefined)
    setCursors((current) => (cursor === undefined ? current.slice(0, -1) : [...current, cursor]))
  }
  return (
    <fieldset>
      <legend>{t('delivery.evidence')}</legend>
      {tasks.error ? (
        <RequestStatus error={tasks.error} retry={refresh} />
      ) : (
        <label>
          {t('project.fromTask')}
          <select
            value={task?.taskId ?? ''}
            onChange={(event) => {
              setTask(tasks.page?.items.find((item) => item.taskId === event.target.value))
              setCursors([])
              setSelected(undefined)
            }}
          >
            <option value="">—</option>
            {tasks.page?.items.map((item) => (
              <option key={item.taskId} value={item.taskId}>
                {item.title} · {item.teamName}
              </option>
            ))}
          </select>
        </label>
      )}
      {tasks.page?.next && (
        <button
          type="button"
          disabled={!tasks.fresh || tasks.loadingMore}
          onClick={() => void tasks.more()}
        >
          {t('common.loadMore')}
        </button>
      )}
      {task &&
        (!versions.data ? (
          <RequestStatus error={versions.error} retry={refresh} />
        ) : (
          <>
            <label>
              {t('delivery.versions')}
              <select
                value={selected ?? ''}
                onChange={(event) => setSelected(Number(event.target.value) || undefined)}
              >
                <option value="">—</option>
                {versions.data.versions.map((item) => (
                  <option key={item.id} value={item.version}>
                    {item.title} · v{number(item.version)}
                  </option>
                ))}
              </select>
            </label>
            {before !== undefined && (
              <button type="button" onClick={() => move()}>
                {t('common.previousPage')}
              </button>
            )}
            {next != null && (
              <button type="button" onClick={() => move(next)}>
                {t('common.nextPage')}
              </button>
            )}
            <button
              type="button"
              disabled={!edition}
              onClick={() => {
                if (edition)
                  select({ taskId: task.taskId, version: edition.version, title: edition.title })
              }}
            >
              {t('project.milestones.addReport')}
            </button>
          </>
        ))}
    </fieldset>
  )
}
