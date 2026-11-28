import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { z } from 'zod'
import {
  projectRuleReceipt,
  type ChangeProjectRule,
  type ProjectRule,
  type ProjectRuleReceipt,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useDirectoryPages } from '../work/directory-data.ts'
import css from './ProjectContextPanel.module.css'

const fields = z.strictObject({
  topic: z.string().max(120),
  body: z.string().max(16000),
  requestId: z.uuid().optional(),
})
const existing = fields.extend({ ruleId: z.uuid(), expectedVersion: z.int().positive() })
const draftSchema = z.discriminatedUnion('action', [
  fields.extend({ action: z.literal('create') }),
  existing.extend({ action: z.literal('revise') }),
  existing.extend({ action: z.literal('withdraw') }),
])
type Draft = z.infer<typeof draftSchema>

function command(draft: Draft, requestId: string): ChangeProjectRule {
  if (draft.action === 'create')
    return { action: 'create', requestId, topic: draft.topic, body: draft.body }
  const base = { requestId, ruleId: draft.ruleId, expectedVersion: draft.expectedVersion }
  return draft.action === 'withdraw'
    ? { ...base, action: 'withdraw' }
    : { ...base, action: 'revise', body: draft.body }
}

export function ProjectRules({
  project,
  scope,
  revision,
  refresh,
  archived,
  briefEditing,
  onEditing,
}: {
  project: string
  scope: string
  revision: number
  refresh: () => void
  archived: boolean
  briefEditing: boolean
  onEditing: (editing: boolean) => void
}) {
  const { t } = useI18n()
  const root = '/api/projects/' + project + '/rules'
  const {
    page,
    fresh,
    more,
    loadingMore,
    error: readError,
  } = useDirectoryPages<ProjectRule>(root, revision, { preserveVisibleRange: true })
  const storage = usePendingCommand('teloa:project-rules:' + scope + ':' + project, draftSchema)
  const draft = storage.pending === 'damaged' ? null : storage.pending
  const selected = useBusinessRead<ProjectRule>(
    draft && draft.action !== 'create' ? root + '/' + draft.ruleId : null,
    revision,
    true,
  )
  const stale =
    !!draft &&
    draft.action !== 'create' &&
    !!selected.data &&
    draft.expectedVersion !== selected.data.version
  const [busy, setBusy] = useState(false),
    lock = useRef(false),
    live = useRef(false)
  const [message, setMessage] = useState(''),
    [missing, setMissing] = useState(false),
    [receipt, setReceipt] = useState<ProjectRuleReceipt>()
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const editing = !!storage.pending
  const canCreate = !!page && !readError && !archived
  useEffect(() => {
    onEditing(editing)
    return () => onEditing(false)
  }, [editing, onEditing])
  const start = (value: Draft | null) => {
    if (!storage.remember(value)) return
    setMessage('')
    setReceipt(undefined)
    setMissing(false)
  }
  async function submit(lookup = false) {
    if (!draft || lock.current || (lookup && !draft.requestId)) return
    const requestId = draft.requestId ?? crypto.randomUUID()
    if (!lookup && !storage.remember({ ...draft, requestId })) return
    lock.current = true
    setBusy(true)
    setMessage('')
    setMissing(false)
    try {
      const raw = lookup
        ? await teamRequest<unknown>(root + '/requests/' + requestId)
        : await teamRequest<unknown>(root, 'POST', command(draft, requestId))
      if (!live.current) return
      const parsed = projectRuleReceipt.safeParse(raw)
      if (!parsed.success) throw Error(t('error.invalidInput'))
      const result = parsed.data
      if (
        result.requestId !== requestId ||
        result.projectId !== project ||
        result.action !== draft.action ||
        result.version !== (draft.action === 'create' ? 1 : draft.expectedVersion + 1) ||
        (draft.action !== 'create' && result.ruleId !== draft.ruleId)
      )
        throw Error(t('error.invalidInput'))
      if (storage.remember(null)) setReceipt(result)
      refresh()
    } catch (cause) {
      if (!live.current) return
      if (lookup && cause instanceof TeamRequestError && cause.status === 404) {
        setMissing(true)
        return
      }
      if (
        !lookup &&
        cause instanceof TeamRequestError &&
        [400, 403, 404, 409, 413, 422].includes(cause.status)
      ) {
        storage.remember({ ...draft, requestId: undefined })
        refresh()
      }
      const key = cause instanceof Error ? cause.message : ''
      if (key === 'project_rule_topic_exists') setMessage(t('project.rules.duplicate'))
      else if (key === 'project_rule_limit') setMessage(t('project.rules.limit'))
      else if (key === 'project_rule_changed') setMessage(t('project.context.stale'))
      else setMessage(key || t('error.invalidInput'))
    } finally {
      lock.current = false
      if (live.current) setBusy(false)
    }
  }
  const previous = draft?.action === 'create' ? null : selected.data
  const editable =
    !!draft && !busy && !draft.requestId && (draft.action === 'withdraw' || !archived)
  return (
    <section className={css.contextSection} aria-label={t('project.rules.title')}>
      <header>
        <h3>{t('project.rules.title')}</h3>
        {!archived && (
          <button
            type="button"
            disabled={editing || briefEditing || !canCreate}
            onClick={() => start({ action: 'create', topic: '', body: '' })}
          >
            {t('project.rules.add')}
          </button>
        )}
      </header>
      {message && <p role="alert">{message}</p>}
      {storage.storageError && <p role="alert">{t(storage.storageError)}</p>}
      {storage.pending === 'damaged' && (
        <p role="alert">
          {t('error.invalidInput')}{' '}
          <button onClick={() => start(null)}>{t('recovery.discard')}</button>
        </p>
      )}
      {receipt && (
        <p role="status">
          {t(receipt.action === 'withdraw' ? 'common.withdrawn' : 'project.context.saved')} · v
          {receipt.version}
        </p>
      )}
      {draft?.requestId ? (
        <div className={css.notice} role="status">
          <p>{t(missing ? 'project.rules.noReceipt' : 'attention.review')}</p>
          <button disabled={busy} onClick={() => void submit(true)}>
            {t('project.context.check')}
          </button>
          {missing && (
            <button disabled={busy} onClick={() => void submit()}>
              {t('project.rules.retry')}
            </button>
          )}
        </div>
      ) : (
        draft && (
          <form
            className={css.form}
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            <h3>
              {t(draft.action === 'withdraw' ? 'project.rules.withdraw' : 'project.context.draft')}
            </h3>
            {draft.action === 'withdraw' ? (
              <>
                <strong>
                  {draft.topic} · v{draft.expectedVersion}
                </strong>
                <p>{t('project.rules.confirm')}</p>
              </>
            ) : (
              <>
                <label>
                  {t('project.rules.topic')}
                  <input
                    aria-label={t('project.rules.topic')}
                    required
                    maxLength={120}
                    value={draft.topic}
                    disabled={busy || draft.action !== 'create' || archived}
                    onChange={(e) => storage.remember({ ...draft, topic: e.target.value })}
                  />
                </label>
                <label>
                  {t('project.rules.body')}
                  <textarea
                    aria-label={t('project.rules.body')}
                    required
                    maxLength={16000}
                    disabled={!editable}
                    value={draft.body}
                    onChange={(e) => storage.remember({ ...draft, body: e.target.value })}
                  />
                </label>
              </>
            )}
            {stale && previous && (
              <div className={css.notice} role="status">
                <p>
                  {t('project.context.stale')} · v{previous.version}
                </p>
                <p className={css.body}>{previous.body ?? t('common.withdrawn')}</p>
                {previous.body !== null && editable && (
                  <button
                    type="button"
                    onClick={() =>
                      storage.remember({ ...draft, expectedVersion: previous.version })
                    }
                  >
                    {t('project.context.rebase')}
                  </button>
                )}
              </div>
            )}
            {draft.action !== 'create' && !previous && <RequestStatus error={selected.error} />}
            <footer>
              <button type="button" disabled={busy} onClick={() => start(null)}>
                {t('project.context.discard')}
              </button>
              <button
                type="submit"
                disabled={
                  !editable ||
                  (draft.action === 'create' ? !canCreate : !fresh) ||
                  stale ||
                  (draft.action !== 'create' && previous?.body == null) ||
                  (draft.action !== 'withdraw' &&
                    (!draft.topic.trim() ||
                      !draft.body.trim() ||
                      previous?.body === draft.body.trim()))
                }
              >
                {t(draft.action === 'withdraw' ? 'project.rules.withdraw' : 'project.context.save')}
              </button>
            </footer>
          </form>
        )
      )}
      {!page ? (
        <RequestStatus error={readError} />
      ) : (
        <>
          {readError && <RequestStatus error={readError} />}
          {!page.items.length && <p className={css.hint}>{t('project.context.empty')}</p>}
          {page.items.map((rule) => (
            <details className={css.entry} key={rule.id}>
              <summary>
                <strong>{rule.topic}</strong>
                <small>
                  v{rule.version} ·{' '}
                  {t(rule.body === null ? 'common.withdrawn' : 'project.context.active')}
                </small>
                <ChevronDown size={14} aria-hidden />
              </summary>
              {rule.body !== null && (
                <>
                  <p className={css.body}>{rule.body}</p>
                  <div className={css.actions}>
                    {!archived && (
                      <button
                        type="button"
                        disabled={editing || briefEditing || !!readError}
                        onClick={() =>
                          start({
                            action: 'revise',
                            ruleId: rule.id,
                            expectedVersion: rule.version,
                            topic: rule.topic,
                            body: rule.body!,
                          })
                        }
                      >
                        {t('project.context.edit')}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={editing || briefEditing || !!readError}
                      onClick={() =>
                        start({
                          action: 'withdraw',
                          ruleId: rule.id,
                          expectedVersion: rule.version,
                          topic: rule.topic,
                          body: '',
                        })
                      }
                    >
                      {t('project.rules.withdraw')}
                    </button>
                  </div>
                </>
              )}
            </details>
          ))}
          {page.next && (
            <button disabled={!fresh || loadingMore} onClick={() => void more()}>
              {t('common.loadMore')}
            </button>
          )}
        </>
      )}
    </section>
  )
}
