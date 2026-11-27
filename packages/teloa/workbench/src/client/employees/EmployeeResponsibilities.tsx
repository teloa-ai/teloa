import { useState } from 'react'
import type { PlanDirectoryRow, TaskDirectoryRow } from '@teloa/protocol'
import { RequestStatus } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { setWorkbenchHash, useRouteQuery } from '../route-query.ts'
import { useDirectoryPages } from '../work/directory-data.ts'
import { directoryLink, type DirectoryKind } from '../work/directory-route.ts'
import { taskStateLabel } from '../work/TaskList.tsx'
import css from '../TeamPage.module.css'

type Props = { team: string; employee: string; revision: number; refresh: () => void }

function ResponsibilityList({
  kind,
  team,
  employee,
  revision,
  refresh,
}: Props & { kind: DirectoryKind }) {
  const { t, number } = useI18n()
  const query = new URLSearchParams({ team, employee, limit: '20' })
  if (kind === 'tasks') query.set('assignment', 'outstanding')
  const { page, error, more, loadingMore } = useDirectoryPages<TaskDirectoryRow | PlanDirectoryRow>(
    '/api/work/' + kind + '?' + query,
    revision,
  )
  if (error)
    return (
      <div>
        <RequestStatus error={error} />
        <button type="button" onClick={refresh}>
          {t('common.retry')}
        </button>
      </div>
    )
  if (!page) return <RequestStatus />
  return (
    <div className={css.notice} data-responsibility-kind={kind}>
      <strong>
        {t(kind === 'tasks' ? 'team.retirement.work' : 'team.retirement.plans', {
          count: number(page.total),
        })}
      </strong>
      {!!page.items.length && (
        <ul>
          {page.items.map((row) => (
            <li key={row.id}>
              <a href={directoryLink(kind, { team, employee, item: row.id })}>{row.title}</a>
              {' · '}
              {'ownerHandles' in row
                ? taskStateLabel(row.state, t)
                : t(row.state === 'active' ? 'status.enabled' : 'status.paused')}
            </li>
          ))}
        </ul>
      )}
      {page.next && (
        <button type="button" disabled={loadingMore} onClick={() => void more()}>
          {t('plan.directory.more')}
        </button>
      )}
    </div>
  )
}

export function EmployeeResponsibilities({
  inConversation = false,
  ...props
}: Props & { inConversation?: boolean }) {
  const { t } = useI18n()
  const route = useRouteQuery('employees')
  const [expanded, setExpanded] = useState(false)
  const open = inConversation ? expanded : route.get('responsibilities') === '1'
  function toggle() {
    if (inConversation) return setExpanded(!expanded)
    const next = new URLSearchParams(route)
    if (open) next.delete('responsibilities')
    else next.set('responsibilities', '1')
    setWorkbenchHash('#employees?' + next, 'push')
  }
  return (
    <details open={open}>
      <summary
        onClick={(event) => {
          event.preventDefault()
          toggle()
        }}
      >
        {t('employeeProfile.handoffChecklist')}
      </summary>
      {open && (
        <>
          <ResponsibilityList {...props} kind="tasks" />
          <ResponsibilityList {...props} kind="plans" />
        </>
      )}
    </details>
  )
}
