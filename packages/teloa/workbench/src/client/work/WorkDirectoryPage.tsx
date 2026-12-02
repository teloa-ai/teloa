import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { ArrowLeft, CalendarClock, CheckSquare, Search } from 'lucide-react'
import {
  directoryStates,
  type TaskDirectoryRow,
  type PlanDirectoryRow,
  type TeamDetail,
  type ProjectDetail,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { directoryChoiceCopy } from '../directory-choice-copy.ts'
import { DirectoryFilterPopover } from '../DirectoryFilterPopover.tsx'
import { CollectionFooter } from '../CollectionFooter.tsx'
import { StatusLabel } from '../StatusLabel.tsx'
import { authoringLink } from '../resource-drafts/links.ts'
import { ProjectTaskEntry } from '../projects/ProjectTaskEntry.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useWorkChanges, useDirectoryPages, type DirectoryOwner } from './directory-data.ts'
import { useDirectorySelection, type DirectoryKind } from './directory-route.ts'
import { TaskList, taskStateLabel } from './TaskList.tsx'
import { TaskDetail } from './TaskDetail.tsx'
import { PlanDetail } from './PlanDetail.tsx'
import css from './TaskPage.module.css'
import directory from '../DirectoryPane.module.css'
import own from './ContinuousPage.module.css'

type Row = TaskDirectoryRow | PlanDirectoryRow
const taskRow = (row: Row): row is TaskDirectoryRow => 'conversationId' in row
export default function WorkDirectoryPage({
  kind,
  owner,
  onSessionRefresh,
}: {
  kind: DirectoryKind
  owner: DirectoryOwner
  onSessionRefresh: () => void
}) {
  const { t, locale } = useI18n(),
    route = useDirectorySelection(kind),
    isTasks = kind === 'tasks'
  const { q: query, state, employee } = route
  const listPane = useRef<HTMLElement>(null)
  const lastDetail = useRef<{
    id: string
    list: string
    limit: number
  } | null>(null)
  const [expanded, setExpanded] = useState<{ list: string; rows: number }>()
  const lastPageRequest = useRef<string>()
  const [conversation, setConversation] = useState<{ item: string; id: string } | null>(null)
  const { revision, refresh } = useWorkChanges(
    owner,
    conversation?.item === route.item ? (conversation?.id ?? null) : null,
    onSessionRefresh,
  )
  const params = new URLSearchParams({ limit: '50' })
  if (route.team) params.set('team', route.team)
  if (route.plan) params.set('plan', route.plan)
  if (route.project) params.set('project', route.project)
  if (route.archived) params.set('archived', route.archived)
  if (query.trim()) params.set('query', query.trim())
  if (state) params.set('state', state)
  if (employee) params.set('employee', employee)
  const path = '/api/work/' + kind
  const { page, fresh, error, more, loadingMore } = useDirectoryPages<Row>(
    path + '?' + params,
    revision,
    { preserveVisibleRange: true },
  )
  const focused = useBusinessRead<Row>(
    route.item ? path + '/' + encodeURIComponent(route.item) : null,
    revision,
    true,
  )
  const row = focused.data
  const selected =
    row && row.id === route.item && (isTasks ? taskRow(row) : !taskRow(row) && 'versionId' in row)
      ? row
      : undefined
  const conversationId = selected && taskRow(selected) ? selected.sourceConversationId : null
  useEffect(() => {
    setConversation(route.item && conversationId ? { item: route.item, id: conversationId } : null)
  }, [route.item, conversationId])
  const teams = useBusinessRead<{ teams: Pick<TeamDetail, 'id' | 'name'>[] }>('/api/teams')
  const team = useBusinessRead<TeamDetail>(
    route.team ? '/api/teams/' + route.team : null,
    revision,
    true,
  )
  const project = useBusinessRead<ProjectDetail>(
    isTasks && route.project ? '/api/projects/' + encodeURIComponent(route.project) : null,
    revision,
    true,
  )
  const taskProject = project.data?.id === route.project ? project.data : undefined
  const taskTeam =
    isTasks && !route.project && !route.plan && team.data?.id === route.team && !team.data.isExample
      ? team.data
      : undefined
  const projectError =
    project.error ??
    (project.data !== undefined && !taskProject ? t('task.directory.responseMismatch') : undefined)
  const scope = owner.workspace.id + ':' + owner.sessionId
  const title = t(isTasks ? 'navigation.tasks' : 'continuous.directory'),
    filter = isTasks ? t('task.scopeFilter') : directoryChoiceCopy(locale, 'planFilters')
  const rows = page?.items ?? []
  useLayoutEffect(() => {
    if (expanded && expanded.list !== route.list) setExpanded(undefined)
    if (route.item) {
      lastDetail.current = { id: route.item, list: route.list, limit: route.returnRows }
    } else if (lastDetail.current?.list !== route.list) {
      lastDetail.current = null
    }
    if (!page || !fresh) return
    const hint = route.item ? null : lastDetail.current
    let requestedRows = expanded?.list === route.list ? expanded.rows : 0
    if (hint) {
      const entry = listPane.current?.querySelector<HTMLElement>(
        '[data-teloa-entry="' + CSS.escape(hint.id) + '"]',
      )
      if (entry) {
        const button = entry.matches('button')
          ? entry
          : entry.querySelector<HTMLElement>('[data-teloa-task-open]')
        if (button && document.activeElement !== button) {
          button.focus({ preventScroll: true })
          entry.scrollIntoView({ block: 'nearest' })
        }
      } else if (page.next && page.items.length < hint.limit && !error) {
        requestedRows = Math.max(requestedRows, hint.limit)
      } else lastDetail.current = null
    }
    if (!page.next || page.items.length >= requestedRows) {
      lastPageRequest.current = undefined
      return
    }
    if (error || loadingMore) return
    const attempt = JSON.stringify([route.list, revision, page.next])
    if (lastPageRequest.current === attempt) return
    lastPageRequest.current = attempt
    void more()
  }, [
    route.item,
    route.list,
    route.returnRows,
    page,
    fresh,
    revision,
    error,
    loadingMore,
    more,
    expanded,
  ])
  useEffect(() => {
    if (route.item) return
    const stopRestoring = () => {
      lastDetail.current = null
    }
    window.addEventListener('pointerdown', stopRestoring, true)
    window.addEventListener('keydown', stopRestoring, true)
    return () => {
      window.removeEventListener('pointerdown', stopRestoring, true)
      window.removeEventListener('keydown', stopRestoring, true)
    }
  }, [route.item])
  function openRow(id: string) {
    route.open(id, rows.length)
  }
  function changeFilters(...args: Parameters<typeof route.change>) {
    lastDetail.current = null
    route.change(...args)
  }
  const hasFilters = !!(
    route.team ||
    route.plan ||
    route.project ||
    query ||
    state ||
    employee ||
    route.archived
  )
  return (
    <section
      data-task-directory-mode={kind}
      aria-label={title}
      className={clsx(css.page, css.alignedPage, css.overviewPage, route.item && css.selectedPage)}
    >
      <header className={clsx(css.pageHeader, css.taskHeader)}>
        <div>
          <h1>{title}</h1>
          {page && (
            <p>
              {isTasks
                ? directoryChoiceCopy(locale, 'taskCount').replace('{count}', String(page.total))
                : directoryChoiceCopy(locale, 'savedPlans') + ' · ' + page.total}
            </p>
          )}
        </div>
        <div className={css.buttons}>
          {taskProject && (
            <ProjectTaskEntry
              key={scope + ':' + taskProject.id + ':' + route.team}
              project={taskProject}
              scope={scope}
              team={route.team}
              refresh={refresh}
              completed={(receipt) => openRow(receipt.taskId)}
            />
          )}
          {taskTeam && (
            <ProjectTaskEntry
              key={scope + ':' + taskTeam.id}
              teamDetail={taskTeam}
              scope={scope}
              team={taskTeam.id}
              refresh={refresh}
              completed={(receipt) => openRow(receipt.taskId)}
            />
          )}
          {projectError && (
            <div className={css.error}>
              <RequestStatus error={projectError} retry={refresh} />
            </div>
          )}
          <a href={authoringLink(route.team || null, isTasks ? 'work' : 'plans')}>
            {t('resourceDraft.create')}
          </a>
        </div>
      </header>
      <div
        className={clsx(
          css.layout,
          css.overviewLayout,
          route.item && css.hasSelection,
          !isTasks && own.workLayout,
        )}
      >
        <aside
          ref={listPane}
          className={clsx(css.directory, directory.pane)}
          data-teloa-pane="directory"
        >
          <div className={own.directoryFilters}>
            <label className={css.search}>
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                value={query}
                aria-label={t(isTasks ? 'task.search' : 'continuous.search')}
                placeholder={t(isTasks ? 'task.search' : 'continuous.search')}
                maxLength={240}
                onChange={(e) => changeFilters({ q: e.target.value }, true)}
              />
            </label>
            <DirectoryFilterPopover label={filter}>
              <select
                aria-label={t('common.allBusiness')}
                value={route.team}
                onChange={(e) =>
                  changeFilters({ team: e.target.value, employee: '', plan: '', project: '' })
                }
              >
                <option value="">{t('common.allBusiness')}</option>
                {teams.data?.teams.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
              <select
                aria-label={t('common.allStatus')}
                value={state}
                onChange={(e) => changeFilters({ state: e.target.value })}
              >
                <option value="">{t('common.allStatus')}</option>
                {isTasks ? (
                  directoryStates.map((s) => (
                    <option value={s} key={s}>
                      {taskStateLabel(s, t)}
                    </option>
                  ))
                ) : (
                  <>
                    <option value="active">{t('status.enabled')}</option>
                    <option value="paused">{t('status.paused')}</option>
                  </>
                )}
              </select>
              {team.data && (
                <select
                  aria-label={t('task.table.owner')}
                  value={employee}
                  onChange={(e) => changeFilters({ employee: e.target.value })}
                >
                  <option value="">{t('common.all')}</option>
                  {team.data.employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              )}
              {!isTasks && (
                <select
                  aria-label={t('continuous.detail.archive')}
                  value={route.archived}
                  onChange={(e) => changeFilters({ archived: e.target.value })}
                >
                  <option value="">{t('workDirectory.tab.active')}</option>
                  <option value="yes">{t('workDirectory.tab.archived')}</option>
                </select>
              )}
            </DirectoryFilterPopover>
            {hasFilters && (
              <button
                type="button"
                className={own.resetFilters}
                onClick={() => {
                  lastDetail.current = null
                  route.reset()
                }}
              >
                {t('task.filter.reset')}
              </button>
            )}
          </div>
          {error && (
            <div role="alert" className={css.loadNotice}>
              {error}
              <button onClick={refresh}>{t('task.directory.retry')}</button>
            </div>
          )}
          {!page && !error && <RequestStatus />}
          {page &&
            (rows.length === 0 ? (
              <div className={css.empty}>
                {isTasks ? <CheckSquare size={26} /> : <CalendarClock size={26} />}
                <h2>
                  {t(
                    isTasks
                      ? hasFilters
                        ? 'task.empty.noMatch'
                        : 'task.empty.none'
                      : hasFilters
                        ? 'continuous.empty.noMatch'
                        : 'continuous.empty.automation',
                  )}
                </h2>
              </div>
            ) : isTasks ? (
              <TaskList rows={rows.filter(taskRow)} selected={route.item} select={openRow} />
            ) : (
              <div className={css.rows}>
                {rows.map(
                  (p) =>
                    !taskRow(p) && (
                      <button
                        type="button"
                        key={p.id}
                        data-teloa-entry={p.id}
                        className={clsx(css.row, own.planRow)}
                        onClick={() => openRow(p.id)}
                        aria-current={route.item === p.id ? 'page' : undefined}
                      >
                        <CalendarClock size={16} aria-hidden="true" />
                        <span className={own.planRowContent}>
                          <strong>{p.title}</strong>
                          <small>
                            {p.employeeName} · {p.schedule ?? t('planWork.businessObject')} ·{' '}
                            {p.teamName}
                          </small>
                        </span>
                        <StatusLabel
                          label={t(p.state === 'active' ? 'status.enabled' : 'status.paused')}
                          mark={p.state === 'active' ? 'enabled' : 'paused'}
                          tone={p.state === 'active' ? 'good' : 'muted'}
                        />
                      </button>
                    ),
                )}
              </div>
            ))}
          {page && (
            <CollectionFooter
              shown={rows.length}
              total={page.total}
              more={!!page.next}
              busy={loadingMore}
              showMore={() =>
                setExpanded({ list: route.list, rows: Math.min(rows.length + 50, page.total) })
              }
            />
          )}
        </aside>
        {route.item && (
          <article
            data-teloa-pane="detail"
            tabIndex={-1}
            className={css.detail}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && e.target === e.currentTarget) route.close()
            }}
          >
            <button type="button" onClick={() => route.close()}>
              <ArrowLeft size={16} />
              {t(isTasks ? 'task.detail.back' : 'continuous.detail.back')}
            </button>
            {selected ? (
              taskRow(selected) ? (
                <TaskDetail
                  session={owner.sessionId}
                  draftScope={owner.sessionId + ':' + owner.workspace.id}
                  key={[
                    owner.sessionId,
                    selected.id,
                    route.reportVersion,
                    route.through,
                    route.handoff,
                    route.executionId,
                  ].join(':')}
                  handoff={route.handoff}
                  showExecutions={route.showExecutions}
                  executionId={route.executionId}
                  task={selected}
                  through={route.through}
                  reportVersion={route.reportVersion}
                  revision={revision}
                  refresh={refresh}
                />
              ) : (
                <PlanDetail
                  key={selected.id}
                  plan={selected}
                  revision={revision}
                  refresh={refresh}
                  session={owner.sessionId}
                />
              )
            ) : (
              <RequestStatus
                error={
                  focused.error ??
                  (row !== undefined ? t('task.directory.responseMismatch') : undefined)
                }
                retry={refresh}
              />
            )}
          </article>
        )}
      </div>
    </section>
  )
}
