import { useState } from 'react'
import type { GroupSummary, ProjectDetail, ProjectGroupLink } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { groupLink } from '../groups/route.ts'
import { useI18n } from '../i18n/provider.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from './ProjectConversations.module.css'

export function ProjectGroupLinks({
  project,
  scope,
  revision,
  refresh,
}: {
  project: ProjectDetail
  scope: string
  revision: number
  refresh: () => void
}) {
  const { t } = useI18n()
  const [editing, setEditing] = useState(false),
    [selected, select] = useState('')
  const endpoint = '/api/projects/' + project.id + '/group-links'
  const links = useBusinessRead<{ projectId: string; groups: ProjectGroupLink[] }>(
    endpoint,
    revision,
    true,
  )
  const groups = useBusinessRead<{ groups: GroupSummary[] }>(
    editing ? '/api/groups' : null,
    revision,
    true,
  )
  const visible = links.data?.projectId === project.id ? links.data.groups : []
  const candidates = groups.data?.groups.filter(
    (row) => !visible.some((group) => group.id === row.id),
  )
  const write = useWorkbenchWrite(scope, 'project')
  const editable = project.state !== 'archived'
  async function update(groupId: string, linked: boolean) {
    const reply = await write.send<{ projectId: string; groupId: string; linked: boolean }>(
      endpoint,
      { groupId, linked },
    )
    if (reply?.projectId !== project.id || reply.groupId !== groupId || reply.linked !== linked)
      return
    select('')
    if (linked) setEditing(false)
    refresh()
  }
  return (
    <section className={css.conversations} aria-label={t('project.groups.linked')}>
      <header>
        <h3>{t('project.groups.linked')}</h3>
      </header>
      {visible.map(({ id, name }) => (
        <div key={id} className={css.conversationRow}>
          <a href={groupLink(id)}>{name}</a>
          {editable && (
            <button type="button" onClick={() => void update(id, false)} disabled={write.busy}>
              {t('project.remove')}
            </button>
          )}
        </div>
      ))}
      {links.error && <RequestStatus error={links.error} retry={refresh} />}
      {editable && !editing && (
        <button type="button" onClick={() => setEditing(true)}>
          {t('project.groups.link')}
        </button>
      )}
      {editable && editing && (
        <form
          className={css.conversationForm}
          onSubmit={(event) => {
            event.preventDefault()
            if (candidates?.some((candidate) => candidate.id === selected))
              void update(selected, true)
          }}
        >
          <label>
            {t('project.groups.link')}
            <select
              aria-label={t('project.groups.link')}
              required
              value={selected}
              onChange={(event) => select(event.target.value)}
            >
              <option value="">—</option>
              {candidates?.map((row) => (
                <option value={row.id} key={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
          {groups.error && <RequestStatus error={groups.error} retry={refresh} />}
          <button type="button" onClick={() => setEditing(false)} disabled={write.busy}>
            {t('task.form.cancel')}
          </button>
          <button type="submit" disabled={!selected || write.busy}>
            {t('project.groups.link')}
          </button>
        </form>
      )}
      {write.error && <p role="alert">{write.error}</p>}
    </section>
  )
}
