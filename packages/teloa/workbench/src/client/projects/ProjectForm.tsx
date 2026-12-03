import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { ProjectDetail, ProjectMember } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { openDialog } from '../dialog-focus.ts'
import { useRequiredFieldFeedback } from '../use-required-field-feedback.ts'
import { useDialogDismiss } from '../use-dialog-dismiss.ts'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { openProjectDraft, type ProjectEditorDraft } from './editor-draft.ts'
import { ProjectEditReview } from './ProjectEditReview.tsx'
import feedbackCss from '../form-feedback.module.css'
import css from './ProjectWorkspace.module.css'

function descriptionTitle(value: string) {
  const line =
    value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !/^[#*\-_=\s]+$/.test(line)) ?? ''
  const text = line
    .replace(/^#{1,6}\s+/, '')
    .replace(/\s+#+$/, '')
    .replace(/^(?:[-*+]\s+|\d+[.)]\s+)/, '')
  return (text.split(/(?<=[。！？])|(?<=[.!?])\s+/)[0] ?? '')
    .trim()
    .slice(0, 120)
    .replace(/[\uD800-\uDBFF]$/, '')
}
export function ProjectForm({
  initial,
  stored,
  persist,
  busy,
  error,
  revision,
  close,
  save,
}: {
  initial: ProjectDetail | null
  stored: ProjectEditorDraft | null
  persist: (draft: ProjectEditorDraft) => boolean
  busy: boolean
  error: string
  revision: number
  close: () => void
  save: (draft: ProjectEditorDraft) => Promise<void>
}) {
  const { t } = useI18n(),
    dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null),
    description = useRef<HTMLTextAreaElement>(null)
  const [draft, setDraft] = useState(() => stored ?? openProjectDraft(initial))
  const [latestAttempt, retryLatest] = useState(0)
  const { base, fields, titleEdited } = draft
  const dismiss = useDialogDismiss(close, !busy)
  function update(next: ProjectEditorDraft) {
    setDraft(next)
    persist(next)
  }
  function setFields(fields: ProjectEditorDraft['fields'], manualTitle = titleEdited) {
    update({ ...draft, fields, titleEdited: manualTitle })
  }
  useEffect(() => openDialog(dialog.current, initial ? input.current : description.current), [])
  const latest = useBusinessRead<ProjectDetail>(
    initial ? '/api/projects/' + initial.id : null,
    revision + latestAttempt,
    true,
  )
  const current = latest.data?.id === initial?.id ? latest.data : undefined
  const readFailure =
    latest.error ??
    (latest.data !== undefined && !current ? t('task.directory.responseMismatch') : undefined)
  const people = useBusinessRead<{ employees: ProjectMember[] }>(
    '/api/projects/participants',
    revision,
    true,
  )
  const candidates = people.data?.employees ?? []
  const candidateIds = new Set(candidates.map((m) => m.id))
  const retained = (current ?? initial)?.members.filter((m) => !candidateIds.has(m.id)) ?? []
  const members = people.data ? [...candidates, ...retained] : []
  const feedback = useRequiredFieldFeedback({
    title: { label: t('project.name'), value: fields.title, ref: input },
    goal: {
      label: t(initial ? 'project.goal' : 'project.create.description'),
      value: fields.goal,
      ref: description,
    },
  })
  const conflict = base && current && base.revision !== current.revision ? current : undefined
  const blocked = busy || !!readFailure || !!conflict
  function submit(form: HTMLFormElement) {
    if (!blocked && feedback.validate(form)) void save(draft)
  }
  const title = t(initial ? 'project.edit' : 'project.create')
  const name = (
    <div className={feedbackCss.field}>
      <label>
        {t('project.name')}
        <input
          {...feedback.props('title')}
          ref={input}
          aria-label={t('project.name')}
          required
          maxLength={160}
          value={fields.title}
          disabled={busy}
          onChange={(e) => {
            setFields({ ...fields, title: e.target.value }, true)
            feedback.clear('title', e.target.value)
          }}
        />
      </label>
      {feedback.message('title') && (
        <p role="alert" id={feedback.id('title')}>
          {feedback.message('title')}
        </p>
      )}
    </div>
  )
  return (
    <dialog
      ref={dialog}
      className={css.dialog + ' ' + css.projectDialog}
      aria-label={title}
      {...dismiss}
    >
      <form
        className={css.form + ' ' + css.projectForm}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          submit(e.currentTarget)
        }}
      >
        <header>
          <h2>{title}</h2>
          <button
            type="button"
            onClick={close}
            disabled={busy}
            aria-label={t('project.dialog.close')}
          >
            <X size={16} />
          </button>
        </header>
        <div className={css.formBody}>
          {initial && name}
          <div className={feedbackCss.field}>
            <label>
              {t(initial ? 'project.goal' : 'project.create.description')}
              <textarea
                {...feedback.props('goal')}
                ref={description}
                aria-label={t(initial ? 'project.goal' : 'project.create.description')}
                className={!initial ? css.createDescription : undefined}
                rows={initial ? 4 : 7}
                required
                maxLength={8000}
                value={fields.goal}
                placeholder={!initial ? t('project.create.example') : undefined}
                disabled={busy}
                onChange={(e) => {
                  const goal = e.target.value
                  setFields({
                    ...fields,
                    goal,
                    ...(!initial && !titleEdited ? { title: descriptionTitle(goal) } : {}),
                  })
                  feedback.clear('goal', goal)
                }}
              />
            </label>
            {feedback.message('goal') && (
              <p role="alert" id={feedback.id('goal')}>
                {feedback.message('goal')}
              </p>
            )}
          </div>
          {!initial && name}
          <label>
            {t('project.dueDate')}
            <input
              type="date"
              disabled={busy}
              value={fields.dueDate ?? ''}
              onChange={(e) => setFields({ ...fields, dueDate: e.target.value || null })}
            />
          </label>
          <details className={css.optionalFields}>
            <summary>
              {t('project.staffing.scope')} · {t('project.staffing.outOfScope')} ·{' '}
              {t('project.staffing.criteria')}
            </summary>
            <label>
              {t('project.staffing.scope')}
              <textarea
                value={fields.scope}
                disabled={busy}
                maxLength={4000}
                onChange={(e) => setFields({ ...fields, scope: e.target.value })}
              />
            </label>
            <label>
              {t('project.staffing.outOfScope')}
              <textarea
                value={fields.outOfScope}
                disabled={busy}
                maxLength={4000}
                onChange={(e) => setFields({ ...fields, outOfScope: e.target.value })}
              />
            </label>
            <label>
              {t('project.staffing.criteria')}
              <textarea
                value={fields.acceptance}
                disabled={busy}
                maxLength={4000}
                onChange={(e) => setFields({ ...fields, acceptance: e.target.value })}
              />
            </label>
          </details>
          <fieldset className={css.memberChoices} disabled={busy}>
            <legend>{t('collaboration.form.selectMembers')}</legend>
            {members.map((m) => (
              <label className={css.check} key={m.id}>
                <input
                  type="checkbox"
                  checked={fields.employeeIds.includes(m.id)}
                  onChange={(e) =>
                    setFields({
                      ...fields,
                      employeeIds: (e.target.checked
                        ? [...fields.employeeIds, m.id]
                        : fields.employeeIds.filter((x) => x !== m.id)
                      ).sort(),
                      leaderId:
                        !e.target.checked && fields.leaderId === m.id ? null : fields.leaderId,
                    })
                  }
                />
                {m.teamName} · {m.name}
                {!candidateIds.has(m.id) &&
                  ' · ' +
                    t(m.status === 'retired' ? 'role.state.retired' : 'roleLifecycle.retiring')}
              </label>
            ))}
            {!people.error && !members.length && (
              <p>{t(people.data ? 'project.members.empty' : 'project.loading')}</p>
            )}
            {people.error && <p role="alert">{people.error}</p>}
          </fieldset>
          <label>
            {t('project.staffing.chooseLeader')}
            <select
              value={fields.leaderId ?? ''}
              disabled={busy}
              onChange={(e) => setFields({ ...fields, leaderId: e.target.value || null })}
            >
              <option value="">{t('project.staffing.auto')}</option>
              {candidates
                .filter((m) => m.canReceiveWork && fields.employeeIds.includes(m.id))
                .map((m) => (
                  <option value={m.id} key={m.id}>
                    {m.teamName} · {m.name}
                  </option>
                ))}
            </select>
          </label>
          {conflict && (
            <ProjectEditReview
              key={conflict.revision}
              latest={conflict}
              draft={draft}
              people={members}
              resume={update}
            />
          )}
          {readFailure && (
            <RequestStatus error={readFailure} retry={() => retryLatest((n) => n + 1)} />
          )}
          {error && !conflict && (
            <p role="alert" className={css.error}>
              {error}
            </p>
          )}
        </div>
        <footer>
          <button type="button" data-teloa-action="secondary" disabled={busy} onClick={close}>
            {t('task.form.cancel')}
          </button>
          <button type="submit" data-teloa-action="primary" disabled={blocked}>
            {t(busy ? 'task.form.saving' : initial ? 'project.save' : 'project.create')}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
