import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { ArrowLeft, CalendarClock, CheckSquare, Search } from 'lucide-react'
import {
  directoryStates,
  type TaskDirectoryRow,
  type PlanDirectoryRow,
  type TeamDetail,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { directoryChoiceCopy } from '../directory-choice-copy.ts'
import { DirectoryFilterPopover } from '../DirectoryFilterPopover.tsx'
import { CollectionFooter } from '../CollectionFooter.tsx'
import { StatusLabel } from '../StatusLabel.tsx'
import { authoringLink } from '../resource-drafts/links.ts'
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
  const [query, setQuery] = useState(''),
    [state, setState] = useState(''),
    [employee, setEmployee] = useState('')
  const [conversation, setConversation] = useState<{ item: string; id: string } | null>(null)
  const { revision, refresh } = useWorkChanges(
    owner,
    conversation?.item === route.item ? (conversation?.id ?? null) : null,
    onSessionRefresh,
  )
  const params = new URLSearchParams({ limit: '50' })
  if (route.team) params.set('team', route.team)
  if (route.plan && isTasks) params.set('plan', route.plan)
  if (query.trim()) params.set('query', query.trim())
  if (state) params.set('state', state)
  if (employee) params.set('employee', employee)
  const path = '/api/work/' + kind
  const { page, error, more } = useDirectoryPages<Row>(path + '?' + params, revision)
  const focused = useBusinessRead<Row>(
    route.item ? path + '/' + encodeURIComponent(route.item) : null,
    revision,
    true,
  )
  const conversationId = focused.data && taskRow(focused.data) ? focused.data.conversationId : null
  useEffect(() => {
    setConversation(route.item && conversationId ? { item: route.item, id: conversationId } : null)
  }, [route.item, conversationId])
  const teams = useBusinessRead<{ teams: Pick<TeamDetail, 'id' | 'name'>[] }>('/api/teams')
  const team = useBusinessRead<TeamDetail>(route.team ? '/api/teams/' + route.team : null)
  const title = t(isTasks ? 'navigation.tasks' : 'continuous.title'),
    filter = isTasks ? t('task.scopeFilter') : directoryChoiceCopy(locale, 'planFilters')
  const rows = page?.items ?? []
  function open(id: string) {
    route.select(id, route.team, route.plan)
  }
  function reset() {
    setQuery('')
    setState('')
    setEmployee('')
    route.select(null, null)
  }
  const hasFilters = !!(route.team || route.plan || query || state || employee)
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
        <a href={authoringLink(route.team || null, isTasks ? 'work' : 'plans')}>
          {t('resourceDraft.create')}
        </a>
      </header>
      <div
        className={clsx(
          css.layout,
          css.overviewLayout,
          route.item && css.hasSelection,
          !isTasks && own.workLayout,
        )}
      >
        <aside className={clsx(css.directory, directory.pane)} data-teloa-pane="directory">
          <div className={own.directoryFilters}>
            <label className={css.search}>
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                value={query}
                aria-label={t(isTasks ? 'task.search' : 'continuous.search')}
                placeholder={t(isTasks ? 'task.search' : 'continuous.search')}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <DirectoryFilterPopover label={filter}>
              <select
                aria-label={t('common.allBusiness')}
                value={route.team}
                onChange={(e) => {
                  setEmployee('')
                  route.select(null, e.target.value)
                }}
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
                onChange={(e) => setState(e.target.value)}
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
                  onChange={(e) => setEmployee(e.target.value)}
                >
                  <option value="">{t('common.all')}</option>
                  {team.data.employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              )}
            </DirectoryFilterPopover>
            {hasFilters && (
              <button type="button" className={own.resetFilters} onClick={reset}>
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
                        : 'task.empty.title'
                      : hasFilters
                        ? 'continuous.empty.noMatch'
                        : 'continuous.empty.automation',
                  )}
                </h2>
              </div>
            ) : isTasks ? (
              <TaskList rows={rows.filter(taskRow)} selected={route.item} select={open} />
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
                        onClick={() => open(p.id)}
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
              showMore={() => void more()}
            />
          )}
        </aside>
        {route.item && (
          <article
            data-teloa-pane="detail"
            tabIndex={-1}
            className={css.detail}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && e.target === e.currentTarget)
                route.select(null, route.team, route.plan)
            }}
          >
            <button type="button" onClick={() => route.select(null, route.team, route.plan)}>
              <ArrowLeft size={16} />
              {t(isTasks ? 'task.detail.back' : 'continuous.detail.back')}
            </button>
            {focused.data ? (
              taskRow(focused.data) ? (
                <TaskDetail
                  session={owner.sessionId}
                  key={[focused.data.id, route.reportVersion, route.through, route.handoff].join(
                    ':',
                  )}
                  handoff={route.handoff}
                  task={focused.data}
                  through={route.through}
                  reportVersion={route.reportVersion}
                  revision={revision}
                  refresh={refresh}
                />
              ) : (
                <PlanDetail
                  key={focused.data.id}
                  plan={focused.data}
                  revision={revision}
                  refresh={refresh}
                  session={owner.sessionId}
                />
              )
            ) : (
              <RequestStatus error={focused.error} />
            )}
          </article>
        )}
      </div>
    </section>
  )
}
