import { useLayoutEffect } from 'react'
import type { TeamApplicationEntry } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { applicationInstallationLink } from '../applications/installation-link.ts'
import { useI18n } from '../i18n/provider.tsx'
import { useInstallationChanges } from './use-installation-changes.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { MarketCardGrid, MarketEntryCard } from '../MarketDirectoryLayout.tsx'
import { RefreshCw, Search } from 'lucide-react'
import directory from '../MarketModuleDirectory.module.css'
import list from '../MarketUnifiedList.module.css'

export function InstalledApplications({
  owner,
  filters,
  change,
  open,
  restoreListFocus,
}: {
  owner: DirectoryOwner
  filters: URLSearchParams
  change: (value: Record<string, string | null>) => void
  open: (target: string) => void
  restoreListFocus: () => void
}) {
  const { t } = useI18n()
  const query = filters.get('q') ?? '',
    after = filters.get('applicationAfter')
  const { revision, refresh } = useInstallationChanges(owner)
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
        <label className={directory.search} data-teloa-field-shell>
          <Search size={16} aria-hidden />
          <span className={directory.searchLabel}>{t('market.apps.installed.search')}</span>
          <input
            value={query}
            maxLength={240}
            placeholder={t('market.apps.installed.searchHint')}
            onChange={(e) => change({ q: e.target.value, applicationAfter: null })}
          />
        </label>
        <button type="button" onClick={refresh}>
          <RefreshCw size={15} aria-hidden />
          {t('market.apps.installed.refresh')}
        </button>
      </div>
      {!read.data ? (
        <RequestStatus error={read.error} />
      ) : read.data.items.length ? (
        <MarketCardGrid>
          {read.data.items.map((app) => (
            <MarketEntryCard
              key={app.teamId + '/' + app.id}
              kind="apps"
              link
              target={applicationInstallationLink(app.teamId, app, filters)}
              title={app.title}
              credit={app.teamName + ' · ' + app.version + ' · ' + app.transport.toUpperCase()}
              open={open}
            />
          ))}
        </MarketCardGrid>
      ) : (
        <p role="status" className={list.empty}>
          {t('market.apps.installed.empty')}
        </p>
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
    </section>
  )
}
