import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, PackageOpen, Puzzle, RefreshCw } from 'lucide-react'
import { teamExtensionPage, type TeamExtensionDetail, type TeamDetail } from '@teloa/protocol'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useMarketNavigation } from '../market-categories/directory-navigation.ts'
import { useRouteQuery } from '../route-query.ts'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { observeWorkbench } from '../feeds/shared-events.ts'
import { extensionRuntimeLabel, RuntimeExtensionDetail } from './RuntimeExtensionDetail.tsx'
import css from './RealSkillInstallations.module.css'

export function extensionSettings(team?: string, id?: string) {
  const query = new URLSearchParams({ section: 'extensions' })
  if (team && id) {
    query.set('extensionOwner', team)
    query.set('extension', id)
  }
  return '#settings?' + query
}
export function MarketPluginInstallations({
  page,
  owner,
  browse = '#market?type=plugin',
}: {
  page: 'settings' | 'market'
  owner: DirectoryOwner
  browse?: string
}) {
  const { t } = useI18n(),
    route = useRouteQuery(page)
  const filter = route.get('extensionTeam'),
    selected = route.get('extension'),
    team = route.get('extensionOwner'),
    after = route.get('extensionAfter')
  const [revision, refresh] = useState(0)
  const completedRead = useRef<number>()
  useEffect(() => {
    const changed = () => refresh((n) => n + 1)
    const feed = observeWorkbench(owner, {
      snapshot: changed,
      refresh: () => {
        // Foreground checks and polling can share a read. Confirmed changes still invalidate it.
        const completed = completedRead.current
        refresh((n) => (n === completed ? n + 1 : n))
      },
      clear: changed,
      notice: (n) => {
        if (
          n.type === 'reset' ||
          (n.type === 'change' &&
            (n.change.kind === 'nodeAvailabilityChanged' ||
              (n.change.kind === 'teamExtensionChanged' &&
                (!selected || (n.change.resourceId === selected && n.change.teamId === team)))))
        )
          changed()
      },
    })
    return () => feed.close()
  }, [owner, selected, team])
  function link(values: Record<string, string | null>) {
    const next = new URLSearchParams(route)
    for (const [key, value] of Object.entries(values))
      if (value) next.set(key, value)
      else next.delete(key)
    return '#' + page + '?' + next
  }
  const query = new URLSearchParams()
  if (filter) query.set('team', filter)
  if (after) query.set('after', after)
  const directory = useBusinessRead(
    selected ? null : '/api/extensions?' + query,
    revision,
    true,
    teamExtensionPage,
  )
  const pageMatches = directory.data?.teamId === filter && directory.data.after === after
  const installations = pageMatches ? directory.data : undefined
  const teams = useBusinessRead<{ teams: Pick<TeamDetail, 'id' | 'name' | 'isExample'>[] }>(
    selected ? null : '/api/teams',
    revision,
    true,
  )
  const detail = useBusinessRead<TeamExtensionDetail>(
    selected && team
      ? '/api/teams/' + encodeURIComponent(team) + '/extensions/' + encodeURIComponent(selected)
      : null,
    revision,
    true,
  )
  const reads = selected ? [detail] : [directory, teams]
  const settled = reads.every((read) => 'revision' in read && read.revision === revision)
  useLayoutEffect(() => {
    completedRead.current = settled ? revision : undefined
  }, [settled, revision])
  const listLink = link({ extension: null, extensionOwner: null })
  const navigation = useMarketNavigation(owner.sessionId, listLink, !selected, 'extensionReturn')
  const controls = (
    <div className={css.buttons}>
      {selected && (
        <ToolbarIconButton
          label={t('market.plugin.install.action.back')}
          icon={ArrowLeft}
          data-market-detail-back
          onClick={navigation.back}
        />
      )}
      <ToolbarIconButton
        label={t('market.plugin.install.action.refresh')}
        icon={RefreshCw}
        onClick={() => refresh((n) => n + 1)}
      />
    </div>
  )
  return (
    <section
      ref={navigation.page}
      className={css.page + ' ' + css.embeddedPage}
      aria-label={t('extension.team.title')}
    >
      <header className={css.directoryHeader}>
        {page === 'settings' ? (
          <h2>{t('extension.team.title')}</h2>
        ) : !after && !installations?.next && installations?.items.length ? (
          <span>{t('market.installation.count', { count: installations.items.length })}</span>
        ) : null}
        {controls}
      </header>
      {selected ? (
        detail.data && detail.data.id === selected && detail.data.team?.id === team ? (
          <RuntimeExtensionDetail
            key={owner.sessionId + team + selected + detail.data.versionId}
            item={detail.data}
            current={detail.revision === revision}
            session={owner.sessionId + ':' + owner.workspace.id}
            reload={() => refresh((n) => n + 1)}
            manage={
              page === 'market' ? extensionSettings(detail.data.team.id, detail.data.id) : undefined
            }
          />
        ) : (
          <RequestStatus
            error={
              detail.data
                ? 'invalid_business_response'
                : team
                  ? detail.error
                  : 'team_extension_missing'
            }
            retry={() => refresh((n) => n + 1)}
          />
        )
      ) : (
        <div className={css.content}>
          {(filter || !!installations?.items.length) && (
            <div className={css.filters}>
              <label>
                {t('material.chooseTeam')}{' '}
                <select
                  aria-label={t('material.chooseTeam')}
                  value={filter ?? ''}
                  onChange={(e) => {
                    location.hash = link({
                      extensionTeam: e.target.value || null,
                      extensionAfter: null,
                    })
                  }}
                >
                  <option value="">{t('market.apps.all')}</option>
                  {teams.data?.teams
                    .filter((x) => !x.isExample)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          )}
          {teams.error && <RequestStatus error={teams.error} />}
          {!installations ? (
            <RequestStatus
              error={
                directory.error ??
                (directory.data ? t('task.directory.responseMismatch') : undefined)
              }
              retry={() => refresh((n) => n + 1)}
            />
          ) : installations.items.length ? (
            <div className={css.list}>
              {installations.items.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  data-market-target={link({ extensionOwner: item.team.id, extension: item.id })}
                  onClick={(event) => navigation.open(event.currentTarget.dataset.marketTarget!)}
                >
                  <span className={css.resourceIdentity}>
                    <span className={css.rowIcon}>
                      <Puzzle size={16} aria-hidden />
                    </span>
                    <span>
                      <strong>{item.version.title}</strong>
                      <small>
                        {item.team.name} · {item.artifact.name} · {item.artifact.version}
                      </small>
                    </span>
                  </span>
                  <span className={css.installationStatus}>
                    {t(
                      extensionRuntimeLabel[
                        'revision' in directory && directory.revision === revision
                          ? item.runtime
                          : 'unverified'
                      ],
                    )}
                  </span>
                  <ChevronRight size={16} aria-hidden />
                </button>
              ))}
            </div>
          ) : (
            <div className={css.empty}>
              <PackageOpen size={32} aria-hidden />
              <h2>{t('extension.team.empty')}</h2>
              <button
                type="button"
                className={css.browseAction}
                onClick={() => {
                  location.hash = browse
                }}
              >
                {t('market.installation.browse')}
              </button>
            </div>
          )}
          {(after || installations?.next) && (
            <div className={css.buttons}>
              {after && (
                <a href={link({ extensionAfter: null })}>
                  {t('market.plugin.install.action.back')}
                </a>
              )}
              {installations?.next && (
                <a href={link({ extensionAfter: installations.next })}>{t('resourceDraft.next')}</a>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
