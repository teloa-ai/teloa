import { lazy, Suspense, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { TeamPinButton } from '../team-directory/PinnedTeamPages.tsx'
import { draftOrigin } from '../resource-drafts/links.ts'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { presentedResource, type TeamDetail } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { BusinessTaskList } from './BusinessTaskList.tsx'
import { BusinessDashboard } from './BusinessDashboard.tsx'
import { BusinessLedger, RecordDetail } from './BusinessLedger.tsx'
import { RecordChangeList, BusinessChangeSetPreview } from './BusinessChangeSetPreview.tsx'
import { BusinessSources } from './BusinessSources.tsx'
import { useBusinessLocation, useBusinessNavigate } from './route.ts'
import { useBusinessRead, RequestStatus } from './read.tsx'
import css from './BusinessWorkspace.module.css'
import { ExampleTeamActions } from '../TeamExample.tsx'
import { TeamLifecycleActions } from './TeamLifecycleActions.tsx'
import { Button } from '../conversation/primitives/Button.tsx'
const TeamPurgeImpactPanel = lazy(() =>
  import('./TeamPurgeImpact.tsx').then((m) => ({ default: m.TeamPurgeImpactPanel })),
)
const TeamAuthoring = lazy(() => import('../resource-drafts/TeamAuthoring.tsx'))
const TeamPresentation = lazy(() => import('../presentation/TeamPresentation.tsx'))
const TeamConfigurationHistory = lazy(() => import('./TeamConfigurationHistory.tsx'))
const BusinessResponsibility = lazy(() => import('./BusinessResponsibility.tsx'))
const BusinessGroups = lazy(() => import('./BusinessGroups.tsx'))
const TeamNameDialog = lazy(() => import('./TeamNameForm.tsx'))

export default function BusinessPage({
  owner,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  onSessionRefresh: () => void
}) {
  const navigate = useBusinessNavigate()
  const { locale, t } = useI18n(),
    zh = locale.startsWith('zh')
  const route = useBusinessLocation()
  const { revision: listRevision, refresh: refreshTeams } = useWorkChanges(
    owner,
    null,
    onSessionRefresh,
  )
  const archived = route.get('archived') === 'yes'
  const newTeamDraft =
    route.get('section') === 'builder' && route.get('build') === 'new' && !route.has('employee')
  const list = useBusinessRead<{ teams: Pick<TeamDetail, 'id' | 'name' | 'isGeneral'>[] }>(
    '/api/teams' + (archived ? '?archived=yes' : ''),
    listRevision,
    true,
  )
  const id =
    route.get('team') ?? list.data?.teams.find((v) => !v.isGeneral)?.id ?? list.data?.teams[0]?.id
  const [revision, setRevision] = useState(0)
  const readTeam = useBusinessRead<TeamDetail>(
    id ? '/api/teams/' + encodeURIComponent(id) : null,
    listRevision,
    true,
  )
  const team =
    readTeam.data && readTeam.data.id !== id
      ? { data: undefined, error: t('sidebarRight.tab.missingTarget') }
      : readTeam
  const employee = route.get('employee')
  const [editingTeam, editTeam] = useState<string>()
  const displayedTeam = team.data && {
    ...team.data,
    resources: team.data.resources.map((r) => ({
      ...r,
      resource: presentedResource(r.resource, r.settings),
    })),
  }
  const displayRevision =
    revision + (team.data?.resources.reduce((n, r) => n + (r.settingsRevision ?? 0), 0) ?? 0)
  const kinds = new Set(team.data?.resources.map((row) => row.resource.kind))
  const businessTabs = [
    ...(kinds.has('record-type') ? [{ key: 'data', label: t('business.section.data') }] : []),
    ...(kinds.has('dashboard')
      ? [{ key: 'dashboards', label: t('business.section.dashboards') }]
      : []),
    ...(!employee && kinds.has('data-source')
      ? [{ key: 'sources', label: t('business.source.title') }]
      : []),
  ]
  const managesTeam = !!team.data && !team.data.isExample && !employee
  const tabs = managesTeam
    ? [...businessTabs, { key: 'groups', label: t('project.groups') }]
    : businessTabs
  const requested =
    route.has('view') || route.has('record') ? 'data' : (route.get('section') ?? 'dashboards')
  const section =
    managesTeam && requested === 'builder'
      ? 'builder'
      : (tabs.find((tab) => tab.key === requested)?.key ?? businessTabs[0]?.key)
  const pinSection = !section
    ? 'overview'
    : section === 'data' || section === 'dashboards'
      ? section
      : null
  const board = route.get('board')
  const pinnable =
    team.data &&
    !employee &&
    pinSection &&
    !route.has('record') &&
    !route.has('change') &&
    !route.has('view') &&
    (!board ||
      (pinSection === 'dashboards' &&
        team.data.resources.some((row) => row.id === board && row.resource.kind === 'dashboard')))
  const refresh = () => setRevision((v) => v + 1)
  if (newTeamDraft)
    return (
      <section className={css.workspace} data-business-workspace>
        <div className={css.scroll}>
          <div className={css.container}>
            <Suspense fallback={<RequestStatus />}>
              <TeamAuthoring
                key={owner.sessionId + ':new'}
                scope={owner.sessionId + ':' + owner.workspace.id}
                team={null}
                origin={draftOrigin(route.get('origin'))}
                id={route.get('draft')}
                revision={listRevision}
              />
            </Suspense>
          </div>
        </div>
      </section>
    )
  return (
    <section className={css.workspace} data-business-workspace>
      <div className={css.scroll}>
        <div className={css.container}>
          <header className={css.header}>
            <div>
              {!employee && (
                <a className={css.backLink} href="#teams">
                  <ArrowLeft size={14} />
                  {t('teamDirectory.all')}
                </a>
              )}
              <h1>{team.data?.name ?? t('navigation.v2.business')}</h1>
            </div>
            <div className={css.actions}>
              {pinnable && team.data && pinSection && (
                <TeamPinButton
                  owner={owner}
                  target={{ team: team.data.id, section: pinSection, ...(board ? { board } : {}) }}
                />
              )}
              {managesTeam && (
                <button
                  type="button"
                  aria-pressed={section === 'builder'}
                  onClick={() =>
                    navigate(new URLSearchParams(), {
                      team: team.data!.id,
                      section: 'builder',
                      archived: archived ? 'yes' : null,
                    })
                  }
                >
                  {t('business.builder.title')}
                </button>
              )}
            </div>
          </header>
          <div className={css.viewFilters}>
            <label className={css.archivedFilter}>
              <input
                type="checkbox"
                checked={archived}
                onChange={(e) =>
                  navigate(new URLSearchParams(), {
                    archived: e.target.checked ? 'yes' : null,
                    section: 'dashboards',
                  })
                }
              />
              {t('business.team.archivedList')}
            </label>
            <label>
              {zh ? '业务团队' : 'Business team'}{' '}
              <select
                aria-label={zh ? '业务团队' : 'Business team'}
                value={id ?? ''}
                onChange={(e) =>
                  navigate(new URLSearchParams(), {
                    team: e.target.value,
                    section: 'dashboards',
                    archived: archived ? 'yes' : null,
                  })
                }
              >
                {team.data && list.data && !list.data.teams.some((v) => v.id === team.data!.id) && (
                  <option value={team.data.id}>{team.data.name}</option>
                )}
                {list.data?.teams.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
            {team.data && (
              <label>
                {zh ? '查看范围' : 'Viewing scope'}{' '}
                <select
                  aria-label={zh ? '查看范围' : 'Viewing scope'}
                  value={employee ?? ''}
                  onChange={(e) =>
                    navigate(route, {
                      team: team.data!.id,
                      employee: e.target.value || null,
                      before: null,
                      historyBefore: null,
                    })
                  }
                >
                  <option value="">{zh ? '本人' : 'Owner'}</option>
                  {team.data.employees.map((e) => (
                    <option value={e.id} key={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {id && !employee && (archived || team.data?.archivedAt) && (
            <Suspense fallback={null}>
              <TeamPurgeImpactPanel
                key={owner.sessionId + ':' + id}
                team={id}
                scope={owner.sessionId + ':' + owner.workspace.id}
                revision={listRevision}
                lifecycleRevision={
                  team.data?.archivedAt && !team.data.isGeneral && !team.data.isExample
                    ? team.data.lifecycleRevision
                    : undefined
                }
                onRemoved={refreshTeams}
              />
            </Suspense>
          )}
          {!id && list.data && !list.data.teams.length ? (
            <p role="status">
              {t(archived ? 'business.team.noArchived' : 'business.team.noCurrent')}
            </p>
          ) : !team.data ? (
            <RequestStatus error={team.error ?? list.error} />
          ) : (
            <>
              {team.data.isExample && !employee && (
                <ExampleTeamActions
                  team={team.data.id}
                  onRemoved={() => {
                    refreshTeams()
                    navigate(new URLSearchParams(), {
                      team: list.data?.teams.find((v) => v.isGeneral)?.id ?? null,
                      section: 'dashboards',
                    })
                  }}
                />
              )}
              {employee && team.data.archivedAt && (
                <p role="status">{t('teamWork.archived.detail')}</p>
              )}
              {managesTeam && (
                <>
                  <div className={css.teamManagement}>
                    <Button
                      size="sm"
                      data-teloa-action="secondary"
                      onClick={() =>
                        navigate(route, {
                          team: team.data!.id,
                          teamSetting: 'name',
                          history: null,
                          configurationEntry: null,
                        })
                      }
                    >
                      {t('teamConfiguration.name.rename')}
                    </Button>
                    <Button
                      size="sm"
                      data-teloa-action="secondary"
                      onClick={() =>
                        navigate(route, {
                          team: team.data!.id,
                          teamSetting: 'responsibility',
                          history: null,
                          configurationEntry: null,
                        })
                      }
                    >
                      {t('teamConfiguration.responsibility.configure')}
                    </Button>
                    <Button
                      size="sm"
                      data-teloa-action="secondary"
                      onClick={() =>
                        navigate(route, {
                          team: team.data!.id,
                          history: 'configuration',
                          teamSetting: null,
                          configurationEntry: null,
                        })
                      }
                    >
                      {t('teamConfiguration.title')}
                    </Button>
                    {(kinds.has('record-type') ||
                      kinds.has('dashboard') ||
                      kinds.has('business-view')) && (
                      <Button
                        size="sm"
                        data-teloa-action="secondary"
                        onClick={() => editTeam(team.data!.id)}
                      >
                        {t('presentation.settings')}
                      </Button>
                    )}
                    <TeamLifecycleActions
                      key={'lifecycle:' + owner.sessionId + team.data.id}
                      team={team.data}
                      scope={owner.sessionId + ':' + owner.workspace.id}
                      changed={(nowArchived) => {
                        refreshTeams()
                        navigate(route, {
                          team: team.data!.id,
                          archived: nowArchived ? 'yes' : null,
                        })
                      }}
                    />
                  </div>
                  {route.get('teamSetting') === 'name' && (
                    <Suspense fallback={<RequestStatus />}>
                      <TeamNameDialog
                        key={owner.sessionId + team.data.id}
                        team={team.data.id}
                        scope={owner.sessionId + ':' + owner.workspace.id}
                        revision={listRevision}
                        close={() => navigate(route, { teamSetting: null })}
                      />
                    </Suspense>
                  )}
                  {route.get('teamSetting') === 'responsibility' && (
                    <Suspense fallback={<RequestStatus />}>
                      <BusinessResponsibility
                        key={owner.sessionId + team.data.id}
                        team={team.data.id}
                        scope={owner.sessionId + ':' + owner.workspace.id}
                        revision={listRevision}
                        close={() => navigate(route, { teamSetting: null })}
                      />
                    </Suspense>
                  )}
                </>
              )}
              {managesTeam &&
                route.get('teamSetting') !== 'responsibility' &&
                route.get('history') === 'configuration' && (
                  <Suspense fallback={<RequestStatus />}>
                    <TeamConfigurationHistory
                      key={owner.sessionId + ':' + team.data.id}
                      team={team.data.id}
                      name={team.data.name}
                      selected={route.get('configurationEntry')}
                      revision={listRevision}
                      select={(entry) => navigate(route, { configurationEntry: entry })}
                      close={() => navigate(route, { history: null, configurationEntry: null })}
                    />
                  </Suspense>
                )}
              {editingTeam === team.data.id && !employee && !team.data.isExample && (
                <Suspense fallback={<RequestStatus />}>
                  <TeamPresentation
                    key={'presentation:' + owner.sessionId + team.data.id}
                    team={team.data}
                    scope={owner.sessionId + ':' + team.data.id}
                    changed={refreshTeams}
                    close={() => editTeam(undefined)}
                  />
                </Suspense>
              )}
              {tabs.length > 0 && (
                <nav
                  data-workbench-navigation
                  className={css.tabs}
                  aria-label={t('navigation.v2.business')}
                >
                  {tabs.map(({ key, label }) => (
                    <button
                      key={key}
                      type="button"
                      aria-current={key === section ? 'page' : undefined}
                      onClick={() =>
                        navigate(new URLSearchParams(), {
                          team: team.data!.id,
                          section: key,
                          employee,
                          archived: archived ? 'yes' : null,
                        })
                      }
                    >
                      {label}
                    </button>
                  ))}
                </nav>
              )}
              {section === 'data' && !employee && !team.data.isExample && !route.has('record') && (
                <RecordChangeList
                  key={'record-changes:' + team.data.id}
                  team={team.data.id}
                  revision={displayRevision}
                />
              )}
              {route.get('change') && !employee && !team.data.isExample && (
                <BusinessChangeSetPreview
                  key={owner.sessionId + team.data.id + route.get('change')}
                  id={route.get('change')!}
                  edition={route.get('changeVersion')}
                  team={team.data.id}
                  session={owner.sessionId}
                  revision={displayRevision}
                  close={() => navigate(route, { change: null, changeVersion: null })}
                />
              )}
              {section === 'builder' && !employee ? (
                <Suspense fallback={<RequestStatus />}>
                  <TeamAuthoring
                    key={owner.sessionId + ':' + id}
                    scope={owner.sessionId + ':' + owner.workspace.id}
                    team={team.data.id}
                    id={route.get('draft')}
                    revision={revision + listRevision}
                    origin={draftOrigin(route.get('origin'))}
                  />
                </Suspense>
              ) : section === 'groups' && managesTeam ? (
                <Suspense fallback={<RequestStatus />}>
                  <BusinessGroups
                    key={team.data.id}
                    team={team.data.id}
                    name={team.data.name}
                    archived={!!team.data.archivedAt}
                    scope={owner.workspace.id + ':' + owner.sessionId}
                    revision={revision + listRevision}
                  />
                </Suspense>
              ) : !section ? (
                <div className={css.empty}>
                  <h2>{t('business.noTeamDefinitions')}</h2>
                </div>
              ) : section === 'data' && route.has('record') ? (
                <RecordDetail
                  owner={owner}
                  onSessionRefresh={onSessionRefresh}
                  key={[id, employee, route.get('record')].join('/')}
                  team={displayedTeam!}
                  route={route}
                  revision={displayRevision}
                />
              ) : section === 'data' ? (
                <BusinessLedger
                  session={owner.sessionId}
                  team={displayedTeam!}
                  route={route}
                  revision={displayRevision}
                />
              ) : section === 'sources' && !employee ? (
                <BusinessSources
                  key={'sources:' + id}
                  route={route}
                  team={team.data}
                  revision={revision}
                  refresh={refresh}
                />
              ) : (
                <BusinessDashboard
                  scope={owner.sessionId + ':' + owner.workspace.id}
                  team={displayedTeam!}
                  route={route}
                  revision={displayRevision}
                  refresh={refresh}
                />
              )}
              {section === 'data' && !employee && !team.data.isExample && !route.has('record') && (
                <BusinessTaskList
                  key={'business-tasks:' + team.data.id}
                  team={team.data.id}
                  revision={displayRevision + listRevision}
                />
              )}
            </>
          )}
        </div>
      </div>
    </section>
  )
}
