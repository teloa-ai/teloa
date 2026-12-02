import { ProjectEmployees } from './ProjectEmployees.tsx'
import { ProjectConversations } from './ProjectConversations.tsx'
import { ProjectGroupLinks } from './ProjectGroupLinks.tsx'
import { useState } from 'react'
import clsx from 'clsx'
import { ArrowLeft, CalendarDays, FolderKanban, Plus, RefreshCw } from 'lucide-react'
import {
  projectStates,
  type ProjectDirectory,
  type ProjectDetail,
  type TeamDetail,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { useWorkChanges, useDirectoryPages, type DirectoryOwner } from '../work/directory-data.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { projectLink, projectMilestoneLink, useProjectRoute } from './route.ts'
import { setWorkbenchHash } from '../route-query.ts'
import { MemoryPanel } from '../memory/MemoryPanel.tsx'
import { ProjectMaterials } from './ProjectMaterials.tsx'
import { ProjectMilestones } from './ProjectMilestones.tsx'
import { ProjectRetrospectives } from './ProjectRetrospective.tsx'
import { ProjectAdjustments } from './ProjectAdjustment.tsx'
import { ProjectMilestoneDelivery } from './ProjectMilestoneDelivery.tsx'
import { ProjectApplicationConnectionSettings } from './ProjectApplicationConnections.tsx'
import { ProjectBackgroundPanel } from './ProjectBackgroundPanel.tsx'
import { ProjectPersonalPreferences } from './ProjectPersonalPreferences.tsx'
import { ProjectAttention, ProjectTasks } from './ProjectTasks.tsx'
import { ProjectMetrics, ProjectOutputs } from './ProjectOutputs.tsx'
import { ProjectEditor } from './ProjectEditor.tsx'
import { ProjectCard } from './ProjectCard.tsx'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import css from './ProjectWorkspace.module.css'

export default function ProjectsPage({
  owner,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  onSessionRefresh: () => void
}) {
  const { t } = useI18n(),
    route = useProjectRoute(),
    { revision, refresh } = useWorkChanges(owner, null, onSessionRefresh)
  const [form, setForm] = useState<'new' | ProjectDetail | null>(null)
  const [confirm, setConfirm] = useState<ProjectDetail | null>(null)
  const scope = owner.workspace.id + ':' + owner.sessionId,
    write = useWorkbenchWrite(scope, 'project')
  const teams = useBusinessRead<{ teams: Pick<TeamDetail, 'id' | 'name'>[] }>(
    '/api/teams',
    revision,
    true,
  )
  const formKey =
    'teloa:project-editor:' + scope + ':' + (route.id ?? 'new:' + (route.team ?? 'overview'))
  const { filters } = route
  const search = new URLSearchParams({ q: filters.query })
  if (filters.state) search.set('state', filters.state)
  if (route.team) search.set('team', route.team)
  const list = useDirectoryPages<ProjectDirectory['items'][number]>(
    '/api/projects?' + search,
    revision,
    { preserveVisibleRange: true },
  )
  const detail = useBusinessRead<ProjectDetail>(
    route.id ? '/api/projects/' + encodeURIComponent(route.id) : null,
    revision,
    true,
  )
  const project = detail.data?.id === route.id ? detail.data : undefined
  function open(id: string | null) {
    setConfirm(null)
    setForm(null)
    location.hash = projectLink(id, route.team, null, false, filters)
  }
  async function state(p: ProjectDetail, action: 'start' | 'archive' | 'restore') {
    const origin = location.hash
    const reason = t(
      action === 'start'
        ? 'project.staffing.start'
        : action === 'archive'
          ? 'project.archive'
          : 'project.restore',
    )
    if (
      await write.send('/api/projects/' + p.id + '/changes', {
        expectedRevision: p.revision,
        change: { kind: 'state', action, reason },
      })
    ) {
      setConfirm((current) => (current?.id === p.id ? null : current))
      refresh()
      if (action === 'archive' && location.hash === origin) open(null)
    }
  }
  const header = (
    <>
      <div className={css.detailToolbar} role="toolbar" aria-label={t('project.overview.title')}>
        <button type="button" className={css.back} onClick={() => open(null)}>
          <ArrowLeft size={16} />
          {t('project.back', { type: t('project.overview.title') })}
        </button>
        <ToolbarIconButton label={t('project.refresh')} icon={RefreshCw} onClick={refresh} />
      </div>
      {project && (
        <header className={css.detailHeader}>
          <div>
            <h1>{project.title}</h1>
            <small className={clsx(css.statePill, css['state_' + project.state])}>
              {t('project.state.' + project.state)}
            </small>
          </div>
          <div className={css.overviewActions}>
            <ProjectBackgroundPanel
              key={scope + ':' + project.id}
              project={project}
              scope={scope}
              revision={revision}
              refresh={refresh}
            >
              {(blockChanges) => (
                <>
                  <MemoryPanel
                    key={project.id}
                    owner={owner}
                    onSessionRefresh={onSessionRefresh}
                    scope={{ kind: 'project', id: project.id }}
                    readers={project.members.filter((m) => m.status === 'active')}
                    archived={project.state === 'archived'}
                    blockChanges={blockChanges}
                  />
                  <ProjectPersonalPreferences owner={owner} onSessionRefresh={onSessionRefresh} />
                </>
              )}
            </ProjectBackgroundPanel>
            {project.state === 'archived' ? (
              <button
                type="button"
                disabled={write.busy}
                onClick={() => void state(project, 'restore')}
              >
                {t('project.restore')}
              </button>
            ) : (
              <>
                <button type="button" onClick={() => setForm(project)}>
                  {t('project.edit')}
                </button>
                {project.state === 'planning' && (
                  <button
                    type="button"
                    disabled={write.busy}
                    onClick={() => void state(project, 'start')}
                  >
                    {t('project.staffing.start')}
                  </button>
                )}
                <button
                  type="button"
                  aria-label={t('project.archive')}
                  onClick={() => setConfirm(project)}
                >
                  {t('project.archive')}
                </button>
              </>
            )}
          </div>
        </header>
      )}
    </>
  )
  return (
    <section className={css.workspace} aria-label={t('project.overview.title')}>
      <ProjectEditor
        key={formKey}
        storageKey={formKey}
        projectId={route.id}
        initial={form && form !== 'new' && form.id === route.id ? form : null}
        visible={form === 'new' ? !route.id : !!form && form.id === route.id}
        revision={revision}
        refresh={refresh}
        close={() => setForm(null)}
        saved={(id) => {
          open(id)
          refresh()
        }}
      />
      {route.id ? (
        !project ? (
          <div className={css.overviewBody}>
            {header}
            <RequestStatus
              error={detail.error ?? (detail.data ? 'project_detail_mismatch' : undefined)}
            />
          </div>
        ) : (
          <div className={css.overviewBody}>
            {header}
            <div className={css.detailBody}>
              <section>
                <h2>{t('project.goal')}</h2>
                <MarkdownPreview markdown={project.goal} images={false} />
                {project.scope && (
                  <>
                    <h3>{t('project.staffing.scope')}</h3>
                    <p>{project.scope}</p>
                  </>
                )}
                {project.outOfScope && (
                  <>
                    <h3>{t('project.staffing.outOfScope')}</h3>
                    <p>{project.outOfScope}</p>
                  </>
                )}
                {project.acceptance && (
                  <>
                    <h3>{t('project.staffing.criteria')}</h3>
                    <p>{project.acceptance}</p>
                  </>
                )}
                {project.dueDate && (
                  <p>
                    <CalendarDays size={14} />
                    {project.dueDate}
                  </p>
                )}
                <ProjectMetrics project={project} />
                <ProjectApplicationConnectionSettings
                  key={'connection-defaults:' + project.id}
                  project={project.id}
                  scope={scope}
                  revision={revision}
                  archived={project.state === 'archived'}
                  refresh={refresh}
                />
                {project.progress?.attention > 0 && (
                  <ProjectAttention
                    key={'attention:' + project.id}
                    project={project.id}
                    revision={revision}
                    refresh={refresh}
                  />
                )}
                <ProjectEmployees
                  key={scope + ':' + project.id}
                  project={project}
                  scope={scope}
                  session={owner.sessionId}
                  revision={revision}
                  refresh={refresh}
                />
                <ProjectMaterials
                  key={'materials:' + project.id}
                  project={project}
                  scope={scope}
                  revision={revision}
                  refresh={refresh}
                />
                <ProjectMilestones
                  key={'milestones:' + scope + ':' + project.id}
                  project={project}
                  scope={scope}
                  owner={owner.userId}
                  revision={revision}
                  refresh={refresh}
                />
                <ProjectAdjustments project={project.id} revision={revision} refresh={refresh} />
                <ProjectRetrospectives
                  key={'retrospectives:' + project.id}
                  project={project}
                  ownerId={owner.userId}
                  scope={scope}
                  revision={revision}
                  refresh={refresh}
                />
                {route.milestoneDelivery && (
                  <ContextDrawer
                    title={t('project.milestones.deliveries')}
                    close={() =>
                      setWorkbenchHash(
                        projectMilestoneLink(project.id, null, location.hash),
                        'replace',
                      )
                    }
                  >
                    <ProjectMilestoneDelivery
                      project={project.id}
                      id={route.milestoneDelivery}
                      scope={scope}
                      revision={revision}
                      refresh={refresh}
                    />
                  </ContextDrawer>
                )}
                <ProjectTasks
                  key={project.id}
                  team={route.team ?? ''}
                  project={project}
                  scope={scope}
                  revision={revision}
                  refresh={refresh}
                />
                <ProjectConversations
                  key={'conversations:' + scope + ':' + project.id}
                  project={project}
                  owner={owner}
                  revision={revision}
                  refresh={refresh}
                />
                <ProjectGroupLinks
                  key={'groups:' + project.id}
                  project={project}
                  scope={scope}
                  revision={revision}
                  refresh={refresh}
                />
              </section>
              <aside className={css.relationRail}>
                <h3>{t('project.owner')}</h3>
                <p>
                  {project.members.find((m) => m.id === project.leaderId)?.name ??
                    t('project.staffing.owner')}
                </p>
                {project.needsLeader && project.state !== 'archived' && (
                  <button type="button" onClick={() => setForm(project)}>
                    {t('project.staffing.chooseLeader')}
                  </button>
                )}
                <h3>{t('project.staffing.participants')}</h3>
                {[...new Map(project.members.map((m) => [m.teamId, m.teamName])).entries()].map(
                  ([id, name]) => (
                    <button
                      type="button"
                      key={id}
                      onClick={() => {
                        location.hash = projectLink(null, id)
                      }}
                    >
                      {name}
                    </button>
                  ),
                )}
                <ProjectOutputs
                  key={'outputs:' + project.id}
                  project={project.id}
                  counts={
                    'revision' in detail && detail.revision === revision
                      ? project.outputs
                      : undefined
                  }
                  revision={revision}
                  refresh={refresh}
                />
              </aside>
            </div>
          </div>
        )
      ) : (
        <>
          <header className={css.overviewHeader}>
            <div>
              <h1>{t('project.overview.title')}</h1>
              <p>{t('project.overview.lead')}</p>
            </div>
            <div className={css.overviewActions}>
              <ToolbarIconButton label={t('project.refresh')} icon={RefreshCw} onClick={refresh} />
              <button type="button" className={css.primary} onClick={() => setForm('new')}>
                <Plus size={16} />
                {t('project.create')}
              </button>
            </div>
          </header>
          <div className={css.overviewBody} data-teloa-pane="directory" tabIndex={-1}>
            <div className={css.toolbar}>
              <input
                type="search"
                value={filters.query}
                aria-label={t('project.name')}
                placeholder={t('project.name')}
                maxLength={240}
                onChange={(e) =>
                  setWorkbenchHash(
                    projectLink(null, route.team, null, false, {
                      ...filters,
                      query: e.target.value,
                    }),
                    'replace',
                    history.state,
                  )
                }
              />
              <select
                aria-label={t('project.overview.businessFilter')}
                aria-busy={!teams.data && !teams.error}
                value={route.team ?? ''}
                onChange={(e) => {
                  location.hash = projectLink(null, e.target.value, null, false, filters)
                }}
              >
                <option value="">{t('project.overview.allBusinesses')}</option>
                {route.team && !teams.data?.teams.some((team) => team.id === route.team) && (
                  <option value={route.team} disabled>
                    {t('project.overview.selectedBusiness')}
                  </option>
                )}
                {teams.data?.teams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name}
                  </option>
                ))}
              </select>
              <select
                aria-label={t('project.overview.stateFilter')}
                value={filters.state ?? ''}
                onChange={(e) => {
                  const state = projectStates.find((value) => value === e.target.value)
                  location.hash = projectLink(null, route.team, null, false, { ...filters, state })
                }}
              >
                <option value="">{t('project.current')}</option>
                {projectStates.map((state) => (
                  <option key={state} value={state}>
                    {t('project.state.' + state)}
                  </option>
                ))}
              </select>
            </div>
            {!list.page ? (
              <RequestStatus error={list.error} />
            ) : list.page.items.length ? (
              <div className={css.projectList}>
                {list.page.items.map((p) => (
                  <ProjectCard key={p.id} project={p} open={() => open(p.id)} />
                ))}
              </div>
            ) : (
              <div className={css.directoryEmpty}>
                <FolderKanban size={27} />
                <h3>
                  {t(
                    route.team || filters.state || filters.query
                      ? 'project.overview.noMatch'
                      : 'project.overview.empty',
                  )}
                </h3>
                {(route.team || filters.state || filters.query) && (
                  <button
                    type="button"
                    onClick={() => {
                      location.hash = projectLink()
                    }}
                  >
                    {t('task.filter.reset')}
                  </button>
                )}
                <button type="button" onClick={() => setForm('new')}>
                  <Plus size={16} />
                  {t('project.create')}
                </button>
              </div>
            )}
            {list.page?.next && (
              <div className={css.loadMore}>
                <button
                  type="button"
                  disabled={!list.fresh || list.loadingMore}
                  onClick={() => void list.more()}
                >
                  {t('project.overview.loadMore')}
                </button>
              </div>
            )}
          </div>
        </>
      )}
      {write.error && !confirm && <p role="alert">{write.error}</p>}
      {confirm && confirm.id === route.id && (
        <ContextDrawer
          title={t('project.archive')}
          close={() => setConfirm(null)}
          canClose={!write.busy}
          padded
        >
          <p>{confirm.title}</p>
          <p>{t('project.archiveWarning')}</p>
          {write.error && <p role="alert">{write.error}</p>}
          <footer>
            <button type="button" onClick={() => setConfirm(null)} disabled={write.busy}>
              {t('task.form.cancel')}
            </button>
            <button
              type="button"
              disabled={write.busy}
              onClick={() => void state(confirm, 'archive')}
            >
              {t('project.archive')}
            </button>
          </footer>
        </ContextDrawer>
      )}
    </section>
  )
}
