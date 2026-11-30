import { useEffect, useRef, useState } from 'react'
import {
  canonicalJson,
  confirmProjectMilestones,
  projectCommandReceipt,
  savedProject,
  type ProjectDetail,
  type ProjectMilestonePlan,
  type TaskDirectoryRow,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { contentDigest } from '../content-digest.ts'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useDirectoryPages } from '../work/directory-data.ts'
import { ProjectMilestoneHistory } from './ProjectMilestoneHistory.tsx'
import css from './ProjectWorkspace.module.css'

const newStage = () => ({
  key: crypto.randomUUID(),
  title: '',
  acceptance: '',
  taskIds: [] as string[],
})

export function ProjectMilestones({
  project,
  scope,
  owner,
  revision,
  refresh,
}: {
  project: ProjectDetail
  scope: string
  owner: string
  revision: number
  refresh: () => void
}) {
  const { t, number } = useI18n()
  const path = '/api/projects/' + project.id + '/milestones'
  const read = useBusinessRead<ProjectMilestonePlan>(path, revision, true)
  const plan = read.data?.projectId === project.id ? read.data : undefined
  const book = usePendingCommand(
    'teloa:milestones:' + scope + ':' + project.id,
    confirmProjectMilestones,
  )
  const [stages, setStages] = useState(() => [newStage()])
  const [base, setBase] = useState<number | null>(null)
  const [history, setHistory] = useState<string | null>(null)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [missing, setMissing] = useState(false)
  const lock = useRef(false),
    live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const pending = book.pending && book.pending !== 'damaged' ? book.pending : null
  const allowed = plan?.canArrange === true
  const current = allowed && plan.revision === project.revision
  async function perform(action: 'save' | 'check' | 'resend') {
    if (lock.current || book.pending === 'damaged') return
    if (action === 'save' && (pending || !current || base !== plan.revision)) return
    if (
      action === 'resend' &&
      (!missing || !pending || !current || pending.expectedRevision !== plan.revision)
    )
      return
    const command =
      pending ??
      (action === 'save'
        ? confirmProjectMilestones.safeParse({
            requestId: crypto.randomUUID(),
            expectedRevision: base,
            milestones: stages.map(({ title, acceptance, taskIds }) => ({
              title,
              acceptance,
              taskIds,
            })),
          }).data
        : undefined)
    if (!command) {
      setError(t('error.invalidInput'))
      return
    }
    if (!pending && !book.remember(command)) return
    lock.current = true
    setBusy(true)
    setError('')
    setMissing(false)
    try {
      const { requestId, ...input } = command
      if (action === 'check') {
        const receipt = projectCommandReceipt.parse(
          await teamRequest('/api/projects/requests/' + requestId),
        )
        const digest = contentDigest(
          new TextEncoder().encode(canonicalJson({ kind: 'milestones', id: project.id, ...input })),
        )
        if (
          receipt.requestId !== requestId ||
          receipt.digest !== digest ||
          receipt.id !== project.id ||
          receipt.revision !== input.expectedRevision + 1
        )
          throw Error(t('error.conflict'))
      } else {
        const receipt = savedProject.parse(await teamRequest(path, 'POST', command))
        if (receipt.id !== project.id || receipt.revision !== input.expectedRevision + 1)
          throw Error(t('error.conflict'))
      }
      if (live.current && book.remember(null)) {
        setBase(null)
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

  function assignTask(task: string, key: string) {
    setStages((rows) =>
      rows.map((row) => ({
        ...row,
        taskIds: [...row.taskIds.filter((id) => id !== task), ...(row.key === key ? [task] : [])],
      })),
    )
  }
  function editStage(key: string, field: 'title' | 'acceptance', value: string) {
    setStages((rows) => rows.map((row) => (row.key === key ? { ...row, [field]: value } : row)))
  }
  return (
    <section className={css.relationSection} aria-label={t('project.milestones.title')}>
      <header>
        <h3>{t('project.milestones.title')}</h3>
        {current && !book.pending && (
          <button
            type="button"
            onClick={() => {
              setError('')
              setBase(plan.revision)
            }}
          >
            {t('project.milestones.arrange')}
          </button>
        )}
      </header>
      {pending && (
        <div className={css.notice}>
          <button type="button" disabled={busy} onClick={() => void perform('check')}>
            {t('project.context.check')}
          </button>
          {missing && current && pending.expectedRevision === plan.revision && (
            <button type="button" disabled={busy} onClick={() => void perform('resend')}>
              {t('project.task.resend')}
            </button>
          )}
          {missing && (!current || pending.expectedRevision !== plan.revision) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (book.remember(null)) {
                  setMissing(false)
                  setError('')
                }
              }}
            >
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
      {(base === null || pending) && error && <p role="alert">{error}</p>}
      {book.storageError && <p role="alert">{t(book.storageError)}</p>}
      {!plan ? (
        <RequestStatus error={read.error} retry={refresh} />
      ) : (
        <ol>
          {plan.milestones.map((stage) => (
            <li key={stage.id}>
              <div>
                <strong>{stage.implicit ? t('project.milestones.final') : stage.title}</strong>
                {stage.final && !stage.implicit && <small>{t('project.milestones.final')}</small>}
                {stage.acceptance && <p>{stage.acceptance}</p>}
                <small>
                  {t('project.tasks')} · {number(stage.taskIds.length)}
                </small>
              </div>
              <button type="button" onClick={() => setHistory(stage.id)}>
                {t('project.milestones.deliveries')}
              </button>
            </li>
          ))}
          {!!plan.unassignedTaskIds.length && (
            <li>
              {t('project.milestones.unassigned')} · {number(plan.unassignedTaskIds.length)}
            </li>
          )}
        </ol>
      )}
      {history && (
        <ProjectMilestoneHistory
          key={history}
          project={project}
          stage={history}
          owner={owner}
          scope={scope}
          revision={revision}
          refresh={refresh}
          close={() => setHistory(null)}
        />
      )}
      {base !== null && (!pending || busy) && (
        <ContextDrawer
          title={t('project.milestones.arrange')}
          close={() => setBase(null)}
          canClose={!busy}
        >
          <form
            className={css.form}
            onSubmit={(e) => {
              e.preventDefault()
              void perform('save')
            }}
          >
            {stages.map((stage, position) => (
              <fieldset key={stage.key} disabled={busy || !allowed}>
                <legend>
                  {t('project.milestones.title')} {number(position + 1)}
                </legend>
                <label>
                  {t('project.milestones.title')}
                  <input
                    required
                    maxLength={160}
                    value={stage.title}
                    onChange={(e) => editStage(stage.key, 'title', e.target.value)}
                  />
                </label>
                <label>
                  {t('project.staffing.criteria')}
                  <textarea
                    required
                    maxLength={4000}
                    value={stage.acceptance}
                    onChange={(e) => editStage(stage.key, 'acceptance', e.target.value)}
                  />
                </label>
                {stages.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setStages((rows) => rows.filter((row) => row.key !== stage.key))}
                  >
                    {t('project.milestones.remove')}
                  </button>
                )}
              </fieldset>
            ))}
            <div>
              <button
                type="button"
                disabled={busy || !allowed || stages.length >= 50}
                onClick={() => setStages((rows) => [...rows, newStage()])}
              >
                {t('project.milestones.add')}
              </button>
            </div>
            <ProjectMilestoneTasks
              project={project.id}
              stages={stages}
              disabled={busy || !allowed}
              revision={revision}
              refresh={refresh}
              assign={assignTask}
            />
            {current && base !== plan.revision && (
              <button type="button" onClick={() => setBase(plan.revision)}>
                {t('project.staffing.rebase')}
              </button>
            )}
            {error && <p role="alert">{error}</p>}
            <footer>
              <button type="button" disabled={busy} onClick={() => setBase(null)}>
                {t('task.form.cancel')}
              </button>
              <button type="submit" disabled={busy || !current || base !== plan.revision}>
                {t('project.milestones.confirm')}
              </button>
            </footer>
          </form>
        </ContextDrawer>
      )}
    </section>
  )
}

function ProjectMilestoneTasks({
  project,
  stages,
  disabled,
  revision,
  refresh,
  assign,
}: {
  project: string
  stages: ReturnType<typeof newStage>[]
  disabled: boolean
  revision: number
  refresh: () => void
  assign: (task: string, key: string) => void
}) {
  const { t, number } = useI18n()
  const list = useDirectoryPages<TaskDirectoryRow>('/api/work/tasks?project=' + project, revision, {
    preserveVisibleRange: true,
  })
  return (
    <fieldset disabled={disabled}>
      <legend>{t('project.tasks')}</legend>
      {!list.page || list.error ? (
        <RequestStatus error={list.error} retry={refresh} />
      ) : (
        list.page.items
          .filter((task) => task.projectId === project)
          .map((task) => (
            <label key={task.id}>
              {[task.title, task.teamName, task.employeeName].filter(Boolean).join(' · ')}
              <select
                value={stages.find((stage) => stage.taskIds.includes(task.id))?.key ?? ''}
                onChange={(e) => assign(task.id, e.target.value)}
              >
                <option value="">{t('project.milestones.unassigned')}</option>
                {stages.map((stage, i) => (
                  <option key={stage.key} value={stage.key}>
                    {stage.title || t('project.milestones.title') + ' ' + number(i + 1)}
                  </option>
                ))}
              </select>
            </label>
          ))
      )}
      {list.page?.next && (
        <button
          type="button"
          disabled={!list.fresh || list.loadingMore}
          onClick={() => void list.more()}
        >
          {t('project.overview.loadMore')}
        </button>
      )}
    </fieldset>
  )
}
