import { useState } from 'react'
import type { ProjectDetail, ProjectFields, ProjectMember } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { projectFields, type ProjectEditorDraft } from './editor-draft.ts'
import css from './ProjectWorkspace.module.css'

const labels = {
  title: 'project.name',
  goal: 'project.goal',
  scope: 'project.staffing.scope',
  outOfScope: 'project.staffing.outOfScope',
  acceptance: 'project.staffing.criteria',
  dueDate: 'project.dueDate',
  employeeIds: 'collaboration.form.selectMembers',
  leaderId: 'project.owner',
} as const
const keys = Object.keys(labels) as (keyof ProjectFields)[]
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function ProjectEditReview({
  draft,
  latest,
  people,
  resume,
}: {
  draft: ProjectEditorDraft
  latest: ProjectDetail
  people: ProjectMember[]
  resume: (draft: ProjectEditorDraft) => void
}) {
  const { t } = useI18n()
  const [choices, choose] = useState<Partial<Record<keyof ProjectFields, 'draft' | 'latest'>>>({})
  const base = draft.base!.fields,
    mine = draft.fields,
    current = projectFields(latest)
  const overlaps = keys.filter(
    (key) =>
      !same(mine[key], base[key]) &&
      !same(current[key], base[key]) &&
      !same(mine[key], current[key]),
  )
  function display(values: ProjectFields, key: keyof ProjectFields) {
    if (key !== 'employeeIds' && key !== 'leaderId') return values[key] || '—'
    const ids =
      key === 'employeeIds' ? values.employeeIds : values.leaderId ? [values.leaderId] : []
    return (
      ids
        .map((id) => {
          const p = people.find((p) => p.id === id) ?? latest.members.find((p) => p.id === id)
          return p ? p.teamName + ' · ' + p.name : id
        })
        .join(', ') || '—'
    )
  }
  function rebase() {
    if (overlaps.some((key) => !choices[key])) return
    const fields = { ...current }
    for (const key of keys) {
      if (!same(mine[key], base[key]) && (!overlaps.includes(key) || choices[key] === 'draft')) {
        Object.assign(fields, { [key]: mine[key] })
      }
    }
    if (fields.leaderId && !fields.employeeIds.includes(fields.leaderId)) fields.leaderId = null
    resume({
      ...draft,
      base: { id: latest.id, revision: latest.revision, fields: current },
      fields,
    })
  }
  return (
    <section className={css.notice} role="alert">
      <strong>
        {t('project.staffing.saved')} · {latest.revision}
      </strong>
      {keys
        .filter((key) => !same(current[key], base[key]))
        .map((key) =>
          overlaps.includes(key) ? (
            <fieldset key={key}>
              <legend>{t(labels[key])}</legend>
              {(['draft', 'latest'] as const).map((version) => (
                <label className={css.check} key={version}>
                  <input
                    type="radio"
                    name={'conflict-' + key}
                    checked={choices[key] === version}
                    onChange={() => choose({ ...choices, [key]: version })}
                  />
                  {t(version === 'draft' ? 'project.edit.keepDraft' : 'project.edit.useLatest')} ·{' '}
                  {display(version === 'draft' ? mine : current, key)}
                </label>
              ))}
            </fieldset>
          ) : (
            <p key={key}>
              {t(labels[key])} · {display(current, key)}
            </p>
          ),
        )}
      <button type="button" disabled={overlaps.some((key) => !choices[key])} onClick={rebase}>
        {t('project.staffing.rebase')}
      </button>
    </section>
  )
}
