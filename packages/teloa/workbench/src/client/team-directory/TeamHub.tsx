import { DirectoryMoreButton } from '../work/DirectoryMoreButton.tsx'
import clsx from 'clsx'
import { Globe2, Plus, Store, Users } from 'lucide-react'
import type { DirectoryTeamCard, DirectoryEmployeeCard } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { setWorkbenchHash, useRouteQuery } from '../route-query.ts'
import {
  useDirectoryPages,
  useDirectorySearch,
  useWorkChanges,
  type DirectoryOwner,
} from '../work/directory-data.ts'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { EmployeeAvatar } from '../EmployeeAvatar.tsx'
import { EmployeeCreateEntry } from '../employees/EmployeeCreateEntry.tsx'
import {
  EmployeeRows,
  openRoster,
  readRosterSort,
  readRosterStatus,
  RosterOrder,
  RosterFilter,
} from './EmployeeRoster.tsx'
import { authoringLink } from '../resource-drafts/links.ts'
import { BusinessTeamOrganization } from './BusinessTeamOrganization.tsx'
import css from './BusinessHome.module.css'
import staff from './TeamStaff.module.css'
import base from '../work/TaskPage.module.css'

function openTeam(id: string, section?: string) {
  location.hash = 'business?' + new URLSearchParams({ team: id, ...(section ? { section } : {}) })
}
function TeamCard({ card, tone }: { card: DirectoryTeamCard; tone: number }) {
  const { t, number } = useI18n()
  return (
    <article className={css.spaceCard} data-directory-team={card.id}>
      <button type="button" className={css.spaceOpen} onClick={() => openTeam(card.id)}>
        <span className={clsx(css.spaceTile, !card.isGeneral && css['tile' + tone])} aria-hidden>
          {Array.from(card.name.trim())[0]}
        </span>
        <span className={css.spaceText}>
          <span className={css.spaceName}>{card.name}</span>
          <span className={css.spaceSituation}>
            {t('teamDirectory.situation', {
              sources: number(card.sources),
              staff: number(card.employeeCount),
            })}
          </span>
        </span>
        <span className={css.spaceWork}>
          {card.archived
            ? t('teamWork.archived')
            : card.activeWork
              ? t('business.home.working', { count: number(card.activeWork) })
              : t('business.home.quiet')}
        </span>
        {(card.isExample || card.isGeneral) && (
          <span className={css.defaultBadge}>
            {t(card.isExample ? 'example.label' : 'teamDirectory.defaultTeam')}
          </span>
        )}
      </button>
      {card.plans > 0 && (
        <div className={css.spaceComposition}>
          <button
            type="button"
            className={css.compositionPart}
            onClick={() => {
              location.hash = 'plans?' + new URLSearchParams({ team: card.id })
            }}
          >
            {t('teamDirectory.plans', { count: number(card.plans) })}
          </button>
        </div>
      )}
      <div className={css.spaceFoot}>
        {card.employeeCount > 0 && (
          <span className={css.staffRow}>
            {card.employees.map((person) => (
              <span key={person.id} className={css.staffAvatar} title={person.name}>
                <EmployeeAvatar avatarKey={person.avatarKey ?? undefined} size="sm" />
              </span>
            ))}
            {card.employeeCount > card.employees.length && (
              <span className={css.staffMore}>
                {t('business.home.staffMore', {
                  count: number(card.employeeCount - card.employees.length),
                })}
              </span>
            )}
          </span>
        )}
        {card.attention > 0 && (
          <span className={css.needPill}>
            {t('business.home.waiting', { count: number(card.attention) })}
          </span>
        )}
        <span className={css.grow} />
        <button
          type="button"
          className={css.staffLink}
          data-team-staff={card.id}
          aria-label={t('business.home.staff') + ' · ' + card.name}
          title={t('business.home.staff')}
          onClick={() => openRoster(card.id)}
        >
          <Users size={16} aria-hidden />
        </button>
        {card.hasSourceDefinition && !card.isExample && !card.archived && (
          <button
            type="button"
            className={css.staffLink}
            aria-label={
              t('business.home.connect', { noun: t('business.source.noun') }) + ' · ' + card.name
            }
            title={t('business.home.connect', { noun: t('business.source.noun') })}
            onClick={() => openTeam(card.id, 'sources')}
          >
            <Plus size={16} aria-hidden />
          </button>
        )}
      </div>
    </article>
  )
}
export default function TeamHub({
  owner,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  onSessionRefresh: () => void
}) {
  const { locale, t } = useI18n(),
    route = useRouteQuery('teams')
  const view = route.get('view') === 'employees' ? 'employees' : 'teams',
    state = route.get('state') === 'archived' ? 'archived' : 'active',
    q = route.get('q') ?? '',
    team = route.get('team'),
    status = readRosterStatus(route),
    sort = readRosterSort(route)
  const applied = useDirectorySearch(q)
  const { revision, refresh } = useWorkChanges(owner, null, onSessionRefresh)
  const path =
    '/api/work/team-directory?' +
    new URLSearchParams({
      view,
      state,
      q: applied,
      ...(view === 'employees' ? { status, sort, locale } : {}),
      ...(view === 'employees' && team ? { team } : {}),
    })
  const { page, error, more, fresh, loadingMore } = useDirectoryPages<
    DirectoryTeamCard | DirectoryEmployeeCard
  >(path, revision, { preserveVisibleRange: true })
  const teams = useBusinessRead<{
    teams: { id: string; name: string; isExample: boolean; isGeneral: boolean }[]
  }>(
    view === 'employees' ? '/api/teams?archived=' + (state === 'archived' ? 'yes' : 'no') : null,
    revision,
    true,
  )
  const visible = applied === q.trim() ? page : undefined
  const selectedTeam = teams.data?.teams.find((row) => row.id === team)
  function change(values: Record<string, string | null>, replace = false) {
    const next = new URLSearchParams(route)
    for (const [k, v] of Object.entries(values))
      if (v) next.set(k, v)
      else next.delete(k)
    const target = '#teams' + (next.size ? '?' + next : '')
    if (target === location.hash) return
    if (!replace) {
      location.hash = target
      return
    }
    setWorkbenchHash(target, 'replace', history.state)
  }
  return (
    <section
      className={clsx(base.page, css.page, staff.controls)}
      data-team-directory
      aria-label={t('teamDirectory.title')}
    >
      <div className={css.container}>
        <header className={css.pageHeader}>
          <div>
            <h1>{t('teamDirectory.title')}</h1>
            <p className={css.pageCount} aria-hidden={visible ? undefined : true}>
              {visible &&
                t(view === 'teams' ? 'teamDirectory.teamCount' : 'teamDirectory.staffCount', {
                  count: visible.total,
                })}
            </p>
          </div>
          <div className={css.entryActions}>
            {view === 'employees' && selectedTeam && !selectedTeam.isExample && (
              <BusinessTeamOrganization
                key={owner.sessionId + selectedTeam.id}
                team={selectedTeam.id}
                scope={owner.sessionId + ':' + owner.workspace.id}
                revision={revision}
                editing={route.get('coordinator') === selectedTeam.id}
                edit={(open) => change({ coordinator: open ? selectedTeam.id : null })}
              />
            )}
            <button
              type="button"
              onClick={() => {
                location.hash = 'market'
              }}
            >
              <Store size={14} aria-hidden />
              {t('business.builder.market')}
            </button>
            {view === 'employees' && state === 'active' && (
              <EmployeeCreateEntry
                key={team ?? 'all'}
                teams={teams.data?.teams ?? []}
                selected={team ?? undefined}
                session={owner.sessionId + ':' + owner.workspace.id}
              />
            )}
            {view === 'teams' && (
              <button
                className={css.primaryAction}
                type="button"
                onClick={() => {
                  location.hash = authoringLink(null, 'business')
                }}
              >
                <Plus size={16} aria-hidden />
                {t('teamDirectory.create')}
              </button>
            )}
          </div>
        </header>
        <div className={css.filters} role="group" aria-label={t('teamDirectory.title')}>
          <div className={staff.viewSwitch}>
            <button
              type="button"
              aria-pressed={view === 'teams'}
              onClick={() => change({ view: null, team: null, status: null })}
            >
              {t('teamDirectory.byTeam')}
            </button>
            <button
              type="button"
              aria-pressed={view === 'employees'}
              onClick={() => change({ view: 'employees' })}
            >
              {t('teamDirectory.byEmployee')}
            </button>
          </div>
          <input
            type="search"
            aria-label={t('teamDirectory.find')}
            placeholder={t('teamDirectory.find')}
            value={q}
            maxLength={240}
            onChange={(e) => change({ q: e.target.value }, true)}
          />
          {view === 'employees' && (
            <RosterOrder
              sort={sort}
              change={(value) => change({ sort: value === 'name' ? null : value })}
            />
          )}
          {view === 'employees' && (
            <select
              aria-label={t('teamDirectory.title')}
              value={team ?? ''}
              onChange={(e) => change({ team: e.target.value || null })}
            >
              <option value="">{t('teamDirectory.all')}</option>
              {teams.data?.teams.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            aria-pressed={state === 'archived'}
            onClick={() => change({ state: state === 'archived' ? null : 'archived', team: null })}
          >
            {t('teamWork.archived')}
          </button>
        </div>
        {view === 'employees' && (
          <RosterFilter
            status={status}
            onChange={(value) => change({ status: value === 'all' ? null : value })}
          />
        )}
        {teams.error && <RequestStatus error={teams.error} />}
        {error && (
          <div role="alert" className={base.error}>
            {t('business.home.directory.failed')}{' '}
            <button type="button" onClick={refresh}>
              {t('common.retry')}
            </button>
          </div>
        )}
        {!error && !visible && <p role="status">{t('business.home.directory.loading')}</p>}
        {visible && (
          <>
            {visible.items.length === 0 ? (
              <div className={css.empty}>
                <Globe2 size={18} aria-hidden />
                <h2>{t('workspaceSearch.emptyTitle')}</h2>
              </div>
            ) : view === 'teams' ? (
              <div className={css.cardList}>
                {visible.items
                  .filter((row) => row.kind === 'team')
                  .map((card, index) => (
                    <TeamCard key={card.id} card={card} tone={(index % 3) + 1} />
                  ))}
              </div>
            ) : (
              <EmployeeRows
                sort={sort}
                session={owner.sessionId}
                rows={visible.items.filter((row) => row.kind === 'employee')}
              />
            )}
            {visible.next && (
              <DirectoryMoreButton
                key={path}
                className={css.more}
                fresh={fresh}
                loading={loadingMore}
                more={more}
                label={t('common.loadMore')}
              />
            )}
          </>
        )}
      </div>
    </section>
  )
}
