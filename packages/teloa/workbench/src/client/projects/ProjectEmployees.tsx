import { useState } from 'react'
import type { ProjectDetail, ProjectMember, ProjectRosterMember } from '@teloa/protocol'
import { EmployeeChatButton } from '../conversation/EmployeeChatButton.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead } from '../business/read.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import { useProjectRosterChange } from './use-project-roster-change.ts'
import css from './ProjectEmployees.module.css'

type Selection = { revision: number; ids: string[]; leader: string }

/** ProjectEmployees in the original workbench. The platform owns membership and the receipt for each edit. */
export function ProjectEmployees({
  project,
  scope,
  session,
  revision,
  refresh,
}: {
  project: ProjectDetail
  scope: string
  session: string
  revision: number
  refresh: () => void
}) {
  const { t } = useI18n()
  const [selection, setSelection] = useState<Selection | null>(null),
    [query, setQuery] = useState('')
  const roster = useDirectoryPages<ProjectRosterMember>(
    '/api/projects/' + project.id + '/roster?revision=' + project.revision,
    revision,
    { preserveVisibleRange: true },
  )
  const candidates = useBusinessRead<{ employees: ProjectMember[] }>(
    selection ? '/api/projects/participants' : null,
    revision,
    true,
  )
  const write = useProjectRosterChange(project, scope, refresh, () => {
    setSelection(null)
    setQuery('')
  })
  const current = new Set(project.members.map((m) => m.id))
  const choices = (candidates.data?.employees ?? []).filter((m) => !current.has(m.id))
  const rechecked = choices.filter((m) => selection?.ids.includes(m.id))
  const text = query.trim().toLocaleLowerCase()
  const shown = choices.filter((m) =>
    (m.teamName + ' ' + m.name).toLocaleLowerCase().includes(text),
  )
  const leaders = [...project.members, ...rechecked].filter((m) => m.canReceiveWork)
  const needsLeader = !project.leaderId && !project.needsLeader && leaders.length > 1
  const changed = !!selection && selection.revision !== project.revision
  const closed = project.state === 'archived'
  // The roster URL includes the project revision. An unrelated feed update can refresh
  // that same list while the owner is using it. The write rechecks the revision on the platform.
  const blocked =
    closed || write.busy || write.pending || write.outdated || !roster.page || !!roster.error
  function choose(ids: string[] = []) {
    setQuery('')
    setSelection({ revision: project.revision, ids, leader: '' })
  }
  function add() {
    if (
      !selection ||
      blocked ||
      !selection.ids.length ||
      changed ||
      selection.ids.length !== rechecked.length
    )
      return
    if (needsLeader && !leaders.some((m) => m.id === selection.leader)) return
    write.change([...current, ...selection.ids], needsLeader ? selection.leader : project.leaderId)
  }
  function rejoin(row: ProjectRosterMember) {
    if (
      !project.leaderId &&
      !project.needsLeader &&
      row.status === 'active' &&
      !row.teamArchived &&
      project.members.some((m) => m.canReceiveWork)
    )
      choose([row.id])
    else write.change([...current, row.id], project.leaderId)
  }

  return (
    <section className={css.panel} aria-label={t('project.roster.title')}>
      <header>
        <h3>{t('project.roster.title')}</h3>
        <button type="button" disabled={write.busy} onClick={refresh}>
          {t('project.refresh')}
        </button>
        {!closed && (
          <button
            type="button"
            disabled={blocked}
            aria-expanded={!!selection}
            onClick={() => (selection ? setSelection(null) : choose())}
          >
            {t(selection ? 'workspaceSettings.collapse' : 'collaboration.form.addMembers')}
          </button>
        )}
      </header>
      <p>{t('project.roster.hint')}</p>
      {(roster.error || candidates.error) && (
        <p role="alert">
          {t('business.records.readError')}{' '}
          <button type="button" onClick={refresh}>
            {t('common.retry')}
          </button>
        </p>
      )}
      {write.error && <p role="alert">{write.error}</p>}
      {write.pending && (
        <div role="status">
          {t('business.records.unknown')}{' '}
          {write.check && (
            <button type="button" disabled={write.busy} onClick={write.check}>
              {t('attention.action.recover')}
            </button>
          )}{' '}
          {write.retry && (
            <button type="button" disabled={write.busy} onClick={write.retry}>
              {t('project.rules.retry')}
            </button>
          )}{' '}
          {write.discard && (
            <button type="button" disabled={write.busy} onClick={write.discard}>
              {t('project.discard')}
            </button>
          )}
        </div>
      )}
      {!roster.page && !roster.error ? (
        <p role="status">{t('project.loading')}</p>
      ) : (
        roster.page &&
        (!roster.page.items.length ? (
          <p>{t('project.roster.empty')}</p>
        ) : (
          <ul>
            {roster.page.items.map((row) => (
              <li key={row.id} data-project-member={row.id}>
                <span>
                  <strong>{row.name}</strong>
                  <small>
                    {row.teamName} ·{' '}
                    {t(
                      row.membership === 'removed'
                        ? 'project.roster.removed'
                        : row.canReceiveWork
                          ? 'role.state.active'
                          : row.status === 'retired'
                            ? 'role.state.retired'
                            : 'group.members.notServing',
                    )}
                  </small>
                </span>
                {row.membership === 'current' && (
                  <EmployeeChatButton
                    session={session}
                    team={row.teamId}
                    employee={row.id}
                    name={row.name}
                    project={project.id}
                  />
                )}
                {!closed &&
                  (row.membership === 'current' ? (
                    <button
                      type="button"
                      disabled={blocked}
                      onClick={() =>
                        write.change(
                          [...current].filter((id) => id !== row.id),
                          row.id === project.leaderId ? null : project.leaderId,
                        )
                      }
                    >
                      {t('retrieval.resources.remove')}
                    </button>
                  ) : (
                    row.canRejoin && (
                      <button
                        type="button"
                        disabled={blocked || current.size >= 200}
                        onClick={() => rejoin(row)}
                      >
                        {t('project.roster.rejoin')}
                      </button>
                    )
                  ))}
              </li>
            ))}
          </ul>
        ))
      )}
      {roster.page?.next && (
        <button
          type="button"
          disabled={roster.loadingMore || !roster.fresh}
          onClick={() => void roster.more()}
        >
          {t('common.loadMore')}
        </button>
      )}
      {selection && !closed && (
        <div className={css.picker}>
          <label>
            {t('project.roster.search')}
            <input
              value={query}
              maxLength={240}
              disabled={write.busy || write.pending}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {!candidates.data && !candidates.error ? (
            <p role="status">{t('project.loading')}</p>
          ) : (
            <ul>
              {shown.map((m) => (
                <li key={m.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={selection.ids.includes(m.id)}
                      disabled={blocked || changed}
                      onChange={(e) =>
                        setSelection({
                          ...selection,
                          ids: e.target.checked
                            ? [...selection.ids, m.id]
                            : selection.ids.filter((id) => id !== m.id),
                        })
                      }
                    />
                    {m.teamName} · {m.name}
                  </label>
                </li>
              ))}
            </ul>
          )}
          {candidates.data && !shown.length && <p>{t('project.noCandidates')}</p>}
          {needsLeader && (
            <label>
              {t('project.staffing.chooseLeader')}
              <select
                value={selection.leader}
                disabled={blocked || changed}
                onChange={(e) => setSelection({ ...selection, leader: e.target.value })}
              >
                <option value="">{t('project.staffing.chooseLeader')}</option>
                {leaders.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.teamName} · {m.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {changed && (
            <p role="alert">
              {t('project.roster.changed')}{' '}
              <button
                type="button"
                disabled={blocked}
                onClick={() => choose(rechecked.map((m) => m.id))}
              >
                {t('project.refresh')}
              </button>
            </p>
          )}
          <button
            type="button"
            disabled={
              blocked ||
              changed ||
              !selection.ids.length ||
              rechecked.length !== selection.ids.length ||
              current.size + rechecked.length > 200 ||
              (needsLeader && !leaders.some((m) => m.id === selection.leader))
            }
            onClick={add}
          >
            {t('project.roster.addSelected')}
          </button>
        </div>
      )}
    </section>
  )
}
