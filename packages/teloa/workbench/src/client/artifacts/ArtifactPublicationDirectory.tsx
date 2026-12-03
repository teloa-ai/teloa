import { FileClock, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { PublicationPage, PublicationTarget } from '@teloa/protocol'
import { RequestStatus, scopePath, useBusinessRead } from '../business/read.tsx'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { type DirectoryOwner, useWorkChanges } from '../work/directory-data.ts'
import { publicationLink, usePublicationRequests } from './publication-requests.ts'
import { ArtifactPublicationRules } from './ArtifactPublicationRules.tsx'
import { PublicationRecovery } from './PublicationRecovery.tsx'
import { PublishedCopy } from './PublishedCopy.tsx'
import css from './ArtifactPublicationPanel.module.css'

export function ArtifactPublicationDirectory({
  owner,
  employee,
  team,
  selected,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  employee: string | null
  team: string | null
  selected: string | null
  onSessionRefresh: () => void
}) {
  const { t, dateTime } = useI18n()
  const { revision, refresh } = useWorkChanges(owner, null, onSessionRefresh)
  const requests = usePublicationRequests(employee ? undefined : owner)
  const [filters, setFilters] = useState({ target: '', state: '', source: '', kind: '' })
  const [pages, setPages] = useState<string[]>([])
  const base = '/api/publications'
  const targeted = useBusinessRead<{ items: (PublicationTarget & { name: string })[] }>(
    employee ? null : base + '/targets',
    revision,
  )
  const params = Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== ''))
  const list = useBusinessRead<PublicationPage>(
    scopePath(base, employee, { ...params, before: pages.at(-1) ?? null }),
    revision,
  )
  const change = (key: keyof typeof filters, value: string) => {
    setFilters((prev) => ({ ...prev, [key]: value }))
    setPages([])
  }
  return (
    <section className={css.panel + ' ' + css.publications} aria-label={t('library.publications')}>
      <header className={css.directoryHeading}>
        <div>
          <h1>{t('library.publications')}</h1>
          <p>{t('artifact.directory.description')}</p>
        </div>
        <button type="button" data-teloa-action="secondary" onClick={refresh}>
          <RefreshCw size={15} aria-hidden="true" />
          {t('artifact.publication.refresh')}
        </button>
      </header>
      <div className={css.fields + ' ' + css.directoryFilters}>
        {!employee && (
          <label>
            {t('artifact.directory.targetScope')}
            <select
              aria-label={t('artifact.directory.targetScope')}
              value={filters.target}
              onChange={(e) => change('target', e.target.value)}
            >
              <option value="">{t('artifact.directory.all')}</option>
              {targeted.data?.items.map((v) => (
                <option key={v.kind + v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {t('artifact.directory.state')}
          <select
            aria-label={t('artifact.directory.state')}
            value={filters.state}
            onChange={(e) => change('state', e.target.value)}
          >
            {['', 'available', 'withdrawn'].map((v) => (
              <option key={v} value={v}>
                {t('artifact.directory.' + (v || 'all'))}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('artifact.directory.source')}
          <select
            aria-label={t('artifact.directory.source')}
            value={filters.source}
            onChange={(e) => change('source', e.target.value)}
          >
            {['', 'artifact', 'record'].map((v) => (
              <option key={v} value={v}>
                {t('artifact.directory.' + (v === 'record' ? 'business-record' : v || 'all'))}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('artifact.publication.kind')}
          <select
            aria-label={t('artifact.publication.kind')}
            value={filters.kind}
            onChange={(e) => change('kind', e.target.value)}
          >
            <option value="">{t('artifact.directory.all')}</option>
            {['team', 'project'].map((v) => (
              <option key={v} value={v}>
                {t('artifact.publication.' + v)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!employee && (
        <ArtifactPublicationRules
          key={owner.workspace.id + ':' + owner.sessionId}
          owner={owner}
          revision={revision}
          refresh={refresh}
          team={team}
          targets={targeted.data?.items ?? []}
        />
      )}
      {Boolean(requests.corrupt) && (
        <details className={css.notice}>
          <summary>{t('artifact.publication.clearCorrupt')}</summary>
          <p>{t('artifact.publication.clearCorruptHint')}</p>
          <button type="button" disabled={!list.data} onClick={requests.clearCorrupt}>
            {t('artifact.publication.confirmClear')}
          </button>
        </details>
      )}
      {!!requests.pending.length && (
        <section className={css.directory}>
          <h3>{t('artifact.directory.pending')}</h3>
          <p>{t('artifact.directory.pendingHint')}</p>
          {requests.pending.map((r) => (
            <article className={css.notice} key={r.command.requestId}>
              {r.kind === 'publish' ? (
                <p>
                  {targeted.data?.items.find((v) => v.id === r.command.target.id)?.name ??
                    t('artifact.publication.' + r.command.target.kind)}{' '}
                  ·{' '}
                  {r.command.source.kind === 'report'
                    ? 'v' + r.command.source.version
                    : t(
                        r.command.source.kind === 'record'
                          ? 'artifact.directory.business-record'
                          : 'artifact.directory.artifact',
                      )}
                </p>
              ) : (
                <p>{t('artifact.directory.withdrawPending')}</p>
              )}
              <PublicationRecovery item={r} requests={requests} onResolved={refresh} />
            </article>
          ))}
        </section>
      )}
      {targeted.error && <RequestStatus error={targeted.error} />}
      {list.data ? (
        <>
          <div className={css.directory}>
            {!list.data.items.length && (
              <div className={css.emptyDirectory} role="status">
                <FileClock size={25} strokeWidth={1.5} aria-hidden="true" />
                <p>{t('artifact.directory.empty')}</p>
              </div>
            )}
            {list.data.items.map((v) => (
              <article className={css.copy} key={v.id}>
                <h3>{v.title}</h3>
                <p>
                  v{v.version} · {v.targetName} · {dateTime(new Date(v.publishedAt))}
                </p>
                {v.withdrawnAt && <p>{t('artifact.publication.withdrawn')}</p>}
                <a href={publicationLink(v.id, employee, team)}>{t('artifact.publication.open')}</a>
              </article>
            ))}
          </div>
          <div className={css.actions}>
            {!!pages.length && (
              <button type="button" onClick={() => setPages((p) => p.slice(0, -1))}>
                {t('library.back')}
              </button>
            )}
            {list.data.next && (
              <button type="button" onClick={() => setPages((p) => [...p, list.data!.next!])}>
                {t('artifact.publication.more')}
              </button>
            )}
          </div>
        </>
      ) : (
        <RequestStatus error={list.error} />
      )}
      {selected && (
        <ContextDrawer
          title={t('artifact.publication.open')}
          close={() => {
            location.hash = publicationLink(undefined, employee, team)
          }}
        >
          <PublishedCopy
            key={selected + '/' + employee}
            id={selected}
            employee={employee}
            owner={owner}
            revision={revision}
            refresh={refresh}
          />
        </ContextDrawer>
      )}
    </section>
  )
}
