import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { ProjectDetail, ProjectFields, ProjectMember } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { openDialog } from '../dialog-focus.ts'
import { useRequiredFieldFeedback } from '../use-required-field-feedback.ts'
import { useDialogDismiss } from '../use-dialog-dismiss.ts'
import { useBusinessRead } from '../business/read.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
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
function initialFields(p: ProjectDetail | null): ProjectFields {
  return {
    title: p?.title ?? '',
    goal: p?.goal ?? '',
    scope: p?.scope ?? '',
    acceptance: p?.acceptance ?? '',
    dueDate: p?.dueDate ?? null,
    employeeIds: p?.members.map((m) => m.id).sort() ?? [],
    leaderId: p?.leaderId ?? null,
  }
}
export function ProjectForm({
  initial,
  scope,
  revision,
  refresh,
  close,
  saved,
}: {
  initial: ProjectDetail | null
  scope: string
  revision: number
  refresh: () => void
  close: () => void
  saved: (id: string) => void
}) {
  const { t } = useI18n(),
    dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null),
    description = useRef<HTMLTextAreaElement>(null)
  const [base, setBase] = useState(initial),
    [fields, setFields] = useState(() => initialFields(initial)),
    [titleEdited, editTitle] = useState(!!initial?.title)
  const write = useWorkbenchWrite(scope, 'project'),
    dismiss = useDialogDismiss(close, !write.busy)
  useEffect(() => openDialog(dialog.current, initial ? input.current : description.current), [])
  const latest = useBusinessRead<ProjectDetail>(
    initial ? '/api/projects/' + initial.id : null,
    revision,
    true,
  )
  const people = useBusinessRead<{ employees: ProjectMember[] }>(
    '/api/projects/participants',
    revision,
    true,
  )
  const feedback = useRequiredFieldFeedback({
    title: { label: t('project.name'), value: fields.title, ref: input },
    goal: {
      label: t(initial ? 'project.goal' : 'project.create.description'),
      value: fields.goal,
      ref: description,
    },
  })
  useEffect(() => {
    if (write.status === 409) refresh()
  }, [write.status, refresh])
  const conflict =
    base && latest.data && base.revision !== latest.data.revision ? latest.data : undefined
  function rebase(next: ProjectDetail) {
    const before = initialFields(base),
      current = initialFields(next),
      draft = { ...current }
    for (const key of [
      'title',
      'goal',
      'scope',
      'acceptance',
      'dueDate',
      'leaderId',
      'employeeIds',
    ] as const) {
      if (JSON.stringify(before[key]) !== JSON.stringify(fields[key]))
        Object.assign(draft, { [key]: fields[key] })
    }
    if (draft.leaderId && !draft.employeeIds.includes(draft.leaderId)) draft.leaderId = null
    setBase(next)
    setFields(draft)
  }
  async function save(form: HTMLFormElement) {
    if (write.busy || conflict || !feedback.validate(form)) return
    const receipt = base
      ? await write.send<{ id: string }>('/api/projects/' + base.id + '/changes', {
          expectedRevision: base.revision,
          change: { kind: 'settings', fields },
        })
      : await write.send<{ id: string }>('/api/projects', { fields })
    if (receipt) saved(receipt.id)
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
          disabled={write.busy}
          onChange={(e) => {
            editTitle(true)
            setFields({ ...fields, title: e.target.value })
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
    <dialog ref={dialog} className={css.dialog} aria-label={title} {...dismiss}>
      <form
        className={css.form}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void save(e.currentTarget)
        }}
      >
        <header>
          <h2>{title}</h2>
          <button
            type="button"
            onClick={close}
            disabled={write.busy}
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
                disabled={write.busy}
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
              value={fields.dueDate ?? ''}
              onChange={(e) => setFields({ ...fields, dueDate: e.target.value || null })}
            />
          </label>
          <details className={css.optionalFields}>
            <summary>
              {t('project.staffing.scope')} · {t('project.staffing.criteria')}
            </summary>
            <label>
              {t('project.staffing.scope')}
              <textarea
                value={fields.scope}
                maxLength={4000}
                onChange={(e) => setFields({ ...fields, scope: e.target.value })}
              />
            </label>
            <label>
              {t('project.staffing.criteria')}
              <textarea
                value={fields.acceptance}
                maxLength={4000}
                onChange={(e) => setFields({ ...fields, acceptance: e.target.value })}
              />
            </label>
          </details>
          <fieldset>
            <legend>{t('collaboration.form.selectMembers')}</legend>
            {people.data?.employees.map((m) => (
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
              </label>
            ))}
            {people.error && <p role="alert">{people.error}</p>}
          </fieldset>
          <label>
            {t('project.staffing.chooseLeader')}
            <select
              value={fields.leaderId ?? ''}
              onChange={(e) => setFields({ ...fields, leaderId: e.target.value || null })}
            >
              <option value="">{t('project.staffing.auto')}</option>
              {people.data?.employees
                .filter(
                  (m) =>
                    m.status === 'active' && !m.teamArchived && fields.employeeIds.includes(m.id),
                )
                .map((m) => (
                  <option value={m.id} key={m.id}>
                    {m.teamName} · {m.name}
                  </option>
                ))}
            </select>
          </label>
          {conflict && (
            <section className={css.notice} role="alert">
              <strong>
                {t('project.staffing.saved')} · {conflict.revision}
              </strong>
              <p>{conflict.title}</p>
              <p>{conflict.goal}</p>
              <p>
                {[
                  conflict.scope,
                  conflict.acceptance,
                  conflict.dueDate,
                  conflict.members
                    .map(
                      (m) =>
                        m.teamName +
                        ' · ' +
                        m.name +
                        (m.id === conflict.leaderId ? ' (' + t('project.owner') + ')' : ''),
                    )
                    .join(', '),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <button type="button" onClick={() => rebase(conflict)}>
                {t('project.staffing.rebase')}
              </button>
            </section>
          )}
          {write.error && !conflict && (
            <p role="alert" className={css.error}>
              {write.error}
            </p>
          )}
        </div>
        <footer>
          <button type="button" disabled={write.busy} onClick={close}>
            {t('task.form.cancel')}
          </button>
          <button type="submit" className={css.primary} disabled={write.busy || !!conflict}>
            {t(write.busy ? 'task.form.saving' : initial ? 'project.save' : 'project.create')}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
