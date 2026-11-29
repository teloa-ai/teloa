import { useEffect, useLayoutEffect, useState } from 'react'
import type { TeamApplicationEntry } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { applicationInstallationLink } from '../applications/installation-link.ts'
import { useI18n } from '../i18n/provider.tsx'
import { observeWorkbench } from '../feeds/shared-events.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { followMarketLink } from '../market-categories/directory-navigation.ts'
import directory from '../MarketModuleDirectory.module.css'
import list from '../MarketUnifiedList.module.css'

export function InstalledApplications({
  owner,
  filters,
  change,
  maintenance,
  open,
  restoreListFocus,
}: {
  owner: DirectoryOwner
  filters: URLSearchParams
  change: (value: Record<string, string | null>) => void
  maintenance: () => void
  open: (target: string) => void
  restoreListFocus: () => void
}) {
  const { t } = useI18n()
  const query = filters.get('q') ?? '',
    after = filters.get('applicationAfter')
  const [revision, refresh] = useState(0)
  useEffect(() => {
    const reload = () => refresh((n) => n + 1)
    const feed = observeWorkbench(owner, {
      snapshot: reload,
      refresh: reload,
      clear: reload,
      notice: (event) => {
        if (
          event.type === 'reset' ||
          (event.type === 'change' && event.change.kind === 'workChanged')
        )
          reload()
      },
    })
    feed.watch([])
    return () => feed.close()
  }, [owner])
  const params = new URLSearchParams({ q: query })
  if (after) params.set('after', after)
  const read = useBusinessRead<{ items: TeamApplicationEntry[]; next: string | null }>(
    '/api/team-applications?' + params,
    revision,
    true,
  )
  useLayoutEffect(() => {
    if (read.data) restoreListFocus()
  }, [read.data, restoreListFocus])
  return (
    <section className={directory.panel} aria-label={t('market.apps.installed.modules')}>
      <div className={directory.toolbar}>
        <label className={directory.search}>
          <span className={directory.searchLabel}>{t('market.apps.installed.search')}</span>
          <input
            value={query}
            maxLength={240}
            placeholder={t('market.apps.installed.searchHint')}
            onChange={(e) => change({ q: e.target.value, applicationAfter: null })}
          />
        </label>
        <button type="button" onClick={() => refresh((n) => n + 1)}>
          {t('market.apps.installed.refresh')}
        </button>
      </div>
      {!read.data ? (
        <RequestStatus error={read.error} />
      ) : read.data.items.length ? (
        <ul className={list.rows}>
          {read.data.items.map((app) => {
            const target = applicationInstallationLink(app.teamId, app, filters)
            return (
              <li key={app.id} className={list.row}>
                <a
                  className={list.rowButton}
                  href={target}
                  data-market-target={target}
                  onClick={(e) => followMarketLink(e, () => open(target))}
                >
                  <span className={list.rowMain}>
                    <strong className={list.rowTitle}>{app.title}</strong>
                    <span className={list.rowFacts}>
                      {app.teamName} · {app.version} · {app.transport.toUpperCase()}
                    </span>
                  </span>
                </a>
              </li>
            )
          })}
        </ul>
      ) : (
        <p>{t('market.apps.installed.empty')}</p>
      )}
      {(after || read.data?.next) && (
        <div className={directory.toolbar}>
          {after && (
            <button type="button" onClick={() => change({ applicationAfter: null })}>
              {t('market.plugin.install.action.back')}
            </button>
          )}
          {read.data?.next && (
            <button type="button" onClick={() => change({ applicationAfter: read.data!.next })}>
              {t('resourceDraft.next')}
            </button>
          )}
        </div>
      )}
      <section className={directory.remote} aria-label={t('market.apps.installed.connections')}>
        <button type="button" onClick={maintenance}>
          {t('market.apps.managePlugins')}
        </button>
      </section>
    </section>
  )
}
