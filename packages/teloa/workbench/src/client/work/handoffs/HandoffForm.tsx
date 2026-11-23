import { useState } from 'react'
import type { HandoffOptions, HandoffSummary, ProjectDirectory } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { ContextDrawer } from '../../ContextDrawer.tsx'
import { useBusinessRead, RequestStatus } from '../../business/read.tsx'
import { useWorkbenchWrite } from '../../use-workbench-write.ts'
import { useDirectoryPages } from '../directory-data.ts'
import css from '../TaskPage.module.css'

export function HandoffForm({
  team,
  task,
  revision,
  handoff,
  initialFact = '',
  finalReview = false,
  close,
  refresh,
}: {
  team: string
  task: string
  revision: number
  handoff?: HandoffSummary
  initialFact?: string
  finalReview?: boolean
  close: () => void
  refresh: () => void
}) {
  const { t } = useI18n(),
    root = '/api/teams/' + team + '/assignments/' + task + '/handoffs',
    write = useWorkbenchWrite(task, 'handoff')
  const [project, setProject] = useState(handoff?.projectId ?? ''),
    [employee, setEmployee] = useState(''),
    [title, setTitle] = useState(''),
    [goal, setGoal] = useState(''),
    [criteria, setCriteria] = useState(''),
    [note, setNote] = useState('')
  const [fact, setFact] = useState(initialFact),
    [version, setVersion] = useState(''),
    [body, setBody] = useState(false),
    [fields, setFields] = useState<string[]>([]),
    [files, setFiles] = useState<string[]>([])
  const [beforeFact, setBeforeFact] = useState(''),
    [beforeReport, setBeforeReport] = useState('')
  const q = new URLSearchParams()
  if (beforeFact) q.set('beforeFact', beforeFact)
  if (beforeReport) q.set('beforeReport', beforeReport)
  if (fact) q.set('fact', fact)
  if (version) q.set('report', version)
  if (finalReview) q.set('finalReview', '1')
  if (project) q.set('project', project)
  const read = useBusinessRead<HandoffOptions>(root + '/options?' + q, revision, true),
    data = read.data
  const choices = useDirectoryPages<ProjectDirectory['items'][number]>(
    '/api/projects?archived=no',
    revision,
  )
  const toggle = (arr: string[], id: string, yes: boolean) =>
    yes ? [...arr, id] : arr.filter((k) => k !== id)
  const submit = async () => {
    if (!data || write.busy || (finalReview && !data.report)) return
    const selected = data.files
      .filter((f) => files.includes(f.id))
      .map(({ id, recordVersionId, digest }) => ({ id, recordVersionId, digest }))
    const share = {
      factId: data.fact?.id ?? null,
      fields: fields.filter((k) => Object.hasOwn(data.fact?.fields ?? {}, k)),
      report: data.report
        ? { id: data.report.id, version: data.report.version, includeBody: body }
        : null,
      evidence: selected,
    }
    const receipt = handoff
      ? await write.send('/api/handoffs/' + handoff.id + '/supplements', {
          expectedRevision: handoff.revision,
          share,
          reason: note,
        })
      : await write.send(root, {
          ...(finalReview ? { finalReview: true } : {}),
          projectId: project || null,
          employeeId: employee,
          title,
          goal,
          criteria,
          share,
        })
    if (receipt) close()
    refresh()
  }
  const label = t(
    handoff
      ? 'workHandoff.supplement'
      : finalReview
        ? 'workHandoff.finalReview'
        : 'workHandoff.assign',
  )
  return (
    <ContextDrawer title={label} close={close} canClose={!write.busy} padded compact={false}>
      <form
        className={css.form}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {!handoff && (
          <>
            <label>
              {t('project.overview.title')}
              <select
                aria-label={t('project.overview.title')}
                value={project}
                disabled={write.busy}
                onChange={(e) => {
                  setProject(e.target.value)
                  setEmployee('')
                }}
              >
                <option value="">{t('workHandoff.none')}</option>
                {choices.page?.items
                  .filter((p) => p.state !== 'completed')
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
              </select>
            </label>
            {choices.page?.next && (
              <button type="button" onClick={() => void choices.more()}>
                {t('project.overview.loadMore')}
              </button>
            )}
            {choices.error && <RequestStatus error={choices.error} />}
            <label>
              {t('task.form.title')}
              <input
                required
                maxLength={160}
                value={title}
                disabled={write.busy}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              {t('task.form.goal')}
              <textarea
                required
                maxLength={8000}
                value={goal}
                disabled={write.busy}
                onChange={(e) => setGoal(e.target.value)}
              />
            </label>
            <label>
              {t('project.staffing.criteria')}
              <textarea
                required
                maxLength={4000}
                value={criteria}
                disabled={write.busy}
                onChange={(e) => setCriteria(e.target.value)}
              />
            </label>
            <label>
              {t('workHandoff.recipient')}
              <select
                required
                aria-label={t('workHandoff.recipient')}
                disabled={!data || write.busy}
                value={employee}
                onChange={(e) => setEmployee(e.target.value)}
              >
                <option value="">{t('workHandoff.none')}</option>
                {data?.recipients.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.teamName} · {m.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {handoff && (
          <label>
            {t('work.controlReason')}
            <textarea
              required
              maxLength={2000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        )}
        {!data ? (
          <RequestStatus error={read.error} />
        ) : (
          <>
            {!!data.facts.length && (
              <label>
                {t('workHandoff.sourceVersion')}
                <select
                  aria-label={t('workHandoff.sourceVersion')}
                  value={data.fact?.id ?? ''}
                  onChange={(e) => {
                    setFact(e.target.value)
                    setFields([])
                    setFiles([])
                  }}
                >
                  {data.facts.map((f) => (
                    <option key={f.id} value={f.id}>
                      v{f.version} · {f.id}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {data.nextFacts && (
              <button type="button" onClick={() => setBeforeFact(data.nextFacts!)}>
                {t('project.overview.loadMore')} · {t('workHandoff.sourceVersion')}
              </button>
            )}
            {beforeFact && (
              <button type="button" onClick={() => setBeforeFact('')}>
                {t('project.back')} · {t('workHandoff.sourceVersion')}
              </button>
            )}
            {data.fact && (
              <fieldset disabled={write.busy}>
                <legend>{t('workHandoff.fields')}</legend>
                {Object.entries(data.fact.fields).map(([k, v]) => (
                  <label className={css.check} key={k}>
                    <input
                      type="checkbox"
                      checked={fields.includes(k)}
                      onChange={(e) => setFields(toggle(fields, k, e.target.checked))}
                    />
                    {data.fact!.labels[k] ?? k} · {String(v)}
                  </label>
                ))}
              </fieldset>
            )}
            {finalReview && <p role="status">{t('workHandoff.finalReviewHint')}</p>}
            {!!data.reports.length && (
              <label>
                {t('delivery.versions')}
                <select
                  aria-label={t('delivery.versions')}
                  value={version}
                  onChange={(e) => {
                    setVersion(e.target.value)
                    setBody(false)
                    setFiles([])
                  }}
                >
                  <option value="">{t('workHandoff.none')}</option>
                  {data.reports.map((r) => (
                    <option key={r.id} value={r.version}>
                      v{r.version} · {r.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {data.nextReports && (
              <button type="button" onClick={() => setBeforeReport(data.nextReports!)}>
                {t('project.overview.loadMore')} · {t('delivery.versions')}
              </button>
            )}
            {beforeReport && (
              <button type="button" onClick={() => setBeforeReport('')}>
                {t('project.back')} · {t('delivery.versions')}
              </button>
            )}
            {data.report && (
              <>
                <label className={css.check}>
                  <input
                    type="checkbox"
                    checked={body}
                    onChange={(e) => setBody(e.target.checked)}
                  />
                  {t('workHandoff.body')}
                </label>
                {body && <blockquote>{data.report.body}</blockquote>}
              </>
            )}
            {!!data.files.length && (
              <fieldset disabled={write.busy}>
                <legend>{t('workHandoff.files')}</legend>
                {data.files.map((f) => (
                  <label className={css.check} key={f.id}>
                    <input
                      type="checkbox"
                      checked={files.includes(f.id)}
                      onChange={(e) => setFiles(toggle(files, f.id, e.target.checked))}
                    />
                    {f.title} · {f.bytes} B
                  </label>
                ))}
              </fieldset>
            )}
          </>
        )}
        {write.error && <p role="alert">{write.error}</p>}
        <footer className={css.buttons}>
          <button type="button" disabled={write.busy} onClick={close}>
            {t('task.form.cancel')}
          </button>
          <button
            type="submit"
            disabled={
              write.busy ||
              !data ||
              (finalReview && !data.report) ||
              (!handoff &&
                (!data.recipients.some((m) => m.id === employee) ||
                  !title.trim() ||
                  !goal.trim() ||
                  !criteria.trim())) ||
              (!!handoff && !note.trim())
            }
          >
            {label}
          </button>
        </footer>
      </form>
    </ContextDrawer>
  )
}
