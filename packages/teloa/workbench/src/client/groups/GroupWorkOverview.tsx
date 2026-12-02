import { useEffect, useId, useRef } from 'react'
import { X } from 'lucide-react'
import type { GroupDetail, GroupProjectLink, TaskDirectoryRow } from '@teloa/protocol'
import { EmployeeAvatar } from '../EmployeeAvatar.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { setWorkbenchHash, useRouteQuery } from '../route-query.ts'
import { taskStateLabel } from '../work/TaskList.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import { directoryLink } from '../work/directory-route.ts'
import { projectLink } from '../projects/route.ts'
import memberCss from './GroupMembersPanel.module.css'
import css from './CollaborationPage.module.css'

const tabs = ['work', 'members'] as const
type Tab = (typeof tabs)[number]

function openEmployee(team: string, employee: string) {
  location.hash = 'employees?' + new URLSearchParams({ team, employee })
}

/** SavedGroupOverview tabs and GroupLinkedWork task rows from the original group page. */
export function GroupWorkOverview({
  group,
  revision,
  refresh,
  close,
}: {
  group: GroupDetail
  revision: number
  refresh: () => void
  close: () => void
}) {
  const { t, number } = useI18n()
  const route = useRouteQuery('groups')
  const tab: Tab = route.get('tab') === 'members' ? 'members' : 'work'
  function select(next: Tab) {
    if (next === tab) return
    const params = new URLSearchParams(route)
    if (next === 'members') params.set('tab', next)
    else params.delete('tab')
    setWorkbenchHash('#groups?' + params, 'replace', history.state)
  }
  const id = useId()
  const buttons = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({})
  const initialTab = useRef(tab)
  useEffect(() => {
    const opener = document.activeElement
    buttons.current[initialTab.current]?.focus()
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])
  const list = useDirectoryPages<TaskDirectoryRow>('/api/work/tasks?group=' + group.id, revision, {
    preserveVisibleRange: true,
  })
  const related = useBusinessRead<{ groupId: string; projects: GroupProjectLink[] }>(
    '/api/groups/' + group.id + '/project-links',
    revision,
    true,
  )
  const projects = related.data?.groupId === group.id ? related.data.projects : []
  const page =
    list.page?.sourceGroupId === group.id &&
    list.page.items.every((row) => row.sourceGroupId === group.id)
      ? list.page
      : undefined
  const error = list.error ?? (list.page && !page ? t('sidebarRight.tab.missingTarget') : undefined)
  const counts = { work: error ? undefined : page?.total, members: group.members.length }
  return (
    <aside
      className={css.panel}
      aria-label={t('overview.title')}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          close()
        }
      }}
    >
      <header>
        <div className={css.panelIdentity}>
          <strong>{t('overview.title')}</strong>
          <small title={group.name}>{group.name}</small>
        </div>
        <button
          type="button"
          className={css.iconButton}
          aria-label={t('collaboration.panel.close')}
          onClick={close}
        >
          <X size={16} />
        </button>
      </header>
      <div className={css.info}>
        <div
          className={css.contextTabs}
          role="tablist"
          aria-label={t('collaboration.context.open')}
        >
          {tabs.map((key, index) => (
            <button
              key={key}
              type="button"
              ref={(node) => {
                buttons.current[key] = node
              }}
              id={id + '-tab-' + key}
              role="tab"
              aria-controls={id + '-' + key}
              aria-selected={tab === key}
              tabIndex={tab === key ? 0 : -1}
              onClick={() => select(key)}
              onKeyDown={(event) => {
                let next: Tab
                if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = tabs[1 - index]!
                else if (event.key === 'Home') next = 'work'
                else if (event.key === 'End') next = 'members'
                else return
                event.preventDefault()
                select(next)
                buttons.current[next]?.focus()
              }}
            >
              {t(key === 'work' ? 'collaboration.context.work' : 'collaboration.view.participants')}
              {counts[key] !== undefined && (
                <>
                  {' '}
                  <span>{number(counts[key]!)}</span>
                </>
              )}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          id={id + '-work'}
          aria-labelledby={id + '-tab-work'}
          hidden={tab !== 'work'}
        >
          <section className={css.workSummary}>
            {projects.length > 0 && (
              <div className={css.workRows} aria-label={t('project.relationships')}>
                {projects.map((project) => (
                  <article key={project.id} className={css.workRow}>
                    <div className={css.workMeta}>
                      <span>{t('project.overview.title')}</span>
                      <span>{t('project.state.' + project.state)}</span>
                    </div>
                    <a className={css.objectName} href={projectLink(project.id)}>
                      {project.title}
                    </a>
                  </article>
                ))}
              </div>
            )}
            {related.error && <RequestStatus error={related.error} retry={refresh} />}
            {error || !page ? (
              <RequestStatus error={error} retry={refresh} />
            ) : (
              <>
                <div className={css.workRows}>
                  {page.items.map((task) => {
                    const member = group.members.find((person) => person.id === task.employeeId)
                    const assignee = task.ownerHandles
                      ? t('collaboration.message.self')
                      : task.employeeName
                    return (
                      <article key={task.id} className={css.workRow}>
                        <div className={css.workMeta}>
                          <span>
                            {t('task.table.task')} · {task.teamName}
                          </span>
                          <span>{taskStateLabel(task.state, t)}</span>
                        </div>
                        <button
                          type="button"
                          className={css.objectName}
                          aria-label={[task.title, assignee].filter(Boolean).join(' · ')}
                          onClick={() => {
                            location.hash = directoryLink('tasks', {
                              item: task.id,
                              team: task.teamId,
                            })
                          }}
                        >
                          {task.title}
                        </button>
                        {assignee && (
                          <small className={css.hint}>
                            {member && !task.ownerHandles ? (
                              <button
                                type="button"
                                className={css.memberName}
                                onClick={() => openEmployee(member.teamId, member.id)}
                              >
                                {assignee}
                              </button>
                            ) : (
                              assignee
                            )}
                          </small>
                        )}
                      </article>
                    )
                  })}
                </div>
                {!page.total && <p className={css.hint}>{t('collaboration.context.workEmpty')}</p>}
                {page.next && (
                  <button
                    type="button"
                    className={css.secondary}
                    disabled={!list.fresh || list.loadingMore}
                    onClick={() => void list.more()}
                  >
                    {t('project.overview.loadMore')}
                  </button>
                )}
              </>
            )}
          </section>
        </div>
        <div
          role="tabpanel"
          id={id + '-members'}
          aria-labelledby={id + '-tab-members'}
          hidden={tab !== 'members'}
        >
          <div className={memberCss.rows}>
            {group.members.map((member) => {
              const assigned =
                page && !page.next && !error
                  ? page.items.filter((task) => !task.ownerHandles && task.employeeId === member.id)
                      .length
                  : undefined
              return (
                <article className={memberCss.row} key={member.id}>
                  <button
                    type="button"
                    className={memberCss.person}
                    aria-label={member.name}
                    onClick={() => openEmployee(member.teamId, member.id)}
                  >
                    <EmployeeAvatar size="md" />
                    <span className={memberCss.identity}>
                      <strong>{member.name}</strong>
                      {assigned !== undefined && (
                        <small>
                          {assigned
                            ? t('collaboration.view.employeeWork', { count: number(assigned) })
                            : t('collaboration.view.employeeNoWork')}
                        </small>
                      )}
                    </span>
                  </button>
                </article>
              )
            })}
          </div>
          {!group.members.length && (
            <p className={memberCss.empty}>{t('collaboration.view.employeesEmpty')}</p>
          )}
        </div>
      </div>
    </aside>
  )
}
