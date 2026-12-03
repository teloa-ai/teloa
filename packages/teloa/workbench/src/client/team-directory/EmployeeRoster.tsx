import { DirectoryMoreButton } from '../work/DirectoryMoreButton.tsx'
import { setWorkbenchHash } from '../route-query.ts'
import { useRef } from 'react'
import { Archive, MessageCircle, Search, X } from 'lucide-react'
import {
  rosterStatus,
  rosterSort,
  type RosterSort,
  type DirectoryEmployeeCard,
  type RosterStatus,
  type TeamDetail,
} from '@teloa/protocol'
import { useDirectoryPages, useDirectorySearch } from '../work/directory-data.ts'
import { useI18n } from '../i18n/provider.tsx'
import { EmployeeAvatar } from '../EmployeeAvatar.tsx'
import { useOpenEmployeeDialogue } from '../conversation/EmployeeChatButton.tsx'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import { StatusLabel } from '../StatusLabel.tsx'
import teamCss from '../TeamPage.module.css'
import roster from '../StaffRoster.module.css'

export function openRoster(id: string, employee?: string, sort?: RosterSort) {
  const target =
    '#employees?' +
    new URLSearchParams({
      team: id,
      ...(employee ? { employee } : {}),
      ...(sort === 'duty' && { sort }),
    })
  setWorkbenchHash(target, 'push', { rosterOrigin: location.hash })
}

export function readRosterStatus(route: URLSearchParams): RosterStatus {
  return rosterStatus.safeParse(route.get('status')).data ?? 'all'
}

export function readRosterSort(route: URLSearchParams): RosterSort {
  return rosterSort.safeParse(route.get('sort')).data ?? 'name'
}

export function RosterOrder({
  sort,
  change,
}: {
  sort: RosterSort
  change: (sort: RosterSort) => void
}) {
  const { t } = useI18n()
  return (
    <label className={roster.sortControl}>
      <span>{t('teamDirectory.sort')}</span>
      <select value={sort} onChange={(e) => change(rosterSort.parse(e.target.value))}>
        {rosterSort.options.map((value) => (
          <option key={value} value={value}>
            {t(`teamDirectory.sort.${value}`)}
          </option>
        ))}
      </select>
    </label>
  )
}
export function RosterFilter({
  status,
  onChange,
}: {
  status: RosterStatus
  onChange: (status: RosterStatus) => void
}) {
  const { t } = useI18n()
  const choices = [
    ['all', t('team.page.statusPill.all')],
    ['busy', t('team.roster.status.busy')],
    ['paused', t('team.page.statusPill.paused')],
  ] as const
  return (
    <span className={teamCss.statusPills} role="group" aria-label={t('team.stateFilter')}>
      {choices.map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={status === value}
          onClick={() => onChange(value)}
        >
          {label}
        </button>
      ))}
    </span>
  )
}

export function EmployeeRows({
  rows,
  sort,
  session,
  onEmployee,
}: {
  rows: DirectoryEmployeeCard[]
  sort?: RosterSort
  session: string
  onEmployee?: (id: string) => void
}) {
  const dialogue = useOpenEmployeeDialogue(session)
  const { t } = useI18n()
  const hasContacts = rows.some((row) => !row.isExample)
  return (
    <div className={roster.rosterStack}>
      <div className={roster.tableViewport}>
        <table className={roster.rosterTable} aria-label={t('teamDirectory.byEmployee')}>
          <thead>
            <tr>
              <th scope="col">{t('teamDirectory.nameAndDuty')}</th>
              <th scope="col">{t('teamDirectory.title')}</th>
              <th scope="col">{t('teamDirectory.work')}</th>
              {hasContacts && <th scope="col">{t('teamDirectory.contact')}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} data-directory-employee={row.id} data-roster-id={row.id}>
                <td>
                  <button
                    type="button"
                    className={roster.cardIdentity}
                    data-teloa-entry={row.id}
                    onClick={() =>
                      onEmployee ? onEmployee(row.id) : openRoster(row.teamId, row.id, sort)
                    }
                  >
                    <EmployeeAvatar avatarKey={row.avatarKey ?? undefined} />
                    <span className={roster.personMain}>
                      <strong>{row.name}</strong>
                      <small>{row.duties}</small>
                    </span>
                  </button>
                </td>
                <td data-label={t('teamDirectory.title')}>
                  <button
                    type="button"
                    className={roster.workLink}
                    onClick={() => {
                      location.hash = 'business?' + new URLSearchParams({ team: row.teamId })
                    }}
                  >
                    {row.teamName}
                  </button>
                  {row.isExample && (
                    <small className={roster.cardScopes}>{t('example.label')}</small>
                  )}
                </td>
                <td data-label={t('teamDirectory.work')}>
                  <StatusLabel
                    label={t(
                      row.status === 'active'
                        ? 'team.roster.status.active'
                        : row.status === 'paused'
                          ? 'team.roster.status.paused'
                          : 'team.roster.status.retired',
                    )}
                    mark={
                      row.status === 'active'
                        ? 'enabled'
                        : row.status === 'paused'
                          ? 'paused'
                          : 'retired'
                    }
                    tone={row.status === 'active' ? 'good' : 'muted'}
                  />
                  {row.task ? (
                    <a
                      className={roster.workLink}
                      href={'#tasks?' + new URLSearchParams({ item: row.task.id })}
                    >
                      {row.task.title}
                    </a>
                  ) : (
                    <small className={roster.cardScopes}>{t('team.roster.idle')}</small>
                  )}
                </td>
                {hasContacts && (
                  <td>
                    <div className={roster.contacts}>
                      {!row.isExample && (
                        <button
                          type="button"
                          disabled={dialogue.busy}
                          aria-label={t('conversationDirectory.employeeTitle', { name: row.name })}
                          title={t(
                            row.status === 'retired'
                              ? 'team.profile.action.history'
                              : 'team.profile.action.chat',
                          )}
                          onClick={() =>
                            void dialogue.open({ team: row.teamId, employee: row.id }, 'recent')
                          }
                        >
                          <MessageCircle size={16} aria-hidden />
                        </button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {dialogue.error && <p role="alert">{t('employeeDialogue.unavailable')}</p>}
    </div>
  )
}
export function TeamEmployeeRoster({
  team,
  selected,
  showRetired,
  sort,
  onSort,
  status,
  query,
  revision,
  session,
  onEmployee,
  onFilter,
  onToggleRetired,
  refresh,
}: {
  team: TeamDetail
  selected: string | null
  showRetired: boolean
  sort: RosterSort
  onSort: (sort: RosterSort) => void
  status: RosterStatus
  query: string
  revision: number
  session: string
  onEmployee: (id: string) => void
  onFilter: (status: RosterStatus, query: string, replace?: boolean) => void
  onToggleRetired: () => void
  refresh: () => void
}) {
  const { locale, number, t } = useI18n()
  const search = useRef<HTMLInputElement>(null)
  const applied = useDirectorySearch(query)
  const filtered = status !== 'all' || Boolean(query.trim())
  const retired = team.employees.filter((employee) => employee.status === 'retired')
  const hideRetired = !applied && !showRetired
  const path =
    '/api/work/team-directory?' +
    new URLSearchParams({
      view: 'employees',
      team: team.id,
      state: team.archivedAt ? 'archived' : 'active',
      status,
      sort,
      locale,
      ...(applied && { q: applied }),
      ...(hideRetired && { hideRetired: 'true' }),
      ...(hideRetired && selected && retired.some((e) => e.id === selected) && { selected }),
    })
  const {
    page: result,
    more,
    fresh,
    loadingMore,
    error: failure,
  } = useDirectoryPages<DirectoryEmployeeCard>(path, revision, { preserveVisibleRange: true })
  const settled = query.trim() === applied
  const page = settled ? result : undefined
  const error = settled ? failure : undefined
  return (
    <section className={teamCss.teamPage} aria-label={t('teamDirectory.byEmployee')}>
      <div className={teamCss.rosterBar}>
        <div data-teloa-field-shell className={teamCss.rosterSearch}>
          <Search size={16} aria-hidden />
          <input
            ref={search}
            type="search"
            aria-label={t('team.search')}
            placeholder={t('team.search')}
            value={query}
            maxLength={240}
            onChange={(event) => onFilter(status, event.target.value, true)}
          />
          {query && (
            <button
              type="button"
              className={teamCss.rosterSearchClear}
              aria-label={t('team.page.searchClear')}
              title={t('team.page.searchClear')}
              onClick={() => {
                onFilter(status, '', true)
                search.current?.focus()
              }}
            >
              <X size={14} aria-hidden />
            </button>
          )}
        </div>
        <RosterFilter status={status} onChange={(value) => onFilter(value, query)} />
        <RosterOrder sort={sort} change={onSort} />
        {retired.length > 0 && (
          <ToolbarIconButton
            icon={Archive}
            label={
              showRetired
                ? t('team.page.retired.hide')
                : t('team.page.retired.show', { count: number(retired.length) })
            }
            aria-pressed={showRetired}
            data-roster-retired-toggle
            onClick={onToggleRetired}
          />
        )}
        {page && (
          <div className={roster.rosterCount}>
            <span>{t('team.roster.count', { count: number(page.total) })}</span>
          </div>
        )}
      </div>
      {error && (
        <p role="alert">
          {t('business.home.directory.failed')}{' '}
          <button type="button" onClick={refresh}>
            {t('common.retry')}
          </button>
        </p>
      )}
      {!page && !error && <p role="status">{t('business.home.directory.loading')}</p>}
      {page &&
        (page.total ? (
          <EmployeeRows rows={page.items} session={session} onEmployee={onEmployee} />
        ) : (
          <>
            <p role="status">
              {t(filtered || retired.length ? 'team.empty.noMatch' : 'team.empty.unconfigured')}
            </p>
            {filtered && (
              <button type="button" onClick={() => onFilter('all', '')}>
                {t('team.empty.reset')}
              </button>
            )}
          </>
        ))}
      {page?.next && (
        <DirectoryMoreButton
          key={path}
          fresh={fresh}
          loading={loadingMore}
          more={more}
          label={t('common.loadMore')}
        />
      )}
    </section>
  )
}
