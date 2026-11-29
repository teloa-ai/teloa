import { PackageOpen, RefreshCw, Search } from 'lucide-react'
import { useLayoutEffect } from 'react'
import type { TeamSkillInstallation } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import { useRouteQuery } from '../route-query.ts'
import css from './RealSkillInstallations.module.css'

export function RealSkillInstallations({
  open,
  browse,
  revision,
  refresh,
  restoreListFocus,
}: {
  open: (row: TeamSkillInstallation) => void
  browse: string
  revision: number
  refresh: () => void
  restoreListFocus: () => void
}) {
  const { t } = useI18n(),
    route = useRouteQuery('market')
  const query = route.get('skillSearch') ?? '',
    status = route.get('skillStatus') ?? 'all',
    after = route.get('skillAfter')
  const filters = new URLSearchParams({ q: query, status })
  if (after) filters.set('after', after)
  const read = useBusinessRead<{ items: TeamSkillInstallation[]; next: string | null }>(
    '/api/skill-installations?' + filters,
    revision,
    true,
  )
  useLayoutEffect(() => {
    if (read.data) restoreListFocus()
  }, [read.data, restoreListFocus])
  function change(name: string, value: string | null, replace = false) {
    const next = new URLSearchParams(route)
    if (name !== 'skillAfter') next.delete('skillAfter')
    if (value) next.set(name, value)
    else next.delete(name)
    const hash = '#market?' + next
    if (replace) {
      history.replaceState(history.state, '', hash)
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    } else location.hash = hash
  }
  return (
    <section className={css.page + ' ' + css.embeddedPage} aria-label={t('composition.row.skill')}>
      <header className={css.directoryHeader}>
        <div className={css.buttons}>
          <ToolbarIconButton
            label={t('market.skill.list.refresh')}
            icon={RefreshCw}
            onClick={refresh}
          />
        </div>
      </header>
      <div className={css.content}>
        <div className={css.filters}>
          <label data-teloa-field-shell className={css.search}>
            <Search size={16} aria-hidden />
            <input
              aria-label={t('market.skill.search.aria')}
              placeholder={t('market.skill.search.placeholder')}
              maxLength={240}
              value={query}
              onChange={(e) => change('skillSearch', e.target.value, true)}
            />
          </label>
          <select
            aria-label={t('market.skill.status.aria')}
            value={status}
            onChange={(e) => change('skillStatus', e.target.value)}
          >
            <option value="all">{t('common.allStatus')}</option>
            <option value="installed">{t('market.skill.state.installed')}</option>
            <option value="preparing">{t('market.skill.state.review')}</option>
          </select>
        </div>
        {!read.data ? (
          <RequestStatus error={read.error} />
        ) : read.data.items.length ? (
          <div className={css.list}>
            {read.data.items.map((row) => (
              <button
                type="button"
                key={row.id}
                data-market-target={row.id}
                onClick={() => open(row)}
              >
                <span>
                  <strong>{row.title}</strong>
                  <small>
                    {row.teamName} · {row.key} · {row.version}
                  </small>
                </span>
                <span className={css.installationStatus}>
                  <span className={row.state === 'ready' ? css.good : css.warn}>
                    {t(
                      row.state === 'ready'
                        ? 'extension.skill.contentReady'
                        : row.state === 'directory-required'
                          ? 'extension.skill.needsDirectory'
                          : row.state === 'program-staged'
                            ? 'program.fileRegistered'
                            : 'extension.skill.needsProgram',
                    )}
                  </span>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className={css.empty}>
            <PackageOpen size={32} aria-hidden />
            <h2>
              {t(
                query || status !== 'all'
                  ? 'market.skill.empty.filtered'
                  : 'market.skill.empty.none',
              )}
            </h2>
            <a className={css.browseAction} href={browse}>
              {t('market.installation.browse')}
            </a>
          </div>
        )}
        {(after || read.data?.next) && (
          <div className={css.buttons}>
            {after && (
              <button type="button" onClick={() => change('skillAfter', null)}>
                {t('market.plugin.install.action.back')}
              </button>
            )}
            {read.data?.next && (
              <button type="button" onClick={() => change('skillAfter', read.data!.next)}>
                {t('resourceDraft.next')}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
