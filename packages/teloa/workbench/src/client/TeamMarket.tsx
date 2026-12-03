import { TeamPackageHeader } from './market-preparation/TeamPackageHeader.tsx'
import { CreateExampleTeam } from './TeamExample.tsx'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouteQuery } from './route-query.ts'
import clsx from 'clsx'
import {
  ArrowLeft,
  Boxes,
  Search,
  Blocks,
  Upload,
  SlidersHorizontal,
  Plus,
  Info,
  RefreshCw,
  PackageCheck,
} from 'lucide-react'
import { EmployeeAdoptionLinks } from './employees/EmployeeAdoptionLinks.tsx'
import { authoringLink } from './resource-drafts/links.ts'
import {
  versionKey,
  defaultMarketCategoryConfiguration,
  type CatalogEntry,
  type LocalSkillSummary,
  type MarketDirectory,
  type MarketListing,
  type PreparationInput,
  type ResourceRef,
  type TeamPreview,
  type TeamPreparationReceipt,
  type TeamDetail,
  teamExampleInfo,
} from '@teloa/protocol'
import { useI18n } from './i18n/provider.tsx'
import { ApplicationProgramNotice } from './applications/ApplicationProgramNotice.tsx'
import { MarketModuleNavigation } from './MarketModuleNavigation.tsx'
import { AtomicSkillImport } from './skills/AtomicSkillImport.tsx'
import { LocalSkillDetails } from './skills/LocalSkillDetails.tsx'
import { McpConnectionView, mcpLink } from './applications/McpConnectionView.tsx'
import { CustomMcpAppEntry } from './applications/CustomMcpAppEntry.tsx'
import { MaintenancePage } from './extensions/MaintenancePage.tsx'
import type { TeamMcpApplication } from '@teloa/protocol'
import { useBusinessRead } from './business/read.tsx'
import { InstalledApplications } from './extensions/InstalledApplications.tsx'
import moduleCss from './MarketModuleDirectory.module.css'
import {
  directoryKind,
  directoryQuery,
  marketLink,
  marketView,
  resourceKinds,
} from './market-categories/catalog-view.ts'
import { Tooltip } from './conversation/primitives/Tooltip.tsx'
import './conversation/design-platform.css'
import { MarketFilterBar } from './market-categories/MarketFilterBar.tsx'
import { useMarketCategories } from './market-categories/settings-api.ts'
import { useMarketNavigation } from './market-categories/directory-navigation.ts'
import type { DirectoryOwner } from './work/directory-data.ts'
import { IndustryExport } from './IndustryExport.tsx'
import { MarketEntryCard, MarketCardGrid, MarketTemplateDetails } from './MarketDirectoryLayout.tsx'
import {
  MarketPublicationDetail,
  MarketPublicationCards,
  publicationText,
} from './MarketPublication.tsx'
import { IndustryResourceBrowser } from './IndustryResourceBrowser.tsx'
import { PackageRulePreview } from './work/handoffs/RuleDetails.tsx'
import { PackagePresentations } from './presentation/Summary.tsx'
import {
  checkPreparationTarget,
  findPreparation,
  teamApi,
  teamRequest,
  TeamRequestError,
} from './teams-client.ts'
import { preparationKey, usePreparationRequests } from './market-preparation/requests.ts'
import { PreparationRecovery } from './market-preparation/PreparationRecovery.tsx'
import { IndustryUpdatePreview } from './market-preparation/IndustryUpdatePreview.tsx'
import css from './MarketPage.module.css'
import rows from './MarketUnifiedList.module.css'
import detail from './market-preparation/TeamPackageDetail.module.css'
import staff from './team-directory/TeamStaff.module.css'

type Source = PreparationInput['source']
type Target = PreparationInput['target']
type TeamOption = Pick<TeamDetail, 'id' | 'name' | 'isGeneral' | 'isExample'>
const noTeams: TeamOption[] = []
const copyRef = ({ kind, source, key, version }: ResourceRef) => ({ kind, source, key, version })
const initialCategories = defaultMarketCategoryConfiguration()
export default function TeamMarket({ owner }: { owner: DirectoryOwner }) {
  const { t, locale, number: formatNumber } = useI18n()
  const missingVersionMessage = t('market.preparation.versionGone')
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]),
    [catalogReady, setCatalogReady] = useState(false),
    [catalogError, setCatalogError] = useState(''),
    [market, setMarket] = useState<MarketDirectory | null>(null),
    [publication, setPublication] = useState<MarketListing | null>(null)
  const [refresh, setRefresh] = useState(0)
  const teamDirectory = useBusinessRead<{ teams: TeamOption[] }>('/api/teams', refresh, true)
  const teams = teamDirectory.data?.teams ?? noTeams
  const [source, setSource] = useState<Source | null>(null)
  const categories = useMarketCategories(owner)
  const route = useRouteQuery('market')
  const kind = directoryKind(route.get('type')),
    query = route.get('q') ?? '',
    industry = route.get('industry'),
    fn = route.get('fn')
  const requestedTeam = kind === 'employees' ? route.get('hireTeam') : null
  const hireTeam = requestedTeam
    ? teams.find((row) => row.id === requestedTeam && !row.isExample)
    : undefined
  const [importingSkill, setImportingSkill] = useState<'market' | 'apps' | null>(null)
  const importMenu = useRef<HTMLDetailsElement>(null)
  function fromImportMenu(action: () => void) {
    if (importMenu.current) {
      importMenu.current.querySelector('summary')?.focus()
      importMenu.current.open = false
    }
    action()
  }
  const [skillRevision, setSkillRevision] = useState(0)
  const localSkill = route.get('localSkill')
  const mcpTeam = route.get('mcpTeam'),
    mcpApp = route.get('mcpApplication')
  function openMcpCreator() {
    const params = directoryQuery(route)
    params.set('createMcp', '1')
    location.hash = marketLink(params)
  }
  const allKinds = kind === 'all'
  const includesApplications = kind === 'apps' || allKinds
  const includesSkills = kind === 'skill' || allKinds
  const installedMcp = useBusinessRead<{ items: TeamMcpApplication[] }>(
    includesApplications ? '/api/mcp-applications' : null,
    refresh,
    true,
  )
  const savedSkills = useBusinessRead<{ items: LocalSkillSummary[] }>(
    includesSkills ? '/api/skill-library' : null,
    skillRevision,
    true,
  )
  const catalogComplete =
    catalogReady &&
    !catalogError &&
    (!includesApplications || !!installedMcp.data) &&
    (!includesSkills || !!savedSkills.data)
  function skillLink(id: string) {
    const params = directoryQuery(route)
    params.set('localSkill', id)
    return marketLink(params)
  }
  function officialLink(entry: CatalogEntry, resource?: ResourceRef) {
    const params = directoryQuery(route)
    params.set('source', entry.source)
    params.set('package', entry.key)
    params.set('version', entry.version)
    if (resource) params.set('resource', versionKey(resource))
    return marketLink(params)
  }
  function publicationLink(entry: MarketListing) {
    const params = directoryQuery(route)
    params.set('publication', entry.id)
    params.set('version', entry.version)
    return marketLink(params)
  }
  const listing = useMemo(
    () =>
      categories.data || (!industry && !fn)
        ? marketView(
            catalog,
            market,
            kind,
            query,
            { industry, fn },
            categories.data ?? initialCategories,
            locale,
            t,
            savedSkills.data?.items,
            installedMcp.data?.items,
          )
        : null,
    [
      catalog,
      market,
      kind,
      query,
      industry,
      fn,
      categories.data,
      locale,
      t,
      savedSkills.data,
      installedMcp.data,
    ],
  )
  function updateDirectory(values: Record<string, string | null>) {
    const params = directoryQuery(route)
    for (const [key, value] of Object.entries(values))
      if (value) params.set(key, value)
      else params.delete(key)
    if (params.get('type') !== 'employees') params.delete('hireTeam')
    if (params.get('type') !== 'apps' || params.get('applicationView') !== 'installed') {
      params.delete('applicationView')
      params.delete('applicationAfter')
    }
    history.replaceState(history.state, '', marketLink(params))
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  }
  const [full, setFull] = useState<TeamPreview | null>(null),
    [preview, setPreview] = useState<TeamPreview | null>(null),
    [name, setName] = useState('')
  const [retryPreview, setRetryPreview] = useState<{
    source: Source
    label: string
    resource: ResourceRef | undefined
    team: string | undefined
  } | null>(null)
  const [teamId, setTeamId] = useState(''),
    [selected, setSelected] = useState<ResourceRef[]>([]),
    [another, setAnother] = useState(false)
  const [receipt, setReceipt] = useState<TeamPreparationReceipt | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const requestScope =
    'teloa:pending:' + owner.sessionId + ':' + owner.workspace.id + ':preparation'
  const requests = usePreparationRequests(requestScope)
  const fileInput = useRef<HTMLInputElement>(null),
    sequence = useRef(0)
  useEffect(
    () => () => {
      sequence.current++
    },
    [requestScope],
  )
  useEffect(() => {
    const controller = new AbortController()
    void teamApi
      .catalog(controller.signal)
      .then((index) => {
        if (!controller.signal.aborted) {
          setCatalog(index.teams)
          setCatalogReady(true)
          setCatalogError('')
          setMarket(index.market)
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setCatalogError(e.message)
      })
    return () => controller.abort()
  }, [refresh])
  const browse = useCallback(
    async (s: Source, initial: string, picked?: ResourceRef, destination?: string) => {
      const number = ++sequence.current
      setError('')
      setRetryPreview(null)
      setBusy(true)
      setReceipt(null)
      setPublication(null)
      setSource(s)
      setTeamId('')
      setSelected([])
      setAnother(false)
      setFull(null)
      setPreview(null)
      try {
        const view = await teamApi.preview({
          source: s,
          target: { mode: 'new-team', name: initial },
        })
        if (sequence.current !== number) return
        setName(view.title)
        setFull(view)
        setPreview(destination ? null : view)
        if (destination) {
          const employees = view.resources.filter((row) => row.kind === 'employee-template')
          setTeamId(destination)
          setSelected(
            picked ? [copyRef(picked)] : employees.length === 1 ? [copyRef(employees[0]!)] : [],
          )
        }
      } catch (e) {
        if (sequence.current !== number) return
        const message = (e as Error).message
        if (s.kind === 'file' && message === 'invalid_package_json') {
          setError(t('market.preparation.invalidJson'))
        } else if (s.kind === 'file' && message === 'invalid_team_package') {
          setError(t('market.preparation.invalidPackage'))
        } else {
          setError(message)
        }
        if (!(e instanceof TeamRequestError) || e.status >= 500 || [408, 429].includes(e.status)) {
          setRetryPreview({ source: s, label: initial, resource: picked, team: destination })
        }
      } finally {
        if (sequence.current === number) setBusy(false)
      }
    },
    [t],
  )
  const importLocalFile = async (input: HTMLInputElement) => {
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    const selection = ++sequence.current
    if (file.size > 900000) {
      setError(t('market.preparation.fileTooLarge'))
      return
    }
    setError('')
    const current = () => sequence.current === selection && input.isConnected
    let document: string
    try {
      document = await file.text()
    } catch {
      if (current()) setError(t('market.preparation.readFailed'))
      return
    }
    if (current()) await browse({ kind: 'file', document }, file.name)
  }
  const example = route.get('example'),
    publicationId = route.get('publication'),
    packageKey = route.get('package'),
    resourceKey = route.get('resource'),
    edition = route.get('version'),
    packageSource = route.get('source')
  const directory = useMarketNavigation(
    owner.sessionId,
    marketLink(directoryQuery(route)),
    !source && !publication && !localSkill && !(mcpTeam && mcpApp),
  )
  const openedCatalogTarget = useRef('')
  const clearPreview = useCallback(() => {
    sequence.current++
    setBusy(false)
    setSource(null)
    setPublication(null)
    setReceipt(null)
    setFull(null)
    setPreview(null)
    setRetryPreview(null)
    setError('')
  }, [])
  useEffect(() => {
    openedCatalogTarget.current = ''
    clearPreview()
    if (!example) return
    const controller = new AbortController()
    void teamRequest<unknown>(
      '/api/team-examples/' + encodeURIComponent(example),
      'GET',
      undefined,
      controller.signal,
    )
      .then((raw) => {
        if (controller.signal.aborted) return
        const info = teamExampleInfo.safeParse(raw)
        if (!info.success || info.data.teamId !== example)
          throw Error(t('task.directory.responseMismatch'))
        const ref = info.data.package
        return browse({ kind: 'official', ...ref, bundled: true }, ref.key)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message)
      })
    return () => controller.abort()
  }, [
    example,
    publicationId,
    packageKey,
    resourceKey,
    edition,
    packageSource,
    requestedTeam,
    browse,
    clearPreview,
  ])
  useEffect(() => {
    if (!catalogReady || example || (!publicationId && !packageKey)) return
    if (requestedTeam && !hireTeam) return
    if (packageKey && resourceKey && !teamDirectory.data) return
    const targetKey = JSON.stringify([
      publicationId,
      packageKey,
      resourceKey,
      packageSource,
      edition,
      requestedTeam,
    ])
    const alreadyOpen = openedCatalogTarget.current === targetKey
    if (publicationId) {
      const match = market?.entries.find(
        (row) => row.id === publicationId && row.version === edition,
      )
      if (match) {
        openedCatalogTarget.current = targetKey
        if (alreadyOpen) setPublication((current) => (current ? match : current))
        else setPublication(match)
        return
      }
    } else {
      const match = catalog.find(
        (row) => row.key === packageKey && row.source === packageSource && row.version === edition,
      )
      const resource = match?.resources.find((row) => versionKey(row) === resourceKey)
      if (match && (resourceKey === null || resource)) {
        if (alreadyOpen) return
        openedCatalogTarget.current = targetKey
        void browse(
          {
            kind: 'official',
            source: match.source,
            key: match.key,
            version: match.version,
            ...(match.review === 'bundled' ? { bundled: true } : {}),
          },
          match.title,
          resource,
          hireTeam?.id ?? (resource ? teams.find((row) => !row.isExample)?.id : undefined),
        )
        return
      }
    }
    if (receipt) return
    clearPreview()
    setError(missingVersionMessage)
  }, [
    catalogReady,
    requestedTeam,
    hireTeam,
    receipt,
    example,
    publicationId,
    packageKey,
    resourceKey,
    packageSource,
    edition,
    catalog,
    market,
    teamDirectory.data,
    teams,
    browse,
    clearPreview,
    missingVersionMessage,
  ])
  const reset = () => {
    directory.back()
    clearPreview()
  }
  const target: Target = teamId
    ? { mode: 'add-resources', teamId, selected }
    : { mode: 'new-team', name: name.trim() }
  useEffect(() => {
    if (!source || !full) return
    if (!teamId) {
      setPreview(full)
      return
    }
    setPreview(null)
    if (!selected.length) return
    const controller = new AbortController()
    void teamApi
      .preview({ source, target: { mode: 'add-resources', teamId, selected } }, controller.signal)
      .then((x) => {
        if (!controller.signal.aborted) setPreview(x)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message)
      })
    return () => controller.abort()
  }, [teamId, selected, source, full])
  const submit = async () => {
    if (!source || !preview || preview.unavailablePlugins?.length || busy) return
    setError('')
    setBusy(true)
    const number = sequence.current
    const key = preparationKey(source.kind, preview.digest, target)
    const outstanding = requests.find(key)
    const request =
      outstanding ??
      requests.begin(
        key,
        target.mode === 'new-team'
          ? target.name
          : (teams.find((t) => t.id === target.teamId)?.name ?? preview.title),
        another,
      )
    let submitted = false
    try {
      const previous = outstanding ? await findPreparation(outstanding.id) : null
      if (sequence.current !== number) return
      submitted = !previous
      const result =
        previous ??
        (await teamApi.adopt({
          source,
          target,
          requestId: request.id,
          digest: preview.digest,
          createAnother: request.createAnother,
        }))
      if (sequence.current !== number) return
      checkPreparationTarget(result, preview.digest, target, preview.version)
      requests.finish(request.id)
      setReceipt(result)
      setRefresh((n) => n + 1)
    } catch (e) {
      if (sequence.current !== number) return
      if (e instanceof TeamRequestError && e.message === 'confirm_another_team') {
        requests.finish(request.id)
        setAnother(false)
        try {
          const current = await teamApi.preview({ source, target })
          if (sequence.current === number) {
            setFull(current)
            setPreview(current)
          }
        } catch (reason) {
          if (sequence.current === number) setError((reason as Error).message)
          return
        }
        if (sequence.current === number) setError(t('market.preparation.otherTeam'))
      } else {
        if (
          submitted &&
          e instanceof TeamRequestError &&
          [400, 403, 404, 409, 422].includes(e.status) &&
          e.message !== 'preparation_request_conflict'
        )
          requests.finish(request.id)
        setError(
          e instanceof TeamRequestError && e.status < 500
            ? e.message
            : t('market.preparation.unknown'),
        )
      }
    } finally {
      if (sequence.current === number) setBusy(false)
    }
  }
  const choose = (ref: ResourceRef) => {
    setPreview(null)
    const key = versionKey(ref)
    setSelected((s) =>
      s.some((r) => versionKey(r) === key)
        ? s.filter((r) => versionKey(r) !== key)
        : [...s, copyRef(ref)],
    )
  }
  const visible = full?.resources.map((r) => ({ ...r, id: versionKey(r) })) ?? []
  const pendingSelection =
    source && preview
      ? requests.find(preparationKey(source.kind, preview.digest, target))
      : undefined
  if (route.get('extensionDirectory') === 'skills')
    return <MaintenancePage owner={owner} teams={teams} back={marketLink(directoryQuery(route))} />
  const installed = kind === 'apps' && route.get('applicationView') === 'installed'
  const createMenu = (
    <details ref={importMenu} className={css.toolMenu}>
      <summary
        aria-label={t('capabilityCenter.createOrImport')}
        title={t('capabilityCenter.createOrImport')}
      >
        <Plus size={15} aria-hidden="true" />
        {t('market.create.action')}
      </summary>
      <div>
        <button
          type="button"
          onClick={() =>
            fromImportMenu(() => {
              location.hash = authoringLink(null, 'market')
            })
          }
        >
          {t('market.create.team')}
        </button>
        <CreateExampleTeam />
        <button type="button" onClick={() => fromImportMenu(() => fileInput.current?.click())}>
          {t('market.import.industry')}
        </button>
        <button type="button" onClick={() => fromImportMenu(() => setImportingSkill('market'))}>
          {t('market.import.skill')}
        </button>
        <button type="button" onClick={() => fromImportMenu(openMcpCreator)}>
          {t('market.apps.createApp')}
        </button>
      </div>
    </details>
  )
  const navigation = (
    <>
      <header className={css.pageHeader}>
        <div>
          <h1>{t('market.title')}</h1>
          <p className={css.subtitle}>{t('market.subtitle')}</p>
        </div>
        <div className={css.headerActions}>
          <a
            className={css.headerAction}
            href={
              '#settings?' +
              new URLSearchParams({
                section: 'teloa-market-categories',
                directory: directoryQuery(route).toString(),
              })
            }
          >
            <SlidersHorizontal size={15} aria-hidden="true" />
            {t('market.modules.manageCategories')}
          </a>
          <button
            type="button"
            className={css.headerAction}
            aria-pressed={installed}
            onClick={() =>
              updateDirectory({
                type: 'apps',
                applicationView: 'installed',
                applicationAfter: null,
              })
            }
          >
            <Blocks size={15} aria-hidden="true" />
            {t('market.apps.mineTitle')}
          </button>
          {!installed && (
            <button
              className={css.headerAction}
              type="button"
              onClick={() => fileInput.current?.click()}
            >
              <Upload size={15} aria-hidden="true" />
              {t('market.preparation.importFile')}
            </button>
          )}
          {!installed && createMenu}
        </div>
      </header>
      <MarketModuleNavigation
        kind={kind}
        select={(v) => updateDirectory({ type: v === 'teams' ? null : v })}
      />
      {kind === 'apps' && (
        <div className={moduleCss.modes} role="group" aria-label={t('market.apps.installed.views')}>
          <button
            type="button"
            aria-pressed={!installed}
            onClick={() => updateDirectory({ applicationView: null, applicationAfter: null })}
          >
            {t('market.apps.installed.catalog')}
          </button>
          <button
            type="button"
            aria-pressed={installed}
            onClick={() =>
              updateDirectory({ applicationView: 'installed', applicationAfter: null })
            }
          >
            {t('market.installation.title')}
          </button>
        </div>
      )}
    </>
  )
  function openSkillInstallations() {
    const params = directoryQuery(route)
    params.set('extensionDirectory', 'skills')
    location.hash = marketLink(params)
  }
  return (
    <div ref={directory.page} className={css.page} aria-label={t('market.title')}>
      <div className={css.content}>
        <div className={css.container}>
          <PreparationRecovery
            key={requestScope}
            requests={requests.items}
            finish={requests.finish}
            busy={busy}
          />
          {error && (
            <p role="alert">
              {error}{' '}
              {retryPreview && (
                <button
                  type="button"
                  onClick={() =>
                    void browse(
                      retryPreview.source,
                      retryPreview.label,
                      retryPreview.resource,
                      retryPreview.team,
                    )
                  }
                >
                  {t('common.retry')}
                </button>
              )}
            </p>
          )}
          {(catalogError || teamDirectory.error) && (
            <p role="alert">
              {[catalogError, teamDirectory.error].filter(Boolean).join(' · ')}{' '}
              <button type="button" onClick={() => setRefresh((n) => n + 1)}>
                {t('common.retry')}
              </button>
            </p>
          )}
          {requestedTeam &&
            (hireTeam ? (
              <a href={'#employees?' + new URLSearchParams({ team: hireTeam.id })}>
                {t('business.more.team')} · {hireTeam.name}
              </a>
            ) : (
              teamDirectory.data && <p role="alert">{t('material.chooseTeam')}</p>
            ))}
          {source ? (
            <div className={clsx(detail.page, staff.controls)}>
              <button className={detail.back} type="button" data-market-detail-back onClick={reset}>
                <ArrowLeft size={16} aria-hidden="true" />
                {t('market.back')}
              </button>
              {busy && !full && <p role="status">{t('market.preparation.checkingContents')}</p>}
              {full && (
                <>
                  <TeamPackageHeader
                    pack={full}
                    description={catalog.find((entry) => entry.digest === full.digest)?.description}
                  />
                  {receipt ? (
                    <section className={detail.receipt} role="status">
                      <h2>{receipt.team.name}</h2>
                      <p>
                        {t('market.preparation.readyCount', {
                          count: formatNumber(receipt.team.resources.length),
                        })}
                      </p>
                      <p>{t('market.preparation.newWorkPaused')}</p>
                      {requestedTeam && receipt.teamId === teamId && (
                        <EmployeeAdoptionLinks team={receipt.team} selected={selected} />
                      )}
                      <IndustryExport key={receipt.team.id} teamId={receipt.team.id} />
                    </section>
                  ) : (
                    <MarketTemplateDetails
                      sections={[
                        {
                          id: 'resources',
                          title: t('market.preparation.contents'),
                          content: (
                            <IndustryResourceBrowser
                              asCards
                              initialSelectedId={resourceKey ?? undefined}
                              resources={visible}
                              render={(r) => (
                                <>
                                  <p>{r.description}</p>
                                  {r.program && (
                                    <ApplicationProgramNotice program={r.program} tools={r.tools} />
                                  )}
                                  {r.dependencies.length > 0 && (
                                    <section className={detail.dependencies}>
                                      <h3>{t('market.template.componentsAndDependencies')}</h3>
                                      <ul>
                                        {r.dependencies.map((dependency) => (
                                          <li key={dependency.name}>
                                            <span>
                                              {visible.find(
                                                (item) =>
                                                  item.id === versionKey(dependency.resource),
                                              )?.title ?? dependency.resource.key}
                                            </span>
                                            <small>
                                              {t(
                                                dependency.required
                                                  ? 'market.template.dependencyRequired'
                                                  : 'market.template.dependencyOptional',
                                              )}{' '}
                                              · {dependency.resource.source} /{' '}
                                              {dependency.resource.key} · v
                                              {dependency.resource.version}
                                            </small>
                                          </li>
                                        ))}
                                      </ul>
                                    </section>
                                  )}
                                </>
                              )}
                            />
                          ),
                        },
                        {
                          id: 'prepare',
                          title: t('market.preparation.prepareTeam'),
                          content: (
                            <section
                              className={detail.preparation}
                              aria-label={t('market.preparation.prepareTeam')}
                            >
                              <div className={detail.fields}>
                                <label>
                                  <span>{t('market.preparation.target')}</span>
                                  <select
                                    aria-label={t('market.preparation.target')}
                                    value={teamId}
                                    disabled={busy}
                                    onChange={(e) => {
                                      setPreview(null)
                                      setTeamId(e.target.value)
                                      setAnother(false)
                                    }}
                                  >
                                    <option value="">{t('teamDirectory.create')}</option>
                                    {teams.map((team) => (
                                      <option key={team.id} value={team.id}>
                                        {team.name}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                {!teamId && (
                                  <label>
                                    <span>{t('market.preparation.teamName')}</span>
                                    <input
                                      value={name}
                                      onChange={(e) => setName(e.target.value)}
                                      disabled={busy}
                                      required
                                    />
                                  </label>
                                )}
                              </div>
                              {teamId && (
                                <fieldset className={detail.resourceChoices} disabled={busy}>
                                  <legend>{t('market.preparation.selectResources')}</legend>
                                  <div>
                                    {visible.map((r) => (
                                      <label key={r.id}>
                                        <input
                                          type="checkbox"
                                          checked={selected.some((s) => versionKey(s) === r.id)}
                                          onChange={() => choose(r)}
                                        />
                                        <span>{r.title}</span>
                                      </label>
                                    ))}
                                  </div>
                                </fieldset>
                              )}
                              {preview && (
                                <>
                                  {preview.unavailablePlugins?.length ? (
                                    <p role="alert">
                                      {t('market.preparation.unavailableTeamPlugins')} ·{' '}
                                      {preview.unavailablePlugins.map(versionKey).join(', ')}
                                    </p>
                                  ) : null}
                                  {preview.conflicts.map((r) => (
                                    <p role="alert" key={versionKey(r)}>
                                      {t('market.preparation.versionConflict')} · {r.key}{' '}
                                      {r.version}
                                    </p>
                                  ))}
                                  <PackageRulePreview rules={preview.handoffs} />
                                  <PackagePresentations
                                    items={preview.presentations}
                                    resources={preview.resources}
                                  />
                                  {preview.missing.map((m, i) => (
                                    <p key={i}>
                                      {t('market.preparation.bindingRequired')} · {m.resource.key}{' '}
                                      {m.resource.version}
                                    </p>
                                  ))}
                                  {!teamId && preview.previous.length > 0 && (
                                    <>
                                      <IndustryUpdatePreview
                                        key={preview.digest}
                                        preview={preview}
                                      />
                                      <label className={detail.confirmAnother}>
                                        <input
                                          type="checkbox"
                                          disabled={busy}
                                          checked={another}
                                          onChange={(e) => setAnother(e.target.checked)}
                                        />
                                        {t('market.preparation.keepExisting')}
                                      </label>
                                    </>
                                  )}
                                </>
                              )}
                              <footer className={detail.actions}>
                                <span role="status">
                                  {preview ? (
                                    <>
                                      <Boxes size={16} aria-hidden="true" />
                                      {t('market.preparation.dependencyCount', {
                                        count: formatNumber(preview.resources.length),
                                      })}
                                    </>
                                  ) : teamId && selected.length > 0 && !error ? (
                                    t('market.preparation.checkingContents')
                                  ) : null}
                                </span>
                                <button
                                  type="button"
                                  disabled={
                                    !preview ||
                                    busy ||
                                    !!preview.unavailablePlugins?.length ||
                                    !!preview.conflicts.length ||
                                    (!teamId &&
                                      (!name.trim() ||
                                        (!!preview.previous.length &&
                                          !another &&
                                          !pendingSelection)))
                                  }
                                  onClick={() => void submit()}
                                >
                                  {pendingSelection
                                    ? t('market.preparation.retry')
                                    : teamId
                                      ? t('market.preparation.addSelected')
                                      : t('market.preparation.createTeam')}
                                </button>
                              </footer>
                            </section>
                          ),
                        },
                      ]}
                    />
                  )}
                </>
              )}
            </div>
          ) : installed ? (
            <>
              {navigation}
              <InstalledApplications
                owner={owner}
                filters={directoryQuery(route)}
                change={updateDirectory}
                open={directory.open}
                restoreListFocus={directory.restoreListFocus}
              />
            </>
          ) : (
            <>
              {navigation}
              <div className={moduleCss.catalogPanel}>
                <div className={css.toolRow}>
                  <label className={clsx(css.globalSearch, css.lightSearch)} data-teloa-field-shell>
                    <Search size={16} aria-hidden />
                    <input
                      type="search"
                      aria-label={t('market.search.aria')}
                      placeholder={t('market.primary.directorySearch')}
                      value={query}
                      onChange={(e) => updateDirectory({ q: e.target.value })}
                    />
                    {query && (
                      <button type="button" onClick={() => updateDirectory({ q: null })}>
                        {t('market.search.clear')}
                      </button>
                    )}
                  </label>
                  <div className={moduleCss.catalogActions}>
                    {kind === 'apps' && (
                      <>
                        <button type="button" onClick={openMcpCreator}>
                          <Plus size={16} aria-hidden />
                          {t('market.apps.createApp')}
                        </button>
                        <button type="button" onClick={() => setImportingSkill('apps')}>
                          <Upload size={16} aria-hidden />
                          {t('market.apps.importSkill')}
                        </button>
                      </>
                    )}
                    {kind === 'skill' && (
                      <button type="button" onClick={openSkillInstallations}>
                        <PackageCheck size={16} aria-hidden />
                        {t('market.installation.title')}
                      </button>
                    )}
                    <div
                      className={moduleCss.catalogUpdate}
                      role="group"
                      aria-label={t('market.catalog.official.title')}
                    >
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true)
                          setError('')
                          try {
                            const updated = await teamRequest<{
                              teams: CatalogEntry[]
                              market: MarketDirectory | null
                            }>('/api/catalog/refresh', 'POST', {})
                            setCatalog(updated.teams)
                            setCatalogReady(true)
                            setCatalogError('')
                            setMarket(updated.market)
                          } catch {
                            setError(t('market.compatibility.refreshFailed'))
                          } finally {
                            setBusy(false)
                          }
                        }}
                      >
                        <RefreshCw size={15} aria-hidden />
                        {t('market.compatibility.update')}
                      </button>
                      {market && (
                        <Tooltip
                          label={t('market.catalog.official.version', {
                            version: market.catalogVersion,
                          })}
                          side="bottom"
                          align="end"
                          openOnClick
                          portal
                        >
                          <button
                            type="button"
                            className={moduleCss.versionInfo}
                            aria-label={t('market.catalog.official.showVersion')}
                          >
                            <Info size={16} aria-hidden />
                          </button>
                        </Tooltip>
                      )}
                    </div>
                  </div>
                </div>
                {importingSkill && (
                  <AtomicSkillImport
                    owner={owner}
                    entryKey={importingSkill}
                    close={() => setImportingSkill(null)}
                    save={(r) => {
                      setImportingSkill(null)
                      setSkillRevision((n) => n + 1)
                      location.hash = skillLink(r.id)
                    }}
                  />
                )}
                {savedSkills.error && (
                  <p role="alert">
                    {savedSkills.error}{' '}
                    <button type="button" onClick={() => setSkillRevision((n) => n + 1)}>
                      {t('common.retry')}
                    </button>
                  </p>
                )}
                <input
                  ref={fileInput}
                  type="file"
                  accept="application/json,.json"
                  hidden
                  onChange={(e) => void importLocalFile(e.currentTarget)}
                />
                {categories.error && (
                  <p role="alert">
                    {categories.error}{' '}
                    <button type="button" onClick={categories.refresh}>
                      {t('market.preparation.retryCategories')}
                    </button>
                  </p>
                )}
                {categories.data && listing && (
                  <MarketFilterBar
                    configuration={categories.data}
                    rows={listing.counts}
                    filter={listing.filter}
                    choose={({ industry, fn }) => updateDirectory({ industry, fn })}
                  />
                )}
                {installedMcp.error && (
                  <p role="alert">
                    {installedMcp.error}{' '}
                    <button type="button" onClick={() => setRefresh((n) => n + 1)}>
                      {t('common.retry')}
                    </button>
                  </p>
                )}
                {listing &&
                  (listing.total > 0 ? (
                    <MarketCardGrid>
                      {listing.entries.map((row) => (
                        <MarketEntryCard
                          showKind={allKinds}
                          key={[row.source, row.key, row.version].join('/')}
                          kind="teams"
                          catalogId={row.key}
                          target={officialLink(row)}
                          title={row.title}
                          description={row.description}
                          credit={
                            t('market.catalog.solution.version') +
                            ' ' +
                            row.version +
                            ' · ' +
                            t('market.compatibility.adapted')
                          }
                          action={t('market.primary.add')}
                          open={directory.open}
                        />
                      ))}
                      {listing.mcpApplications.map((row) => (
                        <MarketEntryCard
                          showKind={allKinds}
                          key={row.teamId + '/' + row.applicationId}
                          kind="apps"
                          link
                          target={mcpLink(row.teamId, row.applicationId, directoryQuery(route))}
                          title={row.title}
                          credit={row.teamName + ' · MCP'}
                          open={directory.open}
                        />
                      ))}
                      {listing.localSkills.map((item) => (
                        <MarketEntryCard
                          showKind={allKinds}
                          key={item.id}
                          kind="skill"
                          link
                          target={skillLink(item.id)}
                          title={item.metadata.title}
                          credit={t('market.skill.import.localVersion', {
                            version: item.metadata.version,
                          })}
                          description={item.metadata.categories.join(' · ')}
                          open={directory.open}
                        />
                      ))}
                      {listing.resources.map(({ entry, resource }) => (
                        <MarketEntryCard
                          showKind={allKinds}
                          key={versionKey(resource) + '/' + entry.key}
                          kind={resourceKinds[resource.kind]}
                          target={officialLink(entry, resource)}
                          title={resource.title}
                          description={resource.description}
                          credit={
                            entry.title +
                            ' · ' +
                            resource.version +
                            ' · ' +
                            t('market.compatibility.adapted')
                          }
                          disabled={!!requestedTeam && !hireTeam}
                          open={directory.open}
                        />
                      ))}
                      <MarketPublicationCards
                        showKind={allKinds}
                        entries={listing.publications}
                        target={publicationLink}
                        select={directory.open}
                      />
                    </MarketCardGrid>
                  ) : (
                    catalogComplete && (
                      <p className={rows.empty} role="status">
                        {t('market.search.empty')}
                      </p>
                    )
                  ))}
              </div>
            </>
          )}
          {publication && (
            <MarketPublicationDetail
              key={publication.id + publication.version + publication.digest}
              scope={owner.sessionId + ':' + owner.workspace.id}
              entry={publication}
              back={reset}
              add={() => {
                if (requestedTeam && !hireTeam) {
                  setError(t('material.chooseTeam'))
                  return
                }
                const { id, version, digest } = publication
                void browse(
                  { kind: 'market', id, version, digest },
                  publicationText(publication.title, locale),
                  undefined,
                  hireTeam?.id,
                )
              }}
            />
          )}
          {localSkill && (
            <LocalSkillDetails
              key={localSkill}
              id={localSkill}
              back={marketLink(directoryQuery(route))}
              goBack={directory.back}
              teams={teams.filter((team) => !team.isExample)}
              owner={owner}
            />
          )}
          {mcpTeam && mcpApp && (
            <McpConnectionView
              key={mcpTeam + ':' + mcpApp}
              team={mcpTeam}
              app={mcpApp}
              owner={owner}
              back={marketLink(directoryQuery(route))}
              goBack={directory.back}
            />
          )}
          {route.get('createMcp') === '1' && (
            <CustomMcpAppEntry
              teams={teams.filter((team) => !team.isExample)}
              scope={owner.sessionId + ':' + owner.workspace.id}
              close={() => {
                location.hash = marketLink(directoryQuery(route))
              }}
              created={(team, app) => {
                setRefresh((n) => n + 1)
                location.hash = mcpLink(team, app, directoryQuery(route))
              }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
