import { useState } from 'react'
import {
  decideRecordChange,
  type DecideRecordChange,
  type RecordChangeDetail,
  type RecordChangeReceipt,
  type RecordChangeItem,
} from '@teloa/protocol'
import { useMousePress } from '../use-mouse-press.ts'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useDirectoryPages } from '../work/directory-data.ts'
import { directoryLink } from '../work/directory-route.ts'
import { businessLink, useBusinessFollow } from './route.ts'
import { RequestStatus, useBusinessRead } from './read.tsx'
import css from './BusinessRecordPage.module.css'

export const changeLink = (team: string, change: string) =>
  businessLink(new URLSearchParams(), { team, section: 'data', change })
export function RecordChangeList({
  team,
  task,
  fact,
  revision,
}: {
  team: string
  task?: string
  fact?: string
  revision: number
}) {
  const { t } = useI18n(),
    [history, setHistory] = useState(false),
    [manual, refresh] = useState(0)
  const historyPress = useMousePress()
  const follow = useBusinessFollow()
  const contextual = !!task || !!fact
  const params = new URLSearchParams({ history: contextual ? 'all' : history ? 'yes' : 'pending' })
  if (task) params.set('task', task)
  if (fact) params.set('fact', fact)
  const list = useDirectoryPages<RecordChangeItem>(
    '/api/teams/' + team + '/record-changes?' + params,
    revision + manual,
    { preserveVisibleRange: true, cursorParameter: 'before' },
  )
  if (contextual && !list.error && !list.page?.items.length) return null
  return (
    <section
      data-record-change-list={team}
      className={[css.page, css.detail].join(' ')}
      aria-label={t('business.changes.title')}
    >
      <header className={css.header}>
        <h3>{t('business.changes.title')}</h3>
        <div className={css.actions}>
          {!contextual && (
            <button
              type="button"
              {...historyPress}
              aria-pressed={history}
              onClick={() => setHistory((v) => !v)}
            >
              {t(history ? 'business.changes.pendingList' : 'business.changes.history')}
            </button>
          )}
          <button
            type="button"
            disabled={!list.fresh && !list.error}
            onClick={() => refresh((n) => n + 1)}
          >
            {t('business.changes.refresh')}
          </button>
        </div>
      </header>
      {list.error && <RequestStatus error={list.error} />}
      {list.page?.items.length === 0 && !list.error && <p>{t('business.changes.none')}</p>}
      <div className={css.list}>
        {list.page?.items.map((row) => (
          <button
            type="button"
            key={row.id}
            onClick={() => {
              follow(changeLink(team, row.id))
            }}
          >
            <strong>{row.title}</strong>
            <span>
              {' '}
              · {t(`business.changes.${row.state}`)} · {row.count}
            </span>
          </button>
        ))}
      </div>
      {list.page?.next && (
        <button
          type="button"
          disabled={!list.fresh || list.loadingMore}
          onClick={() => void list.more()}
        >
          {t('plan.directory.more')}
        </button>
      )}
    </section>
  )
}
const format = (value: unknown) =>
  Array.isArray(value)
    ? value.join(', ')
    : value === undefined || value === ''
      ? '—'
      : String(value)

export function BusinessChangeSetPreview({
  team,
  session,
  id,
  revision,
  edition,
  editionLink,
  close,
}: {
  team: string
  session: string
  id: string
  revision: number
  editionLink?: (revision: number) => string
  edition: string | null
  close: () => void
}) {
  const { t } = useI18n(),
    [refresh, reload] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const path = '/api/teams/' + team + '/record-changes/' + id
  const read = useBusinessRead<RecordChangeDetail>(
    path + (edition ? '?revision=' + encodeURIComponent(edition) : ''),
    revision + refresh,
    true,
  )
  const { pending, remember, storageError } = usePendingCommand(
    'teloa:record-change-decision:' + session + ':' + team + ':' + id,
    decideRecordChange,
  )
  const [saved, setSaved] = useState<RecordChangeReceipt>()
  const row = read.data
  async function send(command: DecideRecordChange) {
    if (busy || !remember(command)) return
    setBusy(true)
    setError('')
    try {
      const receipt = await teamRequest<RecordChangeReceipt>(path + '/decisions', 'POST', command)
      setSaved(receipt)
      remember(null)
    } catch (e) {
      if (
        e instanceof TeamRequestError &&
        e.status >= 400 &&
        e.status < 500 &&
        ![408, 429].includes(e.status)
      )
        remember(null)
      setError((e as Error).message)
    } finally {
      setBusy(false)
      reload((n) => n + 1)
    }
  }
  function decide(action: DecideRecordChange['action']) {
    if (row && !pending)
      void send({
        requestId: crypto.randomUUID(),
        action,
        revision: row.revision,
        digest: row.digest,
      })
  }
  const actual =
    saved &&
    row?.revision === saved.revision &&
    (row.state === 'draft' || row.state === 'submitted')
      ? saved.state
      : row?.state
  return (
    <ContextDrawer title={t('business.changes.review')} close={close} canClose={!busy}>
      <section data-record-change={id} className={[css.page, css.detail].join(' ')}>
        {!row || !actual ? (
          <RequestStatus error={read.error} />
        ) : (
          <>
            <h3>{row.title}</h3>
            {row.currentRevision > 1 && (
              <nav aria-label={t('business.changes.review')}>
                {row.revision > 1 && (
                  <a
                    href={
                      editionLink?.(row.revision - 1) ??
                      changeLink(team, id) + '&changeVersion=' + (row.revision - 1)
                    }
                  >
                    v{row.revision - 1}
                  </a>
                )}
                {row.revision < row.currentRevision && (
                  <a
                    href={
                      editionLink?.(row.revision + 1) ??
                      changeLink(team, id) + '&changeVersion=' + (row.revision + 1)
                    }
                  >
                    v{row.revision + 1}
                  </a>
                )}
              </nav>
            )}
            <p role="status">
              {t(`business.changes.${actual}`)} · v{row.revision}
            </p>
            {actual === 'expired' ? (
              <p>{t('business.changes.staleHint')}</p>
            ) : (
              ['draft', 'submitted'].includes(actual) && <p>{t('business.changes.pendingHint')}</p>
            )}
            <a href={directoryLink('tasks', { team, item: row.taskId })}>
              {t('business.tasks.openTask')}
            </a>
            {row.edits.map((line) => (
              <section key={line.recordId} data-change-record={line.recordId}>
                <h3>
                  {line.typeTitle} · {format(line.before.title ?? line.recordId)}
                </h3>
                <h4>{t('business.changes.before')}</h4>
                <a
                  href={businessLink(new URLSearchParams(), {
                    team,
                    section: 'data',
                    record: line.recordId,
                    version: line.recordVersionId,
                    fact: line.factId,
                  })}
                >
                  v{line.version}
                </a>
                <dl>
                  {Object.entries(line.before).map(([key, value]) => (
                    <div key={key}>
                      <dt>{line.labels[key] ?? key}</dt>
                      <dd>{format(value)}</dd>
                    </div>
                  ))}
                </dl>
                <h4>{t('business.changes.after')}</h4>
                <dl>
                  {Object.entries(line.after).map(([key, value]) => (
                    <div key={key}>
                      <dt>{line.labels[key] ?? key}</dt>
                      <dd>{format(value)}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
            {row.results?.map((write) => (
              <a
                key={write.recordId}
                href={businessLink(new URLSearchParams(), {
                  team,
                  section: 'data',
                  record: write.recordId,
                  version: write.recordVersionId,
                  fact: write.factId,
                })}
              >
                {t('business.changes.adopted')} · v{write.version}
              </a>
            ))}
            <div className={css.actions}>
              {actual === 'submitted' && !pending && (
                <button disabled={busy} onClick={() => decide('adopt')}>
                  {t('business.changes.adopt')}
                </button>
              )}
              {(actual === 'submitted' || actual === 'expired') && !pending && (
                <button disabled={busy} onClick={() => decide('reject')}>
                  {t('business.changes.reject')}
                </button>
              )}
            </div>
          </>
        )}
        {pending === 'damaged' ? (
          <button onClick={() => remember(null)}>{t('recovery.discard')}</button>
        ) : (
          pending && (
            <>
              <p role="status">
                {t(busy ? 'business.records.saving' : 'business.records.unknown')}
              </p>
              <button disabled={busy} onClick={() => void send(pending)}>
                {t('business.records.retrySave')}
              </button>
            </>
          )
        )}
        {(error || storageError) && <p role="alert">{error || t(storageError)}</p>}
      </section>
    </ContextDrawer>
  )
}
