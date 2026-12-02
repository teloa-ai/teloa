import { useState } from 'react'
import type {
  ConversationDirectoryItem,
  ProjectConversationLink,
  ProjectDetail,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { useDirectoryPages } from '../work/directory-data.ts'
import css from './ProjectConversations.module.css'

export function ProjectConversationLinks({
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
  const [adding, setAdding] = useState(false),
    [selected, select] = useState('')
  const [archived, setArchived] = useState(false)
  const editable = project.state !== 'archived'
  const endpoint = '/api/projects/' + project.id + '/private-conversation-links'
  const links = useBusinessRead<{ projectId: string; links: ProjectConversationLink[] }>(
    endpoint,
    revision,
    true,
  )
  const candidates = useDirectoryPages<ConversationDirectoryItem>(
    adding && editable
      ? '/api/work/conversations?kind=all&state=' + (archived ? 'archived' : 'active')
      : null,
    revision,
  )
  const write = useWorkbenchWrite(scope, 'project')
  const visible = links.data?.projectId === project.id ? links.data.links : []
  const remaining = candidates.page?.items.filter(
    (row) => !visible.some((link) => link.conversationId === row.id),
  )
  async function update(conversationId: string, linked: boolean) {
    const receipt = await write.send<{
      projectId: string
      conversationId: string
      linked: boolean
    }>(endpoint, { conversationId, linked })
    if (
      receipt?.projectId !== project.id ||
      receipt?.conversationId !== conversationId ||
      receipt?.linked !== linked
    )
      return
    select('')
    if (linked) setAdding(false)
    refresh()
  }
  return (
    <div aria-label={t('project.chat.privateLinks')}>
      <h4>{t('project.chat.privateLinks')}</h4>
      {visible.map((link) => (
        <div key={link.conversationId} className={css.conversationRow}>
          <div>
            <a href={'#conversation=' + link.conversationId}>
              {link.title ?? t('navigation.newConversation')}
            </a>
            {link.archived && <small>{t('status.archived')}</small>}
          </div>
          {editable && (
            <button
              type="button"
              onClick={() => void update(link.conversationId, false)}
              disabled={write.busy}
            >
              {t('project.remove')}
            </button>
          )}
        </div>
      ))}
      {links.error && <RequestStatus error={links.error} retry={refresh} />}
      {editable && !adding && (
        <button type="button" onClick={() => setAdding(true)}>
          {t('project.chat.linkExisting')}
        </button>
      )}
      {editable && adding && (
        <form
          className={css.conversationForm}
          onSubmit={(event) => {
            event.preventDefault()
            if (selected && remaining?.some((row) => row.id === selected))
              void update(selected, true)
          }}
        >
          <label>
            {t('common.allStatus')}
            <select
              value={archived ? 'archived' : 'active'}
              onChange={(event) => {
                setArchived(event.target.value === 'archived')
                select('')
              }}
            >
              <option value="active">{t('project.current')}</option>
              <option value="archived">{t('status.archived')}</option>
            </select>
          </label>
          <label>
            {t('project.chat.linkExisting')}
            <select
              aria-label={t('project.chat.linkExisting')}
              value={selected}
              required
              onChange={(event) => select(event.target.value)}
            >
              <option value="">—</option>
              {remaining?.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.title ?? (row.employee?.name || t('navigation.newConversation'))}
                </option>
              ))}
            </select>
          </label>
          {candidates.error && <RequestStatus error={candidates.error} retry={refresh} />}
          {candidates.page?.next && (
            <button
              type="button"
              disabled={candidates.loadingMore}
              onClick={() => void candidates.more()}
            >
              {t('project.overview.loadMore')}
            </button>
          )}
          <button type="button" disabled={write.busy} onClick={() => setAdding(false)}>
            {t('task.form.cancel')}
          </button>
          <button type="submit" disabled={!selected || write.busy}>
            {t('project.chat.linkExisting')}
          </button>
        </form>
      )}
      {write.error && <p role="alert">{write.error}</p>}
    </div>
  )
}
