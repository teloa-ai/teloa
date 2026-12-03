import { ChevronDown, SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { savePublicationRule } from '@teloa/protocol'
import type {
  PublicationJob,
  PublicationRule,
  SavePublicationRule,
  PublicationTarget,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { directoryLink } from '../work/directory-route.ts'
import { useMousePress } from '../use-mouse-press.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { publicationLink } from './publication-requests.ts'
import css from './ArtifactPublicationPanel.module.css'

const jobReasons: Record<string, string> = {
  rule_changed: 'artifact.rules.changed',
  publication_target_unavailable: 'artifact.rules.unavailable',
  publication_mixed_projects: 'artifact.rules.boundary',
}

type Target = PublicationTarget & { name: string }
interface Props {
  owner: DirectoryOwner
  revision: number
  refresh: () => void
  team: string | null
  targets: Target[]
}
const path = '/api/publication-rules'
// Earlier drafts keep their request id in the session write journal.
const savedCommand = savePublicationRule.partial({ requestId: true })
interface Evidence {
  id: string
  title: string
  digest: string
}
const blank = (team: string | null): PublicationRule => ({
  id: crypto.randomUUID(),
  revision: 0,
  name: '',
  projectId: '',
  target: { kind: 'team', id: team ?? '' },
  enabled: true,
  evidenceIds: [],
})

export function ArtifactPublicationRules(props: Props) {
  const [open, setOpen] = useState(false),
    { t } = useI18n()
  return (
    <section className={css.rulesSection}>
      <button
        className={css.rulesTrigger}
        data-teloa-action="secondary"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <SlidersHorizontal size={15} aria-hidden="true" />
        {t('artifact.rules.entry')}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && <Editor {...props} />}
    </section>
  )
}
function Editor({ owner, revision, refresh, team, targets }: Props) {
  const { t, dateTime } = useI18n(),
    scope = owner.sessionId + ':' + owner.workspace.id
  const openCopyPress = useMousePress()
  const [draft, setDraft] = useState(() => blank(team)),
    [review, setReview] = useState(false),
    [confirmed, setConfirmed] = useState(false)
  const [evidencePages, setEvidencePages] = useState<string[]>([]),
    [jobPages, setJobPages] = useState<string[]>([])
  const rules = useBusinessRead<{ items: PublicationRule[] }>(path, revision, true)
  const jobs = useBusinessRead<{ items: PublicationJob[]; next: string | null }>(
    path + '/jobs' + (jobPages.length ? '?before=' + jobPages.at(-1) : ''),
    revision,
    true,
  )
  const attachments = useBusinessRead<{
    items: Evidence[]
    next: string | null
  }>(
    draft.projectId
      ? path +
          '/projects/' +
          draft.projectId +
          '/evidence' +
          (evidencePages.length ? '?before=' + evidencePages.at(-1) : '')
      : null,
    revision,
    true,
  )
  const selection = useBusinessRead<{ items: Evidence[] }>(
    review && draft.enabled && draft.evidenceIds.length
      ? path + '/projects/' + draft.projectId + '/evidence?ids=' + draft.evidenceIds.join(',')
      : null,
    revision,
  )
  const write = useWorkbenchWrite(scope, 'publication-rule'),
    pendingKey = 'teloa:publication-rule:' + scope + ':pending'
  type Command = Omit<SavePublicationRule, 'requestId'> & { requestId?: string }
  const [pending, setPending] = useState<Command | 'damaged' | null>(() => {
    let raw
    try {
      raw = sessionStorage.getItem(pendingKey)
      if (!raw) return null
      const stored = JSON.parse(raw)
      // Preserve the original input for the signature of commands saved without an explicit id.
      return savedCommand.safeParse(stored).success ? stored : 'damaged'
    } catch {
      return raw ? 'damaged' : null
    }
  })
  function remember(value: Command | null) {
    setPending(value)
    try {
      if (value) sessionStorage.setItem(pendingKey, JSON.stringify(value))
      else sessionStorage.removeItem(pendingKey)
    } catch {
      /* the current window retains its request */
    }
  }
  function edit(rule = blank(team)) {
    setDraft(rule)
    setConfirmed(false)
    setReview(false)
    setEvidencePages([])
  }
  function update(fields: Partial<PublicationRule>) {
    setDraft((prev) => ({ ...prev, ...fields }))
    setConfirmed(false)
  }
  async function save(command: Command) {
    remember(command)
    if (await write.send(path, command, 'POST', command.requestId)) {
      remember(null)
      edit()
      refresh()
    }
  }
  const targetName = (kind: string, id: string) =>
    targets.find((t) => t.kind === kind && t.id === id)?.name ?? id
  const locked = write.busy || !!pending,
    sources = targets.filter((o) => o.kind === 'project')
  const { id, revision: expectedRevision, ...definition } = draft
  return (
    <div className={css.directory}>
      <p>{t('artifact.rules.description')}</p>
      {pending === 'damaged' ? (
        <section className={css.notice} role="alert">
          <p>{t('artifact.rules.recoveryCorrupt')}</p>
          <button
            type="button"
            onClick={() => {
              remember(null)
              refresh()
            }}
          >
            {t('artifact.rules.clearRecovery')}
          </button>
        </section>
      ) : (
        pending && (
          <section className={css.notice}>
            <p>{t('artifact.rules.recovery')}</p>
            <button type="button" disabled={write.busy} onClick={() => void save(pending)}>
              {t('artifact.rules.recover')}
            </button>
            {write.status && write.status < 500 && (
              <button
                type="button"
                onClick={() => {
                  remember(null)
                  refresh()
                }}
              >
                {t('artifact.publication.back')}
              </button>
            )}
          </section>
        )
      )}
      <section className={css.directory}>
        <h3>{t('artifact.rules.configured')}</h3>
        {rules.data?.items.map((r) => (
          <article className={css.copy} key={r.id}>
            <h4>{r.name}</h4>
            <p>
              {t(r.enabled ? 'artifact.rules.enabled' : 'artifact.rules.disabled')} ·{' '}
              {t('artifact.rules.version', { version: r.revision })}
            </p>
            <button type="button" disabled={locked} onClick={() => edit(r)}>
              {t('artifact.rules.edit')}
            </button>
          </article>
        ))}
        {rules.data?.items.length === 0 && <p>{t('artifact.rules.empty')}</p>}
        {rules.error && <RequestStatus error={rules.error} />}
        <button type="button" disabled={locked} onClick={() => edit()}>
          {t('artifact.rules.create')}
        </button>
      </section>
      <section className={css.directory}>
        <fieldset className={css.fields} disabled={locked || review}>
          <label>
            {t('artifact.rules.name')}
            <input
              value={draft.name}
              maxLength={200}
              onChange={(e) => update({ name: e.target.value })}
            />
          </label>
          <label>
            {t('artifact.rules.sourceProject')}
            <select
              aria-label={t('artifact.rules.sourceProject')}
              value={draft.projectId}
              onChange={(e) => {
                update({ projectId: e.target.value, evidenceIds: [] })
                setEvidencePages([])
              }}
            >
              <option value="">{t('artifact.publication.choose')}</option>
              {sources.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('artifact.publication.kind')}
            <select
              aria-label={t('artifact.publication.kind')}
              value={draft.target.kind}
              onChange={(e) =>
                update({ target: { kind: e.target.value as Target['kind'], id: '' } })
              }
            >
              <option value="team">{t('artifact.publication.team')}</option>
              <option value="project">{t('artifact.publication.project')}</option>
            </select>
          </label>
          <label>
            {t('artifact.rules.targetScope')}
            <select
              aria-label={t('artifact.rules.targetScope')}
              value={draft.target.id}
              onChange={(e) => update({ target: { ...draft.target, id: e.target.value } })}
            >
              <option value="">{t('artifact.publication.choose')}</option>
              {targets
                .filter((o) => o.kind === draft.target.kind)
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
            </select>
          </label>
          <p>{t('artifact.rules.content')}</p>
          {attachments.error && <RequestStatus error={attachments.error} />}
          {attachments.data?.items.map((f) => (
            <label className={css.check} key={f.id}>
              <input
                type="checkbox"
                disabled={!draft.evidenceIds.includes(f.id) && draft.evidenceIds.length >= 32}
                checked={draft.evidenceIds.includes(f.id)}
                onChange={(e) =>
                  update({
                    evidenceIds: e.target.checked
                      ? [...draft.evidenceIds, f.id]
                      : draft.evidenceIds.filter((id) => id !== f.id),
                  })
                }
              />
              {f.title}
            </label>
          ))}
          {attachments.data?.next && (
            <button
              type="button"
              onClick={() => setEvidencePages([...evidencePages, attachments.data!.next!])}
            >
              {t('artifact.publication.more')}
            </button>
          )}
          {!!evidencePages.length && (
            <button type="button" onClick={() => setEvidencePages(evidencePages.slice(0, -1))}>
              {t('artifact.publication.back')}
            </button>
          )}
          <label className={css.check}>
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => update({ enabled: e.target.checked })}
            />
            {t('artifact.rules.enable')}
          </label>
        </fieldset>
        {!review ? (
          <button
            type="button"
            disabled={locked || !draft.name.trim() || !draft.projectId || !draft.target.id}
            onClick={() => {
              setReview(true)
              setConfirmed(false)
            }}
          >
            {t('artifact.rules.review')}
          </button>
        ) : (
          <section className={css.review} aria-label={t('artifact.rules.review')}>
            <h4>{draft.name}</h4>
            <p>
              {t('artifact.rules.sourceProject')} · {targetName('project', draft.projectId)}
            </p>
            <p>
              {t('artifact.rules.targetScope')} · {targetName(draft.target.kind, draft.target.id)}
            </p>
            <p>
              {draft.evidenceIds.length
                ? t('artifact.rules.content')
                : t('artifact.rules.textOnly')}
            </p>
            {draft.enabled &&
              draft.evidenceIds.length > 0 &&
              (selection.data ? (
                <ul>
                  {selection.data.items.map((f) => (
                    <li key={f.id}>
                      {f.title} · <code>{f.digest}</code>
                    </li>
                  ))}
                </ul>
              ) : (
                <RequestStatus error={selection.error} />
              ))}
            <p>{t('artifact.rules.effect')}</p>
            <p>{t('artifact.rules.boundary')}</p>
            {draft.enabled ? (
              <label className={css.check}>
                <input
                  disabled={locked}
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                {t('artifact.rules.allow')}
              </label>
            ) : (
              <p>{t('artifact.rules.keepDisabled')}</p>
            )}
            <div className={css.actions}>
              <button disabled={locked} type="button" onClick={() => setReview(false)}>
                {t('artifact.publication.back')}
              </button>
              <button
                type="button"
                disabled={
                  locked ||
                  (draft.enabled &&
                    (!confirmed || (draft.evidenceIds.length > 0 && !selection.data)))
                }
                onClick={() =>
                  void save({
                    requestId: crypto.randomUUID(),
                    ruleId: id,
                    expectedRevision,
                    definition,
                  })
                }
              >
                {t('artifact.rules.save')}
              </button>
            </div>
          </section>
        )}
      </section>
      {write.error && <p role="alert">{write.error}</p>}
      <section className={css.directory} aria-label={t('artifact.rules.executions')}>
        <h3>{t('artifact.rules.executions')}</h3>
        {jobs.data?.items.length === 0 && <p>{t('artifact.rules.noExecutions')}</p>}
        {jobs.data?.items.map((j) => (
          <article className={css.copy} key={j.id}>
            <h4>{j.ruleName}</h4>
            <p>
              {t('artifact.rules.' + j.state)} ·{' '}
              {t('artifact.rules.version', { version: j.ruleRevision })} ·{' '}
              {t('artifact.publication.sourceVersion', { version: j.version })}
            </p>
            <time dateTime={j.updatedAt}>{dateTime(j.updatedAt)}</time>
            {j.reason && <p>{t(jobReasons[j.reason] ?? 'artifact.rules.verify')}</p>}
            <a
              href={directoryLink('tasks', {
                team: j.teamId,
                item: j.taskId,
                version: String(j.version),
              })}
            >
              {t('artifact.rules.openSource')}
            </a>
            {j.publicationId && (
              <a href={publicationLink(j.publicationId, null, team)} {...openCopyPress}>
                {t('artifact.publication.open')}
              </a>
            )}
            {j.state === 'failed' && j.current && (
              <button
                type="button"
                disabled={locked}
                onClick={async () => {
                  if (
                    await write.send(path + '/jobs/' + j.id + '/retry', {
                      expectedAttempts: j.attempts,
                    })
                  )
                    refresh()
                }}
              >
                {t('artifact.rules.retry')}
              </button>
            )}
          </article>
        ))}
        {jobs.error && <RequestStatus error={jobs.error} />}
        {jobs.data?.next && (
          <button type="button" onClick={() => setJobPages([...jobPages, jobs.data!.next!])}>
            {t('artifact.publication.more')}
          </button>
        )}
        {!!jobPages.length && (
          <button type="button" onClick={() => setJobPages(jobPages.slice(0, -1))}>
            {t('artifact.publication.back')}
          </button>
        )}
      </section>
    </div>
  )
}
