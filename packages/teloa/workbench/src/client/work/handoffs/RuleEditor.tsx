import { useState } from 'react'
import {
  teamHandoffRule,
  versionKey,
  type ResourceRef,
  type TeamDetail,
  type TeamHandoffRule,
  type InstalledHandoffRule,
  type RecordPredicate,
} from '@teloa/protocol'
import { ContextDrawer } from '../../ContextDrawer.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { useWorkbenchWrite } from '../../use-workbench-write.ts'
import { RuleDetails, roleRef } from './RuleDetails.tsx'
import css from '../TaskPage.module.css'

type Condition = { field: string; operator: RecordPredicate['operator']; value: string }
function conditionValue(input: Condition) {
  if (input.operator === 'exists') return input.value !== 'false'
  try {
    return JSON.parse(input.value)
  } catch {
    return input.value
  }
}
function ref(r: ResourceRef) {
  return { kind: r.kind, source: r.source, key: r.key, version: r.version }
}

export function RuleEditor({
  team,
  installed,
  close,
  refresh,
}: {
  team: TeamDetail
  installed?: InstalledHandoffRule | undefined
  close: () => void
  refresh: () => void
}) {
  const { t } = useI18n(),
    rule = installed?.definition,
    write = useWorkbenchWrite(team.id, 'handoff')
  const resources = team.resources.map((r) => r.resource),
    roles = resources.filter((r) => r.kind === 'employee-template'),
    types = resources.filter((r) => r.kind === 'record-type'),
    templates = resources.filter((r) => r.kind === 'task-template')
  const [key, setKey] = useState(rule?.key ?? ''),
    [title, setTitle] = useState(rule?.title ?? ''),
    [description, setDescription] = useState(rule?.description ?? '')
  const [sender, setSender] = useState(
    rule ? versionKey(rule.sender) : roles[0] ? versionKey(roles[0]) : '',
  )
  const [target, setTarget] = useState(
      rule ? rule.target.team.source + '/' + rule.target.team.key : '',
    ),
    [recipient, setRecipient] = useState(rule ? roleRef(rule.target.employee) : '')
  const [record, setRecord] = useState(
      rule?.when.recordType ? versionKey(rule.when.recordType) : '',
    ),
    [template, setTemplate] = useState(
      rule?.when.taskTemplate ? versionKey(rule.when.taskTemplate) : '',
    )
  const [fields, setFields] = useState(rule?.sharing.fields ?? []),
    [report, setReport] = useState<TeamHandoffRule['sharing']['report']>(
      rule?.sharing.report ?? 'none',
    ),
    [files, setFiles] = useState(rule?.sharing.evidence ?? false),
    [reviewer, setReviewer] = useState<TeamHandoffRule['reviewer']>(rule?.reviewer ?? 'sender')
  const [conditions, setConditions] = useState<Condition[]>(
    (rule?.when.conditions ?? []).map((c) => ({ ...c, value: JSON.stringify(c.value) })),
  )
  const [criteria, setCriteria] = useState(rule?.criteria ?? ''),
    [preview, setPreview] = useState<TeamHandoffRule | null>(null),
    [expected, setExpected] = useState(installed?.revision ?? 0)
  const role = roles.find((r) => versionKey(r) === sender),
    rt = types.find((r) => versionKey(r) === record),
    tt = templates.find((r) => versionKey(r) === template)
  const packageParts = target.trim().split('/'),
    employeeParts = /^([^/@]+)\/([^/@]+)@([^/@]+)$/.exec(recipient.trim())
  const candidate = teamHandoffRule.safeParse({
    key,
    title,
    description,
    ...(criteria.trim() ? { criteria: criteria.trim() } : {}),
    sender: role ? ref(role) : null,
    target: {
      team: packageParts.length === 2 ? { source: packageParts[0], key: packageParts[1] } : null,
      employee: employeeParts
        ? {
            kind: 'employee-template',
            source: employeeParts[1],
            key: employeeParts[2],
            version: employeeParts[3],
          }
        : null,
    },
    when: {
      ...(rt ? { recordType: ref(rt) } : {}),
      ...(tt ? { taskTemplate: ref(tt) } : {}),
      conditions: conditions.map((c) => ({ ...c, value: conditionValue(c) })),
    },
    sharing: { fields, report, evidence: files },
    reviewer,
  })
  function update(index: number, patch: Partial<Condition>) {
    setConditions(conditions.map((c, i) => (i === index ? { ...c, ...patch } : c)))
  }
  async function submit() {
    if (!preview) {
      if (candidate.success) setPreview(candidate.data)
      return
    }
    const result = await write.send(
      '/api/teams/' + team.id + '/handoff-rules/' + encodeURIComponent(preview.key),
      { expectedRevision: expected, definition: preview },
    )
    refresh()
    if (result) close()
  }
  return (
    <ContextDrawer
      title={t(rule ? 'rule.edit' : 'rule.add')}
      close={close}
      canClose={!write.busy}
      compact={false}
      padded
    >
      <form
        className={css.form}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {preview ? (
          <>
            <h3>{preview.title}</h3>
            <RuleDetails rule={preview} />
            <p>{t('rule.rebind')}</p>
          </>
        ) : (
          <>
            <label>
              {t('rule.key')}
              <input
                value={key}
                onChange={(e) => setKey(e.target.value)}
                disabled={!!rule}
                pattern="[a-z][a-z0-9._\-]{0,95}"
                required
                placeholder="review-report"
              />
            </label>
            <label>
              {t('rule.name')}
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                maxLength={240}
              />
            </label>
            <label>
              {t('rule.note')}
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                required
                maxLength={32000}
              />
            </label>
            <label>
              {t('project.staffing.criteria')}
              <textarea
                value={criteria}
                maxLength={4000}
                onChange={(e) => setCriteria(e.target.value)}
              />
            </label>
            <label>
              {t('rule.sender')}
              <select
                aria-label={t('rule.sender')}
                value={sender}
                onChange={(e) => setSender(e.target.value)}
              >
                {roles.map((r) => (
                  <option key={versionKey(r)} value={versionKey(r)}>
                    {r.title} · {r.version}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('rule.targetPackage')}
              <input
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                required
                placeholder="source/team-package"
              />
            </label>
            <label>
              {t('workHandoff.recipient')}
              <input
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                required
                placeholder="source/employee-template@1.0.0"
              />
            </label>
            <label>
              {t('rule.template')}
              <select
                aria-label={t('rule.template')}
                value={template}
                onChange={(e) => setTemplate(e.target.value)}
              >
                <option value="">{t('workHandoff.none')}</option>
                {templates.map((r) => (
                  <option key={versionKey(r)} value={versionKey(r)}>
                    {r.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('rule.type')}
              <select
                aria-label={t('rule.type')}
                value={record}
                onChange={(e) => {
                  setRecord(e.target.value)
                  setFields([])
                  setConditions([])
                }}
              >
                <option value="">{t('workHandoff.none')}</option>
                {types.map((r) => (
                  <option key={versionKey(r)} value={versionKey(r)}>
                    {r.title}
                  </option>
                ))}
              </select>
            </label>
            {rt && (
              <>
                <fieldset>
                  <legend>{t('rule.when')}</legend>
                  {conditions.map((c, i) => (
                    <div key={i} className={css.buttons}>
                      <select
                        aria-label={t('workHandoff.fields')}
                        value={c.field}
                        onChange={(e) => update(i, { field: e.target.value })}
                      >
                        {rt.definition.fields.map((f) => (
                          <option key={f.key} value={f.key}>
                            {f.title}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label={t('rule.when')}
                        value={c.operator}
                        onChange={(e) =>
                          update(i, { operator: e.target.value as Condition['operator'] })
                        }
                      >
                        {(['eq', 'ne', 'in', 'exists'] as const).map((v) => (
                          <option key={v} value={v}>
                            {t('rule.op.' + v)}
                          </option>
                        ))}
                      </select>
                      <input
                        aria-label={t('rule.value')}
                        value={c.value}
                        onChange={(e) => update(i, { value: e.target.value })}
                        placeholder={
                          c.operator === 'in'
                            ? '["high","medium"]'
                            : c.operator === 'exists'
                              ? 'true'
                              : 'high'
                        }
                      />
                      <button
                        type="button"
                        onClick={() => setConditions(conditions.filter((_, j) => j !== i))}
                      >
                        {t('rule.remove')}
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setConditions([
                        ...conditions,
                        { field: rt.definition.fields[0]!.key, operator: 'eq', value: '' },
                      ])
                    }
                  >
                    {t('rule.addCondition')}
                  </button>
                </fieldset>
                <fieldset>
                  <legend>{t('workHandoff.fields')}</legend>
                  {rt.definition.fields.map((f) => (
                    <label className={css.check} key={f.key}>
                      <input
                        type="checkbox"
                        checked={fields.includes(f.key)}
                        onChange={(e) =>
                          setFields(
                            e.target.checked
                              ? [...fields, f.key]
                              : fields.filter((k) => k !== f.key),
                          )
                        }
                      />
                      {f.title}
                    </label>
                  ))}
                </fieldset>
              </>
            )}
            <label>
              {t('delivery.versions')}
              <select
                aria-label={t('delivery.versions')}
                value={report}
                onChange={(e) => setReport(e.target.value as typeof report)}
              >
                {(['none', 'reference', 'body'] as const).map((v) => (
                  <option key={v} value={v}>
                    {t('rule.report.' + v)}
                  </option>
                ))}
              </select>
            </label>
            <label className={css.check}>
              <input type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} />
              {t('rule.selectedFiles')}
            </label>
            <label>
              {t('delivery.reviewer')}
              <select
                aria-label={t('delivery.reviewer')}
                value={reviewer}
                onChange={(e) => setReviewer(e.target.value as typeof reviewer)}
              >
                <option value="sender">{t('rule.sender')}</option>
                <option value="recipient">{t('workHandoff.recipient')}</option>
              </select>
            </label>
          </>
        )}
        {write.error && <p role="alert">{write.error}</p>}
        {installed && installed.revision !== expected && (
          <>
            <RuleDetails rule={installed.definition} />
            <button
              type="button"
              onClick={() => {
                setExpected(installed.revision)
                setPreview(null)
              }}
            >
              {t('project.staffing.rebase')}
            </button>
          </>
        )}
        <footer className={css.buttons}>
          {preview && (
            <button type="button" onClick={() => setPreview(null)}>
              {t('project.back')}
            </button>
          )}
          <button type="button" disabled={write.busy} onClick={close}>
            {t('task.form.cancel')}
          </button>
          <button
            type="submit"
            disabled={write.busy || !candidate.success || (installed?.revision ?? 0) !== expected}
          >
            {t(preview ? 'rule.save' : 'rule.confirm')}
          </button>
        </footer>
      </form>
    </ContextDrawer>
  )
}
