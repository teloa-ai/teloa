import {
  readRosterSort,
  readRosterStatus,
  TeamEmployeeRoster,
} from './team-directory/EmployeeRoster.tsx'
import { MemoryPanel } from './memory/MemoryPanel.tsx'
import { useWorkChanges, type DirectoryOwner } from './work/directory-data.ts'
import { EmployeeDetail } from './employees/EmployeeDetail.tsx'
import { EmployeeProgramGrants } from './employees/EmployeeProgramGrants.tsx'
import { ApplicationProgramNotice } from './applications/ApplicationProgramNotice.tsx'
import { ApplicationProgramPreparation } from './applications/ApplicationProgramPreparation.tsx'
import { projectLink } from './projects/route.ts'
import { TeamPinButton } from './team-directory/PinnedTeamPages.tsx'
import { BusinessTeamOrganization } from './team-directory/BusinessTeamOrganization.tsx'
import { setWorkbenchHash, useRouteQuery } from './route-query.ts'
import { useMousePress } from './use-mouse-press.ts'
import { useEffect, useRef, useState } from 'react'
import {
  versionKey,
  applicationReady,
  type AccountDescriptor,
  type EmployeeApplicationGrant,
  type TeamDetail,
  type TeamReadiness,
} from '@teloa/protocol'
import { teamApi, teamRequest, TeamRequestError } from './teams-client.ts'
import { useI18n } from './i18n/provider.tsx'
import { EmployeeRecordGrants } from './business/EmployeeRecordGrants.tsx'
import { RequestStatus, useBusinessRead } from './business/read.tsx'
import { businessLink } from './business/route.ts'
import {
  mcpToolsPath,
  mcpLink,
  McpToolDetails,
  TeamMcpStatus,
} from './applications/McpConnectionView.tsx'
import {
  catalogToolIdentity,
  sameMcpTool,
  type McpInventoryView,
  type McpToolIdentity,
} from '@teloa/protocol'
import { ArrowLeft, ChevronRight } from 'lucide-react'
import { EmployeeAvatar } from './EmployeeAvatar.tsx'
import { StatusLabel } from './StatusLabel.tsx'
import { TeamStaffLayout, TeamStaffContext } from './team-directory/TeamStaffLayout.tsx'
import staff from './team-directory/TeamStaff.module.css'
import css from './IndustryReadinessPanel.module.css'
import teamCss from './TeamPage.module.css'
import { IndustryExport } from './IndustryExport.tsx'
import { authoringLink } from './resource-drafts/links.ts'
import { EmployeeCreateEntry } from './employees/EmployeeCreateEntry.tsx'
import { TeamRules } from './work/handoffs/TeamRules.tsx'
import { SkillDetach, type SkillDetachment } from './team-directory/SkillDetach.tsx'

type Account = AccountDescriptor & { id: string; active: boolean }
function prepareTeamCommand(teamId: string, native: TeamReadiness['nativeInstallation']) {
  const command = 'pnpm community:team-environment --team ' + teamId
  if (!native) return command
  const escaped = native.directory.replaceAll("'", native.shell === 'powershell' ? "''" : "'\\''")
  return command + " --native '" + escaped + "'"
}
export default function TeamDirectory({
  owner,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  onSessionRefresh: () => void
}) {
  const { locale, t } = useI18n(),
    c = (zh: string, en: string) => (locale.startsWith('zh') ? zh : en)
  const [team, setTeam] = useState<TeamDetail | null>(null),
    [data, setData] = useState<TeamReadiness | null>(null)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [teamReadError, setTeamReadError] = useState<{ teamId: string; message: string }>()
  const [app, setApp] = useState(''),
    [tool, setTool] = useState(''),
    [account, setAccount] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [localRevision, setRevision] = useState(0)
  const [mcpChoice, setMcpChoice] = useState<McpToolIdentity>()
  const [detaching, setDetaching] = useState<SkillDetachment>()
  const grantPress = useMousePress()
  const { revision: workRevision, refresh } = useWorkChanges(owner, null, onSessionRefresh)
  const revision = localRevision + workRevision
  const directory = useBusinessRead<{ teams: Pick<TeamDetail, 'id' | 'name' | 'isGeneral'>[] }>(
    '/api/teams',
    revision,
    true,
  )
  const teams = directory.data?.teams ?? []
  const route = useRouteQuery('employees'),
    selected = route.get('team') ?? teams[0]?.id ?? ''
  const status = readRosterStatus(route)
  const sort = readRosterSort(route)
  const rosterQuery = route.get('q') ?? ''
  const showRetired = route.get('retired') === 'show'
  const selectionError = teamReadError?.teamId === selected ? teamReadError.message : undefined
  const employeeTarget = route.get('employee'),
    applicationTarget = route.get('application'),
    resourceTarget = route.get('resource')
  const currentTeam = team?.id === selected ? team : null
  const who = currentTeam?.employees.find((e) => e.id === employeeTarget)
  const selectedResource = currentTeam?.resources.find((entry) => entry.id === resourceTarget)
  useEffect(() => {
    setDetaching((entry) => (entry?.team === selected ? entry : undefined))
  }, [selected])
  const mcpDefinition =
    selectedResource?.resource.kind === 'application' &&
    selectedResource.resource.definition.transport === 'mcp'
      ? selectedResource.resource.definition
      : undefined
  const remoteMcp = !!mcpDefinition && mcpDefinition.mcpTransport !== 'stdio'
  const employee = who?.id ?? ''
  const application = currentTeam?.resources.find(
    (entry) => entry.id === applicationTarget,
  )?.resource
  const usable =
    application?.kind === 'application' &&
    application.definition.transport === 'http' &&
    data &&
    applicationReady(
      data,
      data.resources.find((entry) => entry.id === applicationTarget),
    )
  const edit =
    who?.resourceId ??
    (applicationTarget ? (usable ? applicationTarget : '') : (resourceTarget ?? ''))
  const title = who?.name ?? selectedResource?.resource.title ?? application?.title
  const target = employeeTarget ?? applicationTarget ?? resourceTarget
  const origin = history.state?.rosterOrigin
  const rosterRoute = new URLSearchParams(route)
  for (const field of ['employee', 'application', 'resource', 'profile']) rosterRoute.delete(field)
  if (selected) rosterRoute.set('team', selected)
  const returnLink =
    typeof origin === 'string' && /^#(?:teams|employees)(?:$|\?)/.test(origin)
      ? origin
      : target && selected
        ? '#employees?' + rosterRoute
        : '#teams?view=employees'
  const returnsToTeams =
    returnLink.split('?')[0] === '#teams' &&
    new URLSearchParams(returnLink.split('?')[1]).get('view') !== 'employees'
  const applicationField = useRef<HTMLSelectElement>(null)
  function selectEntry(teamId: string, kind?: 'employee' | 'resource', id?: string) {
    const params = new URLSearchParams({ team: teamId })
    if (status !== 'all') params.set('status', status)
    if (sort !== 'name') params.set('sort', sort)
    if (teamId === selected && rosterQuery) params.set('q', rosterQuery)
    if (teamId === selected && showRetired) params.set('retired', 'show')
    if (kind && id) params.set(kind, id)
    setWorkbenchHash('#employees?' + params, 'push', {
      rosterOrigin: kind && !target ? location.hash : returnLink,
    })
  }
  useEffect(() => {
    setData(null)
    setTeam(null)
    setAccounts([])
    setTeamReadError(undefined)
    setError('')
  }, [selected])
  useEffect(() => {
    setAccount('')
    setTool('')
    setApp('')
    setMcpChoice(undefined)
  }, [selected, employeeTarget])
  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    void Promise.all([
      teamApi.detail(selected, controller.signal).then((row) => {
        if (!controller.signal.aborted) setTeam(row)
      }),
      teamApi.ready(selected, controller.signal),
      teamRequest<{ accounts: Account[] }>(
        '/api/teams/' + selected + '/accounts',
        'GET',
        undefined,
        controller.signal,
      ),
    ])
      .then(([, ready, available]) => {
        if (!controller.signal.aborted) {
          setTeamReadError(undefined)
          setData(ready)
          setAccounts(available.accounts)
        }
      })
      .catch((e) => {
        if (controller.signal.aborted) return
        setTeamReadError({ teamId: selected, message: e.message })
        if (e instanceof TeamRequestError && [401, 403, 404].includes(e.status)) {
          controller.abort()
          setTeam(null)
          setData(null)
          setAccounts([])
          setApp('')
          setTool('')
          setAccount('')
          setMcpChoice(undefined)
        }
      })
    return () => controller.abort()
  }, [selected, revision])
  const prefix = '/api/teams/' + selected
  const applicationGrants = useBusinessRead<{ grants: EmployeeApplicationGrant[] }>(
    employee && !currentTeam?.isExample ? prefix + '/employees/' + employee + '/grants' : null,
    revision,
  )
  function chooseApplication(id: string) {
    setApp(id)
    setTool('')
    setMcpChoice(undefined)
  }
  const mutate = async (path: string, method: string, body?: unknown) => {
    setBusy(true)
    setError('')
    try {
      await teamRequest(path, method, body)
      setRevision((n) => n + 1)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const picked = team?.resources.find((r) => r.id === app)?.resource
  const usesMcpCatalog =
    picked?.kind === 'application' &&
    picked.definition.transport === 'mcp' &&
    (picked.definition.mcpTransport === 'stdio' ||
      picked.definition.mcpTransport === 'streamable-http' ||
      !!data?.resources.find((r) => r.id === app)?.bindings.connection)
  const discovered = useBusinessRead<McpInventoryView>(
    employee && usesMcpCatalog ? mcpToolsPath(selected, app) : null,
    revision,
    true,
  )
  const observed = discovered.data?.tools.find((item) => item.name === tool)
  const currentChoice =
    !!observed &&
    !!mcpChoice &&
    !!discovered.data &&
    sameMcpTool(mcpChoice, catalogToolIdentity(discovered.data, observed))
  const bindingNames = {
    account: c('员工账号', 'Employee account'),
    model: c('模型', 'Model'),
    connection: c('应用连接', 'Application connection'),
    collector: c('采集身份', 'Collector identity'),
    program: c('已安装程序', 'Installed program'),
  }
  const missingLabel = (reason: string) => {
    if (reason === 'skill:directory') return t('task.skill.directoryRequired')
    if (reason === 'mcp:catalog') return t('mcp.inventory.unverified')
    if (reason.startsWith('binding:'))
      return bindingNames[reason.slice(8) as keyof typeof bindingNames] ?? reason
    if (reason === 'environment:offline') return c('团队执行环境离线', 'Team environment offline')
    if (reason === 'employee:paused') return c('负责员工尚未启用', 'Assigned employee paused')
    if (reason.startsWith('dependency:')) {
      const ref = reason.slice('dependency:'.length)
      return (
        c('需先准备', 'Prepare first') +
        ' · ' +
        (team?.resources.find((r) => versionKey(r.resource) === ref)?.resource.title ?? ref)
      )
    }
    return reason
  }
  return (
    <TeamStaffLayout entry={currentTeam ? (target ?? currentTeam.id) : null}>
      {detaching && detaching.team === selected && (
        <SkillDetach
          selected={detaching}
          session={owner.sessionId}
          close={() => setDetaching(undefined)}
          done={() => {
            setDetaching(undefined)
            selectEntry(detaching.team)
            refresh()
          }}
        />
      )}
      <header className={staff.pageHead}>
        <a className={staff.backLink} href={returnLink}>
          <ArrowLeft size={16} aria-hidden />
          {t(returnsToTeams ? 'teamDirectory.byTeam' : 'teamDirectory.byEmployee')}
        </a>
        <div className={staff.headingRow}>
          <div className={staff.identity}>
            {who && <EmployeeAvatar avatarKey={who.avatarKey ?? undefined} size="lg" />}
            <div>
              <h1 tabIndex={-1}>{title ?? t('navigation.v2.colleagues')}</h1>
              {who && (
                <>
                  <div className={staff.identityMeta}>
                    <span>{currentTeam?.name}</span>
                    <StatusLabel
                      label={t(
                        who.status === 'active'
                          ? 'team.roster.status.active'
                          : who.status === 'paused'
                            ? 'team.roster.status.paused'
                            : 'team.roster.status.retired',
                      )}
                      mark={
                        who.status === 'active'
                          ? 'enabled'
                          : who.status === 'paused'
                            ? 'paused'
                            : 'retired'
                      }
                      tone={who.status === 'active' ? 'good' : 'muted'}
                    />
                  </div>
                  <p>{who.duties}</p>
                </>
              )}
            </div>
          </div>
          <label className={staff.teamPicker}>
            <span>{c('业务团队', 'Business team')}</span>
            <select
              aria-label={c('业务团队', 'Business team')}
              value={selected}
              onChange={(e) => selectEntry(e.target.value)}
            >
              {selected && !teams.some((row) => row.id === selected) && (
                <option value={selected} disabled={!currentTeam}>
                  {currentTeam?.name ??
                    (selectionError
                      ? c('无法读取所选团队', 'Selected team unavailable')
                      : c('正在读取所选团队…', 'Loading selected team…'))}
                </option>
              )}
              {teams.map((r) => (
                <option value={r.id} key={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {currentTeam && !employeeTarget && !applicationTarget && !resourceTarget && (
          <div className={staff.teamActions}>
            <TeamPinButton owner={owner} target={{ team: currentTeam.id, section: 'employees' }} />
            {!currentTeam.isExample && (
              <BusinessTeamOrganization
                key={owner.sessionId + currentTeam.id}
                team={currentTeam.id}
                scope={owner.sessionId + ':' + owner.workspace.id}
                revision={revision}
                editing={route.get('coordinator') === currentTeam.id}
                edit={(open) => {
                  const next = new URLSearchParams(route)
                  next.set('team', currentTeam.id)
                  if (open) next.set('coordinator', currentTeam.id)
                  else next.delete('coordinator')
                  location.hash = 'employees?' + next
                }}
              />
            )}
          </div>
        )}
      </header>
      {error && <p role="alert">{error}</p>}
      {(selectionError || directory.error) && (
        <div>
          <RequestStatus error={selectionError ?? directory.error} />
          <button type="button" onClick={refresh}>
            {t('common.retry')}
          </button>
        </div>
      )}
      {currentTeam &&
        data &&
        ((employeeTarget && !who) ||
          (applicationTarget && !usable) ||
          (resourceTarget && !data.resources.some((r) => r.id === resourceTarget))) && (
          <p role="alert">{c('该条目已不可用', 'This entry is no longer available')}</p>
        )}
      {team && currentTeam && data && (
        <>
          {who && (
            <div className={staff.personal}>
              <EmployeeDetail
                key={owner.sessionId + ':' + who.id}
                context={{ team, person: who, ready: data, accounts }}
                session={owner.sessionId}
                revision={revision}
                refresh={refresh}
              />
            </div>
          )}
          {data.resources
            .filter((r) => r.id === edit)
            .map((r) => (
              <section key={r.id} className={css.panel + ' ' + staff.settingsPanel}>
                <h2>{t('task.rail.runtime')}</h2>
                {team.isExample && (
                  <StatusLabel
                    label={
                      r.missing.length ? c('待配置', 'Needs configuration') : c('已就绪', 'Ready')
                    }
                    mark={r.missing.length ? 'waiting' : 'complete'}
                    tone={r.missing.length ? 'muted' : 'good'}
                  />
                )}
                {selectedResource?.id === r.id &&
                  selectedResource.resource.kind === 'application' &&
                  selectedResource.resource.definition.program && (
                    <>
                      <ApplicationProgramNotice
                        program={selectedResource.resource.definition.program}
                        tools={selectedResource.resource.definition.tools}
                      />
                      {!team.isExample && (
                        <ApplicationProgramPreparation
                          key={selectedResource.versionId + ':' + r.id}
                          team={team.id}
                          teamName={team.name}
                          session={owner.sessionId}
                          resource={r.id}
                          version={selectedResource.versionId}
                          definitionDigest={selectedResource.digest}
                          program={selectedResource.resource.definition.program}
                          revision={revision}
                          refresh={refresh}
                        />
                      )}
                    </>
                  )}
                {selectedResource?.id === r.id && selectedResource.resource.kind === 'skill' && (
                  <>
                    <p>
                      {selectedResource.resource.source}/{selectedResource.resource.key} ·{' '}
                      {selectedResource.resource.version}
                    </p>
                    <small>
                      {t('market.skill.status.contentHash', { hash: selectedResource.digest })}
                    </small>
                    {selectedResource.resource.definition.directory ? (
                      <>
                        <p>
                          {t('market.skill.files')} ·{' '}
                          {selectedResource.resource.definition.directory.fileCount}
                        </p>
                        <p>
                          <small>
                            SHA-256 {selectedResource.resource.definition.directory.digest}
                          </small>
                        </p>
                        <a
                          href={
                            '#market?' +
                            new URLSearchParams(
                              r.skillEditionId
                                ? { type: 'skill', localSkill: r.skillEditionId }
                                : {
                                    type: 'skill',
                                    q: selectedResource.resource.definition.directory.metadata.id,
                                  },
                            )
                          }
                        >
                          {t('market.skill.fixedSource')}
                        </a>
                      </>
                    ) : (
                      <ol>
                        {selectedResource.resource.definition.steps.map((step, index) => (
                          <li key={index}>{step}</li>
                        ))}
                      </ol>
                    )}
                    {!team.isExample && !selectedResource.resource.definition.program && (
                      <button
                        type="button"
                        onClick={() =>
                          setDetaching({
                            team: team.id,
                            teamName: team.name,
                            resource: r.id,
                            version: selectedResource.versionId,
                            title: r.title,
                          })
                        }
                      >
                        {t('market.skill.detach')}
                      </button>
                    )}
                  </>
                )}
                {r.missing.length > 0 && (
                  <ul className={staff.requirements}>
                    {r.missing.map((m) => (
                      <li key={m}>{missingLabel(m)}</li>
                    ))}
                  </ul>
                )}
                {selectedResource?.id === r.id && (remoteMcp || !!mcpDefinition?.program) && (
                  <>
                    {!team.isExample && (
                      <TeamMcpStatus team={team.id} app={r.id} revision={revision} />
                    )}
                    <p>
                      <a href={mcpLink(selected, r.id)}>
                        {t(
                          remoteMcp
                            ? 'mcp.setup.configure'
                            : 'market.catalog.connector.testConnection',
                        )}{' '}
                        · MCP
                      </a>
                    </p>
                  </>
                )}
                {selectedResource?.id === r.id &&
                  selectedResource.resource.kind === 'application' &&
                  selectedResource.resource.definition.authentication === 'oauth' && (
                    <p>
                      <a
                        href={
                          '#settings?section=application-oauth&application=' +
                          encodeURIComponent(r.id)
                        }
                      >
                        {t('market.application.auth.oauth2')}
                      </a>
                    </p>
                  )}
                {!team.isExample &&
                  (['account', 'model', 'connection', 'collector'] as const)
                    .filter(
                      (k) =>
                        !(remoteMcp && selectedResource?.id === r.id && k === 'connection') &&
                        (r.missing.includes('binding:' + k) ||
                          k in r.bindings ||
                          (k === 'model' && r.inheritedModelId)),
                    )
                    .map((k) => (
                      <label key={k}>
                        {bindingNames[k]}{' '}
                        <select
                          aria-label={bindingNames[k]}
                          disabled={busy}
                          value={r.bindings[k] ?? ''}
                          onChange={(e) => {
                            if (e.target.value || k === 'model')
                              void mutate(prefix + '/resources/' + r.id + '/bindings', 'PUT', {
                                type: k,
                                reference: e.target.value || null,
                              })
                          }}
                        >
                          <option value="">
                            {k === 'model'
                              ? [
                                  t('workspaceModel.inherit'),
                                  accounts.find((a) => a.id === r.inheritedModelId)?.name,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')
                              : t('market.forms.recipe.needsConfiguration')}
                          </option>
                          {accounts
                            .filter((a) => a.kind === k && (a.active || a.id === r.bindings[k]))
                            .map((a) => (
                              <option key={a.id} value={a.id} disabled={!a.active}>
                                {a.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    ))}
                {!team.isExample && (r.kind === 'employee-template' || r.kind === 'plan') && (
                  <button
                    disabled={busy || (!r.enabled && r.missing.length > 0)}
                    type="button"
                    onClick={() =>
                      void mutate(prefix + '/resources/' + r.id + '/enabled', 'PUT', {
                        enabled: !r.enabled,
                        ...(r.assigneeRevision
                          ? { expectedAssigneeRevision: r.assigneeRevision }
                          : {}),
                        ...(r.kind === 'plan' && !r.enabled
                          ? { initialTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone }
                          : {}),
                      })
                    }
                  >
                    {r.enabled ? c('暂停', 'Pause') : c('启用', 'Enable')}
                  </button>
                )}
              </section>
            ))}
          {who && !team.isExample && (
            <MemoryPanel
              key={'memory:' + who.id}
              owner={owner}
              onSessionRefresh={onSessionRefresh}
              scope={{ kind: 'employee', id: who.id }}
              readers={[{ id: who.id, name: who.name, teamId: team.id }]}
            />
          )}
          {who && !team.isExample && (
            <EmployeeRecordGrants
              key={who.id}
              session={owner.sessionId}
              team={team}
              employee={who.id}
            />
          )}
          {who && !team.isExample && (
            <section className={css.panel + ' ' + staff.settingsPanel}>
              <h3>
                {who.name} · {c('工具授权', 'Tool grants')}
              </h3>
              <label>
                {c('应用', 'Application')}{' '}
                <select
                  ref={applicationField}
                  aria-label={c('应用', 'Application')}
                  value={app}
                  onChange={(e) => chooseApplication(e.target.value)}
                >
                  <option value="">{t('business.records.choose')}</option>
                  {team.resources
                    .filter((r) => r.resource.kind === 'application')
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.resource.title}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                {c('工具', 'Tool')}{' '}
                <select
                  aria-label={c('工具', 'Tool')}
                  value={usesMcpCatalog && !currentChoice ? '' : tool}
                  onChange={(e) => {
                    const name = e.target.value,
                      item = discovered.data?.tools.find((row) => row.name === name)
                    setTool(name)
                    setMcpChoice(
                      item && discovered.data
                        ? catalogToolIdentity(discovered.data, item)
                        : undefined,
                    )
                  }}
                >
                  <option value="">{t('business.records.choose')}</option>
                  {usesMcpCatalog &&
                    discovered.data?.tools.map((item) => (
                      <option key={item.name} value={item.name}>
                        {item.title === item.name ? item.name : item.title + ' · ' + item.name}
                      </option>
                    ))}
                  {!usesMcpCatalog &&
                    picked?.kind === 'application' &&
                    picked.definition.tools.map((v) => (
                      <option key={v.key} value={v.key}>
                        {v.title}
                      </option>
                    ))}
                </select>
              </label>
              {usesMcpCatalog && mcpChoice && discovered.data && !currentChoice && (
                <p role="status">{t('mcp.inventory.reselect')}</p>
              )}
              {usesMcpCatalog && currentChoice && observed && (
                <McpToolDetails key={observed.digest} tool={observed} />
              )}
              <label>
                {c('调用账号', 'Calling account')}{' '}
                <select
                  aria-label={c('调用账号', 'Calling account')}
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                >
                  <option value="">{t('business.records.choose')}</option>
                  {accounts
                    .filter((a) => a.kind === 'account' && a.active)
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                </select>
              </label>
              <button
                key={JSON.stringify([selected, employee, app, tool, account])}
                disabled={busy || !app || !tool || !account || (usesMcpCatalog && !currentChoice)}
                type="button"
                {...grantPress}
                onClick={() =>
                  void mutate(prefix + '/employees/' + employee + '/grants', 'POST', {
                    applicationId: app,
                    tool,
                    accountId: account,
                    ...(usesMcpCatalog && currentChoice ? { mcp: mcpChoice } : {}),
                  })
                }
              >
                {c('授予工具权限', 'Grant tool access')}
              </button>
              <ul>
                {applicationGrants.data?.grants
                  .filter((g) => !g.revokedAt)
                  .map((g) => (
                    <li key={g.id}>
                      {g.tool} · {accounts.find((a) => a.id === g.accountId)?.name}
                      {team.resources.some(
                        ({ id, resource }) =>
                          id === g.applicationId &&
                          resource.kind === 'application' &&
                          (resource.definition.transport === 'http' ||
                            (resource.definition.transport === 'mcp' &&
                              resource.definition.mcpTransport !== 'stdio')),
                      ) && (
                        <details>
                          <summary>
                            {c('为此工具授权其他连接', 'Authorize other connections for this tool')}
                          </summary>
                          {accounts
                            .filter(
                              (value) =>
                                value.kind === 'connection' &&
                                value.active &&
                                value.id !==
                                  data?.resources.find((entry) => entry.id === g.applicationId)
                                    ?.bindings.connection,
                            )
                            .map((target) => (
                              <label key={target.id}>
                                <input
                                  type="checkbox"
                                  checked={g.connectionIds?.includes(target.id) ?? false}
                                  disabled={busy}
                                  onChange={(event) =>
                                    void mutate(
                                      prefix +
                                        '/employees/' +
                                        employee +
                                        '/grants/' +
                                        g.id +
                                        '/connections/' +
                                        target.id,
                                      'PUT',
                                      { allowed: event.currentTarget.checked },
                                    )
                                  }
                                />
                                {target.name}
                              </label>
                            ))}
                        </details>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void mutate(
                            prefix + '/employees/' + employee + '/grants/' + g.id,
                            'DELETE',
                          )
                        }
                      >
                        {c('撤销授权', 'Revoke grant')}
                      </button>
                    </li>
                  ))}
              </ul>
              {!applicationGrants.data && <RequestStatus error={applicationGrants.error} />}
              <EmployeeProgramGrants
                team={team}
                employee={employee}
                session={owner.sessionId}
                applicationAccess={{
                  grants: applicationGrants.data?.grants,
                  accounts,
                  revision,
                  select: (id) => {
                    chooseApplication(id)
                    setAccount('')
                    applicationField.current?.focus()
                  },
                }}
              />
            </section>
          )}
        </>
      )}
      <TeamStaffContext key={selected} focused={!!target}>
        <div className={staff.teamSection}>
          {currentTeam && !currentTeam.isExample && !currentTeam.archivedAt && (
            <EmployeeCreateEntry
              key={'hire-' + currentTeam.id}
              session={owner.sessionId + ':' + owner.workspace.id}
              teams={[currentTeam]}
              selected={currentTeam.id}
            />
          )}
          {currentTeam && (
            <TeamEmployeeRoster
              key={'roster:' + currentTeam.id}
              team={currentTeam}
              selected={employeeTarget}
              showRetired={showRetired}
              sort={sort}
              onSort={(value) => {
                const next = new URLSearchParams(route)
                next.set('team', currentTeam.id)
                if (value === 'name') next.delete('sort')
                else next.set('sort', value)
                setWorkbenchHash('#employees?' + next, 'push', history.state)
              }}
              status={status}
              query={rosterQuery}
              session={owner.sessionId}
              revision={revision}
              refresh={refresh}
              onEmployee={(id) => selectEntry(currentTeam.id, 'employee', id)}
              onFilter={(value, text, replace) => {
                const next = new URLSearchParams({ team: currentTeam.id })
                if (value !== 'all') next.set('status', value)
                if (text) next.set('q', text)
                if (sort !== 'name') next.set('sort', sort)
                if (showRetired) next.set('retired', 'show')
                setWorkbenchHash('#employees?' + next, replace ? 'replace' : 'push', history.state)
              }}
              onToggleRetired={() => {
                const next = new URLSearchParams(route)
                next.set('team', currentTeam.id)
                if (showRetired) next.delete('retired')
                else next.set('retired', 'show')
                setWorkbenchHash('#employees?' + next, 'push', history.state)
              }}
            />
          )}
        </div>
        {team && currentTeam && data && (
          <section className={staff.readiness}>
            <h2>{c('团队准备', 'Team readiness')}</h2>
            <ul className={staff.resources}>
              {data.resources.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => selectEntry(selected, 'resource', r.id)}>
                    <span>{r.title}</span>
                    <small>
                      {r.missing.length
                        ? c('待配置', 'Needs configuration')
                        : r.kind === 'application'
                          ? t('teamConfiguration.appAdoption.ready')
                          : c('已就绪', 'Ready')}
                    </small>
                    <ChevronRight size={15} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {team && currentTeam && data && (
          <>
            {!team.isExample && (
              <nav className={staff.teamLinks} aria-label={t('teamDirectory.title')}>
                <a href={projectLink(null, team.id)}>{t('project.staffing.teamProjects')}</a>
                <a
                  href={businessLink(new URLSearchParams(), {
                    team: team.id,
                    section: 'groups',
                    archived: team.archivedAt ? 'yes' : null,
                  })}
                >
                  {t('project.groups')}
                </a>
              </nav>
            )}
            <dl className={teamCss.facts}>
              <dt>{c('默认执行环境', 'Default execution environment')}</dt>
              <dd>
                {t('place.containerName')} ·{' '}
                {data.online ? c('在线', 'Online') : c('离线', 'Offline')}
              </dd>
            </dl>
            {!team.isExample && (
              <details className={teamCss.notice} key={'export:' + team.id}>
                <summary>{t('market.industry.export.title')}</summary>
                <IndustryExport teamId={team.id} />
                <a href={authoringLink(team.id, 'employees')}>{t('resourceDraft.create')}</a>
              </details>
            )}
            {!team.isExample && <TeamRules key={'rules:' + team.id} team={team} />}
            {!team.isExample && !data.online && (
              <details className={teamCss.notice}>
                <summary>{c('准备团队容器', 'Prepare the team container')}</summary>
                <p>
                  {c('在运行此部署的电脑上执行', 'Run on the computer hosting this deployment')}
                </p>
                <code>{prepareTeamCommand(team.id, data.nativeInstallation)}</code>
              </details>
            )}
          </>
        )}
      </TeamStaffContext>
    </TeamStaffLayout>
  )
}
