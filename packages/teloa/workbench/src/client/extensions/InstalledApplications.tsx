import { useLayoutEffect, useState } from 'react'
import type { TeamApplicationEntry } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { applicationInstallationLink } from '../applications/installation-link.ts'
import { useI18n } from '../i18n/provider.tsx'
import { followMarketLink } from '../market-categories/directory-navigation.ts'
import directory from '../MarketModuleDirectory.module.css'
import list from '../MarketUnifiedList.module.css'

export function InstalledApplications({
  filters,
  change,
  maintenance,
  open,
  restoreListFocus,
}: {
  filters: URLSearchParams
  change: (value: Record<string, string | null>) => void
  maintenance: () => void
  open: (target: string) => void
  restoreListFocus: () => void
}) {
  const { t, locale } = useI18n()
  const c = (zh: string, en: string) => (locale.startsWith('zh') ? zh : en)
  const query = filters.get('q') ?? '',
    after = filters.get('applicationAfter')
  const [revision, refresh] = useState(0)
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
    <section className={directory.panel} aria-label={c('应用模块', 'Application modules')}>
      <div className={directory.toolbar}>
        <label className={directory.search}>
          <span className={directory.searchLabel}>{c('搜索模块', 'Search modules')}</span>
          <input
            value={query}
            maxLength={240}
            placeholder={c('名称、版本或来源', 'Name, version or source')}
            onChange={(e) => change({ q: e.target.value, applicationAfter: null })}
          />
        </label>
        <button type="button" onClick={() => refresh((n) => n + 1)}>
          {c('刷新安装记录', 'Refresh installations')}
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
        <p>{c('没有匹配的安装记录。', 'No matching installations.')}</p>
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
      <section
        className={directory.remote}
        aria-label={c('现有连接与原生安装', 'Existing connections and native installations')}
      >
        <button type="button" onClick={maintenance}>
          {t('market.apps.managePlugins')}
        </button>
      </section>
    </section>
  )
}
