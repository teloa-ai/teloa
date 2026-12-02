import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import {
  assignProjectTask,
  assignTeamTask,
  type AssignProjectTask,
  type ProjectDetail,
  type ProjectMilestonePlan,
  type ProjectTaskReceipt,
  type TeamTaskReceipt,
  type TeamDetail,
  type TeamResponsibility,
} from '@teloa/protocol'
import { ProjectAssignmentDialog } from './ProjectAssignmentDialog.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useLightDraft } from '../light-dialog-drafts.ts'
import { isWorkQueueFull, teamRequest, TeamRequestError } from '../teams-client.ts'
import { useRequiredFieldFeedback } from '../use-required-field-feedback.ts'
import { useMousePress } from '../use-mouse-press.ts'
import feedbackCss from '../form-feedback.module.css'
import { usePendingCommand } from '../use-pending-command.ts'
import { useBusinessRead } from '../business/read.tsx'
import css from '../work/TaskPage.module.css'

type Draft = Pick<
  AssignProjectTask,
  'title' | 'goal' | 'criteria' | 'employeeId' | 'milestoneId'
> & {
  titleEdited: boolean
  expectedRevision: number | null
}
const emptyDraft = (): Draft => ({
  title: '',
  goal: '',
  criteria: '',
  employeeId: '',
  titleEdited: false,
  expectedRevision: null,
})

function eligibleMembers(project: ProjectDetail, team: string) {
  return project.members.filter((m) => m.canReceiveWork && (!team || m.teamId === team))
}

function preferredRecipient(project: ProjectDetail, team: string) {
  const members = eligibleMembers(project, team)
  const recipient =
    members.find((m) => m.id === project.leaderId) ??
    (team ? members.find((m) => m.isTeamCoordinator) : undefined)
  return recipient?.id ?? ''
}

export function ProjectTaskEntry({
  project,
  teamDetail,
  scope,
  team,
  refresh,
  completed,
}: {
  scope: string
  team: string
  refresh: () => void
  completed?: (receipt: ProjectTaskReceipt | TeamTaskReceipt) => void
} & (
  { project: ProjectDetail; teamDetail?: never } | { project?: never; teamDetail: TeamDetail }
)) {
  const { t } = useI18n()
  const openPress = useMousePress()
  const key = project
    ? 'teloa:project-assignment:' + scope + ':' + project.id + ':' + team
    : 'teloa:team-assignment:' + scope + ':' + teamDetail.id
  const [draft, edit, clear] = useLightDraft(key, emptyDraft)
  const schema = project ? assignProjectTask : assignTeamTask
  const { pending, remember, storageError } = usePendingCommand<AssignProjectTask>(key, schema)
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false)
  const [missing, setMissing] = useState(false),
    [error, setError] = useState('')
  const locked = useRef(false),
    mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const targetRevision = project?.revision ?? teamDetail!.lifecycleRevision
  const targetPath = project
    ? '/api/projects/' + encodeURIComponent(project.id)
    : '/api/teams/' + encodeURIComponent(teamDetail.id)
  const path = targetPath + (project ? '/tasks' : '/assignments/manual')
  const coordinator = useBusinessRead<TeamResponsibility>(
    !project && open ? targetPath + '/responsibility' : null,
    targetRevision,
  )
  const members = project
    ? eligibleMembers(project, team)
    : teamDetail.employees
        .filter((employee) => employee.status === 'active')
        .map(({ id, name }) => ({ id, name, teamName: teamDetail.name }))
  const available =
    (project
      ? project.state !== 'completed' && project.state !== 'archived'
      : !teamDetail.archivedAt) && members.length > 0
  const prior = pending && pending !== 'damaged' ? pending : null
  const milestoneRead = useBusinessRead<ProjectMilestonePlan>(
    project && open ? targetPath + '/milestones' : null,
    targetRevision,
  )
  const stages =
    project &&
    milestoneRead.data?.projectId === project.id &&
    milestoneRead.data.revision === project.revision
      ? milestoneRead.data.milestones.filter((stage) => !stage.implicit)
      : []
  const fields = prior ?? draft
  const titleInput = useRef<HTMLInputElement>(null)
  const goalInput = useRef<HTMLTextAreaElement>(null),
    criteriaInput = useRef<HTMLTextAreaElement>(null)
  const feedback = useRequiredFieldFeedback({
    goal: { label: t('task.form.goal'), value: fields.goal, ref: goalInput },
    criteria: { label: t('project.staffing.criteria'), value: fields.criteria, ref: criteriaInput },
    title: { label: t('task.form.title'), value: fields.title, ref: titleInput },
  })
  function feedbackMessage(field: 'goal' | 'criteria' | 'title') {
    const message = feedback.message(field)
    return (
      message && (
        <p role="alert" id={feedback.id(field)} className={feedbackCss.error}>
          {message}
        </p>
      )
    )
  }
  const chosen = members.some((m) => m.id === draft.employeeId)
  const current =
    draft.expectedRevision === targetRevision &&
    chosen &&
    available &&
    (!draft.milestoneId || stages.some((stage) => stage.id === draft.milestoneId))
  function currentRecipient() {
    if (project) return preferredRecipient(project, team)
    const id = coordinator.data?.teamId === teamDetail.id && coordinator.data.current.employee?.id
    return id && members.some((member) => member.id === id) ? id : ''
  }
  async function start() {
    setError('')
    if (pending || draft.expectedRevision !== null) {
      setOpen(true)
      return
    }
    if (locked.current) return
    locked.current = true
    setBusy(true)
    try {
      // A fresh draft may open before the team's settings change reaches this tab.
      const latest = project
        ? await teamRequest<ProjectDetail>(targetPath)
        : await teamRequest<TeamDetail>(targetPath)
      if (!mounted.current) return
      if (latest.id !== (project?.id ?? teamDetail?.id))
        throw Error(t('task.directory.responseMismatch'))
      const latestRevision =
        'lifecycleRevision' in latest ? latest.lifecycleRevision : latest.revision
      let employeeId = ''
      if ('lifecycleRevision' in latest) {
        const roster = await teamRequest<TeamResponsibility>(targetPath + '/responsibility')
        if (!mounted.current) return
        if (roster.teamId !== latest.id) throw Error(t('task.directory.responseMismatch'))
        const id = roster.current.employee?.id
        if (id && roster.members.some((member) => member.id === id && member.status === 'active'))
          employeeId = id
      } else employeeId = preferredRecipient(latest, team)
      edit({
        ...draft,
        expectedRevision: latestRevision,
        employeeId,
      })
      if (latestRevision !== targetRevision) refresh()
      setOpen(true)
    } catch (error) {
      if (mounted.current) setError((error as Error).message)
    } finally {
      locked.current = false
      if (mounted.current) setBusy(false)
    }
  }
  function success(receipt: ProjectTaskReceipt | TeamTaskReceipt, requestId: string) {
    if (
      receipt.requestId !== requestId ||
      receipt.projectId !== (project?.id ?? null) ||
      (team && receipt.teamId !== team)
    )
      throw Error(t('error.conflict'))
    if (!remember(null)) return
    edit(emptyDraft())
    clear()
    setOpen(false)
    refresh()
    completed?.(receipt)
  }
  // A missing acknowledgement starts with a read. Only a separate click may resend the same command.
  async function perform(action: 'check' | 'send') {
    if (locked.current || pending === 'damaged') return
    if (action === 'check' && !prior) return
    if (action === 'send' && (prior ? !missing : !current)) return
    const command =
      prior ??
      schema.safeParse({
        requestId: crypto.randomUUID(),
        expectedRevision: draft.expectedRevision,
        employeeId: draft.employeeId,
        title: draft.title,
        goal: draft.goal,
        criteria: draft.criteria,
        ...(project && draft.milestoneId ? { milestoneId: draft.milestoneId } : {}),
      }).data
    if (!command || (!prior && !remember(command))) return
    locked.current = true
    setBusy(true)
    setError('')
    setMissing(false)
    try {
      const receipt =
        action === 'check'
          ? await teamRequest<ProjectTaskReceipt | TeamTaskReceipt>(
              path + '/receipts/' + command.requestId,
            )
          : await teamRequest<ProjectTaskReceipt | TeamTaskReceipt>(path, 'POST', command)
      if (mounted.current) success(receipt, command.requestId)
    } catch (e) {
      if (!mounted.current) return
      const queueFull = isWorkQueueFull(e)
      if (action === 'check' && e instanceof TeamRequestError && e.status === 404) {
        setMissing(true)
        setError(t('project.task.receiptMissing'))
      } else {
        if (
          action === 'send' &&
          (queueFull || (e instanceof TeamRequestError && [403, 404, 409, 422].includes(e.status)))
        ) {
          if (prior) edit({ ...command, titleEdited: true })
          remember(null)
          if (!queueFull) refresh()
        }
        setError(
          queueFull
            ? t('task.queueFull')
            : e instanceof TeamRequestError && e.message === 'project_required_context_too_large'
              ? t('project.rules.tooLarge')
              : e instanceof TeamRequestError && e.status === 409
                ? t('error.conflict')
                : (e as Error).message,
        )
      }
    } finally {
      locked.current = false
      if (mounted.current) setBusy(false)
    }
  }
  if (!available && !pending && !open) return null
  const blocked = busy || !!prior
  const recipient = members.find((m) => m.id === fields.employeeId)
  const identity = recipient
    ? recipient.teamName + ' · ' + recipient.name
    : fields.employeeId || t('group.task.chooseAssignee')
  const options = (
    <>
      <label>
        <span>
          {t('task.form.title')}
          <span aria-hidden="true"> *</span>
        </span>
        <input
          ref={titleInput}
          {...feedback.props('title')}
          required
          aria-label={t('task.form.title')}
          maxLength={160}
          value={fields.title}
          disabled={blocked}
          onChange={(e) => {
            feedback.clear('title', e.target.value)
            edit({ ...draft, title: e.target.value, titleEdited: true })
          }}
        />
        {feedbackMessage('title')}
      </label>
      <label>
        {t('task.form.owner')}
        <select
          required
          aria-label={t('task.form.owner')}
          value={fields.employeeId}
          disabled={blocked}
          onChange={(e) => edit({ ...draft, employeeId: e.target.value })}
        >
          {!members.some((m) => m.id === fields.employeeId) && (
            <option value={fields.employeeId} disabled>
              {identity}
            </option>
          )}
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.teamName} · {m.name}
            </option>
          ))}
        </select>
      </label>
    </>
  )
  return (
    <>
      <button type="button" disabled={busy} {...openPress} onClick={() => void start()}>
        <Plus size={16} aria-hidden="true" />
        {t(pending ? 'team.recoverAssignment' : 'task.form.createTask')}
      </button>
      {!open && error && <p role="alert">{error}</p>}
      {open && (
        <ProjectAssignmentDialog
          title={t(prior ? 'team.recoverAssignment' : 'task.form.headingCreate')}
          busy={busy}
          close={() => setOpen(false)}
          submit={(form) => {
            if (prior || feedback.validate(form)) void perform(prior ? 'check' : 'send')
          }}
        >
          {pending === 'damaged' ? (
            <>
              <p role="alert">{t('recovery.nextStep')}</p>
              <button
                type="button"
                onClick={() => {
                  if (remember(null)) setOpen(false)
                }}
              >
                {t('recovery.discard')}
              </button>
            </>
          ) : (
            <>
              {!prior && (
                <>
                  {project && <p>{t('project.task.dispatchHint')}</p>}
                  <p className={feedbackCss.hint}>{t('form.requiredHint')}</p>
                </>
              )}
              <p className={css.createContext}>
                {project ? project.title + ' · ' + identity : identity}
              </p>
              <label>
                <span>
                  {t('task.form.goal')}
                  <span aria-hidden="true"> *</span>
                </span>
                <textarea
                  ref={goalInput}
                  {...feedback.props('goal')}
                  data-task-goal
                  required
                  aria-label={t('task.form.goal')}
                  maxLength={8000}
                  rows={8}
                  className={css.createDescription}
                  placeholder={t('task.form.createExample')}
                  value={fields.goal}
                  disabled={blocked}
                  onChange={(e) => {
                    const goal = e.target.value
                    const title = draft.titleEdited
                      ? draft.title
                      : Array.from(goal.trim().split(/\r?\n/)[0] ?? '')
                          .slice(0, 60)
                          .join('')
                    feedback.clear('goal', goal)
                    if (!draft.titleEdited) feedback.clear('title', title)
                    edit({ ...draft, goal, title })
                  }}
                />
                {feedbackMessage('goal')}
              </label>
              <label>
                <span>
                  {t('project.staffing.criteria')}
                  <span aria-hidden="true"> *</span>
                </span>
                <textarea
                  ref={criteriaInput}
                  {...feedback.props('criteria')}
                  required
                  aria-label={t('project.staffing.criteria')}
                  maxLength={4000}
                  value={fields.criteria}
                  disabled={blocked}
                  onChange={(e) => {
                    feedback.clear('criteria', e.target.value)
                    edit({ ...draft, criteria: e.target.value })
                  }}
                />
                {feedbackMessage('criteria')}
              </label>
              {(stages.length > 0 || fields.milestoneId) && (
                <label>
                  {t('project.milestones.title')}
                  <select
                    value={fields.milestoneId ?? ''}
                    disabled={blocked}
                    onChange={(e) => edit({ ...draft, milestoneId: e.target.value || undefined })}
                  >
                    <option value="">{t('project.milestones.unassigned')}</option>
                    {fields.milestoneId &&
                      !stages.some((stage) => stage.id === fields.milestoneId) && (
                        <option value={fields.milestoneId} disabled>
                          {fields.milestoneId}
                        </option>
                      )}
                    {stages.map((stage) => (
                      <option key={stage.id} value={stage.id}>
                        {stage.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {completed && !prior ? (
                <details className={css.createOptions} open={!fields.employeeId || undefined}>
                  <summary>{t('task.form.options')}</summary>
                  <div>{options}</div>
                </details>
              ) : (
                options
              )}
              {!prior &&
                available &&
                (draft.expectedRevision !== targetRevision || (!!draft.employeeId && !chosen)) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      edit({
                        ...draft,
                        expectedRevision: targetRevision,
                        employeeId: chosen ? draft.employeeId : currentRecipient(),
                      })
                    }
                  >
                    {t('project.staffing.rebase')}
                  </button>
                )}
              {error && <p role="alert">{error}</p>}
              <footer className={css.buttons}>
                <button type="button" disabled={busy} onClick={() => setOpen(false)}>
                  {t('task.form.cancel')}
                </button>
                {prior && missing && (
                  <button type="button" disabled={busy} onClick={() => void perform('send')}>
                    {t('project.task.resend')}
                  </button>
                )}
                <button
                  className={css.primaryAction}
                  type="submit"
                  disabled={busy || (!prior && !current)}
                >
                  {t(prior ? 'team.recoverAssignment' : 'task.form.createTask')}
                </button>
              </footer>
            </>
          )}
          {storageError && <p role="alert">{t(storageError)}</p>}
        </ProjectAssignmentDialog>
      )}
    </>
  )
}
