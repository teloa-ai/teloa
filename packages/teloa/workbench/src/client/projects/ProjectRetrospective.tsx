import { useState } from 'react'
import {
  projectRetrospectiveReceipt,
  submitProjectRetrospective,
  type ProjectDetail,
  type ProjectRetrospective,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import { useProjectCommand } from './project-command.ts'
import css from './ProjectWorkspace.module.css'

const blank = { wentWell: '', rework: '', nextTime: '' }
const fields = Object.keys(blank) as (keyof typeof blank)[]
const reviewLink = (id: string) => '#attention?' + new URLSearchParams({ item: id })
const collection = (project: string) =>
  '/api/projects/' + encodeURIComponent(project) + '/retrospectives'

export function ProjectRetrospectives({
  project,
  ownerId,
  scope,
  revision,
  refresh,
}: {
  project: ProjectDetail
  ownerId: string
  scope: string
  revision: number
  refresh: () => void
}) {
  const { t, number } = useI18n()
  const path = collection(project.id)
  const list = useDirectoryPages<Omit<ProjectRetrospective, 'content'>>(path, revision, {
    preserveVisibleRange: true,
    cursorParameter: 'before',
  })
  const [draft, setDraft] = useState(blank)
  const [base, setBase] = useState<{ expectedRevision: number; baseVersion: number } | null>(null)
  const latest = list.page?.items[0]?.version ?? 0
  const writable = project.state === 'completed' && project.leaderId === null && list.fresh
  const current = { expectedRevision: project.revision, baseVersion: latest }
  const stale =
    base !== null &&
    (base.expectedRevision !== current.expectedRevision || base.baseVersion !== current.baseVersion)
  const { book, pending, busy, error, missing, check, send } = useProjectCommand({
    key: 'teloa:project-retrospective:' + scope + ':' + project.id,
    schema: submitProjectRetrospective,
    receiptSchema: projectRetrospectiveReceipt,
    path,
    operation: (input) => ({
      kind: 'submit-retrospective',
      projectId: project.id,
      actor: { kind: 'owner', id: ownerId },
      ...input,
    }),
    matches: (receipt, input) =>
      receipt.id === project.id &&
      receipt.revision === input.expectedRevision &&
      receipt.version === input.baseVersion + 1,
    onSaved: () => {
      setBase(null)
      setDraft(blank)
    },
    refresh,
  })
  const canResend =
    writable && pending?.expectedRevision === project.revision && pending.baseVersion === latest
  if (project.state !== 'completed' && !list.page?.items.length && !book.pending && !list.error)
    return null
  return (
    <section className={css.relationSection} aria-label={t('project.retrospective.title')}>
      <header>
        <h3>{t('project.retrospective.title')}</h3>
      </header>
      {list.error && <RequestStatus error={list.error} retry={refresh} />}
      <ul>
        {list.page?.items.map((item) => (
          <li key={item.id}>
            <a href={reviewLink(item.id)}>
              {t('project.retrospective.title')} · v{number(item.version)}
            </a>
          </li>
        ))}
      </ul>
      {list.page?.next && (
        <button
          type="button"
          disabled={!list.fresh || list.loadingMore}
          onClick={() => void list.more()}
        >
          {t('common.loadMore')}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {book.storageError && <p role="alert">{t(book.storageError)}</p>}
      {book.pending === 'damaged' && <p role="alert">{t('error.browserRecoveryStorage')}</p>}
      {pending && (
        <button type="button" disabled={busy} onClick={() => void check()}>
          {t('project.context.check')}
        </button>
      )}
      {missing && canResend && (
        <button type="button" disabled={busy} onClick={() => void send()}>
          {t('project.task.resend')}
        </button>
      )}
      {((missing && !canResend) || book.pending === 'damaged') && (
        <button type="button" disabled={busy} onClick={() => book.remember(null)}>
          {t('recovery.discard')}
        </button>
      )}
      {writable && !book.pending && !base && (
        <button type="button" onClick={() => setBase(current)}>
          {t('project.retrospective.submit')}
        </button>
      )}
      {base && !book.pending && (
        <form
          className={css.form}
          onSubmit={(event) => {
            event.preventDefault()
            if (!writable || stale) return
            const input = submitProjectRetrospective.safeParse({
              ...draft,
              requestId: crypto.randomUUID(),
              ...base,
            })
            if (input.success) void send(input.data)
          }}
        >
          {fields.map((field) => (
            <label key={field}>
              {t('project.retrospective.' + field)}
              <textarea
                required
                rows={3}
                maxLength={8000}
                value={draft[field]}
                onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}
              />
            </label>
          ))}
          {stale && (
            <div role="status">
              <p>{t('error.conflict')}</p>
              <button type="button" disabled={!writable} onClick={() => setBase(current)}>
                {t('project.context.rebase')}
              </button>
            </div>
          )}
          <button
            type="submit"
            disabled={!writable || stale || busy || fields.some((field) => !draft[field].trim())}
          >
            {t('project.retrospective.submit')}
          </button>
        </form>
      )}
    </section>
  )
}

export function ProjectRetrospectiveReview({
  project,
  id,
  revision,
  refresh,
}: {
  project: string
  id: string
  revision: number
  refresh: () => void
}) {
  const { t, number } = useI18n()
  const read = useBusinessRead<ProjectRetrospective>(
    collection(project) + '/' + encodeURIComponent(id),
    revision,
    true,
  )
  const item = read.data
  if (item?.id !== id || item.projectId !== project)
    return <RequestStatus error={read.error} retry={refresh} />
  return (
    <section
      aria-label={t('project.retrospective.title')}
      className={css.form}
      data-project-retrospective={item.id}
    >
      <header>
        <strong>
          {t('project.retrospective.title')} · v{number(item.version)}
        </strong>
      </header>
      {fields.map((field) => (
        <fieldset key={field}>
          <legend>{t('project.retrospective.' + field)}</legend>
          <p style={{ whiteSpace: 'pre-wrap' }}>{item.content[field]}</p>
        </fieldset>
      ))}
    </section>
  )
}
