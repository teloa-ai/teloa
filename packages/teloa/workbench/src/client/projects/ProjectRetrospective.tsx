import { useState } from 'react'
import {
  adoptProjectRetrospective,
  projectRetrospectiveReceipt,
  retrospectiveAdoptionReceipt,
  submitProjectRetrospective,
  type ProjectDetail,
  type ProjectRetrospective,
  type RetrospectiveAdoption,
  type RetrospectiveSection,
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
  scope,
  revision,
  refresh,
}: {
  project: string
  id: string
  scope: string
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
      <RetrospectiveAdoptions
        key={item.id}
        item={item}
        scope={scope}
        revision={revision}
        refresh={refresh}
      />
    </section>
  )
}

function RetrospectiveAdoptions({
  item,
  scope,
  revision,
  refresh,
}: {
  item: ProjectRetrospective
  scope: string
  revision: number
  refresh: () => void
}) {
  const { t } = useI18n()
  const path = collection(item.projectId) + '/' + encodeURIComponent(item.id) + '/adoptions'
  const project = useBusinessRead<ProjectDetail>('/api/projects/' + item.projectId, revision, true)
  const saved = useBusinessRead<RetrospectiveAdoption[]>(path, revision, true)
  const [section, setSection] = useState<RetrospectiveSection>('nextTime')
  const [destination, setDestination] = useState('')
  const [title, setTitle] = useState('')
  const members = project.data?.id === item.projectId ? project.data.members : []
  const teams = new Map(members.filter((m) => !m.teamArchived).map((m) => [m.teamId, m.teamName]))
  const choices = [
    ...[...teams].map(([id, name]) => ({
      id,
      name,
      kind: 'team' as const,
    })),
    ...members
      .filter((m) => m.canReceiveWork)
      .map((m) => ({
        id: m.id,
        name: m.name + ' · ' + m.teamName,
        kind: 'employee' as const,
      })),
  ]
  const choice = choices.find((c) => c.kind + ':' + c.id === destination)
  const writable =
    'revision' in project &&
    project.revision === revision &&
    'revision' in saved &&
    saved.revision === revision &&
    !!saved.data &&
    project.data?.id === item.projectId &&
    project.data.state === 'completed'
  const available = (kind: 'team' | 'employee', id: string, field: RetrospectiveSection) =>
    !saved.data?.some(
      (a) => a.destination.kind === kind && a.destination.id === id && a.section === field,
    )
  const { book, pending, busy, error, missing, check, send } = useProjectCommand({
    key: 'teloa:retrospective-adoption:' + scope + ':' + item.id,
    schema: adoptProjectRetrospective,
    receiptSchema: retrospectiveAdoptionReceipt,
    path,
    operation: (input) => ({
      kind: 'adopt-retrospective',
      projectId: item.projectId,
      retrospectiveId: item.id,
      ...input,
    }),
    matches: (receipt, input) =>
      receipt.id === item.projectId &&
      receipt.retrospectiveId === item.id &&
      receipt.version === item.version &&
      receipt.adoption.section === input.section &&
      receipt.adoption.title === input.title &&
      receipt.adoption.destination.kind === input.destination.kind &&
      receipt.adoption.destination.id === input.destination.id,
    onSaved: () => {
      setTitle('')
      setDestination('')
    },
    refresh,
  })
  const canResend =
    writable &&
    pending &&
    choices.some(
      (c) =>
        c.id === pending.destination.id &&
        c.kind === pending.destination.kind &&
        available(c.kind, c.id, pending.section),
    )
  const canSubmit =
    !book.pending &&
    writable &&
    !busy &&
    choice &&
    title.trim() &&
    available(choice.kind, choice.id, section)
  return (
    <div className={css.form}>
      {saved.data?.length ? (
        <ul>
          {saved.data.map((a) => (
            <li key={a.id}>
              {t('project.retrospective.' + a.section)} · {a.title} ·{' '}
              {choices.find((c) => c.kind === a.destination.kind && c.id === a.destination.id)
                ?.name ?? t('project.retrospective.' + a.destination.kind)}
            </li>
          ))}
        </ul>
      ) : null}
      {(project.error || saved.error) && (
        <RequestStatus error={project.error || saved.error} retry={refresh} />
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
      {!book.pending && project.data?.state === 'completed' && choices.length > 0 && (
        <form
          className={css.form}
          onSubmit={(e) => {
            e.preventDefault()
            if (!canSubmit || !choice) return
            const input = adoptProjectRetrospective.safeParse({
              requestId: crypto.randomUUID(),
              section,
              title,
              destination: { kind: choice.kind, id: choice.id },
            })
            if (input.success) void send(input.data)
          }}
        >
          <label>
            {t('project.retrospective.section')}
            <select
              value={section}
              onChange={(e) => setSection(e.target.value as RetrospectiveSection)}
            >
              {fields.map((field) => (
                <option value={field} key={field}>
                  {t('project.retrospective.' + field)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('project.retrospective.destination')}
            <select required value={destination} onChange={(e) => setDestination(e.target.value)}>
              <option value="">{t('project.retrospective.destination')}</option>
              {choices.map((c) => {
                const value = c.kind + ':' + c.id
                return (
                  <option value={value} key={value} disabled={!available(c.kind, c.id, section)}>
                    {t('project.retrospective.' + c.kind)} · {c.name}
                  </option>
                )
              })}
            </select>
          </label>
          <label>
            {t('project.retrospective.adoptionTitle')}
            <input
              required
              maxLength={240}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <button type="submit" disabled={!canSubmit}>
            {t('project.retrospective.adopt')}
          </button>
        </form>
      )}
    </div>
  )
}
