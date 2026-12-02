import { useState } from 'react'
import { MessageCirclePlus, RefreshCw } from 'lucide-react'
import {
  projectDialoguePreparation,
  type ProjectDialoguePreparation,
  type ConversationDirectoryItem,
  type ProjectDetail,
} from '@teloa/protocol'
import { RequestStatus } from '../business/read.tsx'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { readDraft, saveDraft } from '../conversation/drafts.ts'
import { employeeDialoguePath } from '../conversation/EmployeeChatButton.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useLightDraft } from '../light-dialog-drafts.ts'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import { useMousePress } from '../use-mouse-press.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { type DirectoryOwner, useDirectoryPages } from '../work/directory-data.ts'
import { projectLink, useProjectRoute } from './route.ts'
import { ProjectConversationLinks } from './ProjectConversationLinks.tsx'
import css from './ProjectConversations.module.css'
import formCss from './ProjectWorkspace.module.css'

// The description stays in this tab until the owner sends the first message.
type Draft = Pick<
  ProjectDialoguePreparation,
  'employeeId' | 'description' | 'title' | 'includeMemory'
> & { titleEdited: boolean }
function proposedTitle(value: string) {
  const line =
    value
      .split(/\r?\n/)
      .map((row) => row.trim())
      .find((row) => row && !/^[#*\-_=\s]+$/.test(row)) ?? ''
  return line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^(?:[-*+]\s+|\d+[.)]\s+)/, '')
    .slice(0, 120)
    .replace(/[\uD800-\uDBFF]$/, '')
}

export function ProjectConversations({
  project,
  owner,
  revision,
  refresh,
}: {
  project: ProjectDetail
  owner: DirectoryOwner
  revision: number
  refresh: () => void
}) {
  const { t } = useI18n(),
    route = useProjectRoute()
  const pagePress = useMousePress()
  const scope = owner.sessionId + ':' + owner.workspace.id
  const key = scope + ':project-chat:' + project.id
  const recovery = usePendingCommand('teloa:' + key, projectDialoguePreparation)
  const write = useWorkbenchWrite(scope, 'employee-dialogue')
  const employees = project.members.filter(
    (m) => m.canReceiveWork && (project.state !== 'completed' || m.id === project.leaderId),
  )
  const canCreate = project.state !== 'archived' && employees.length > 0
  const list = useDirectoryPages<ConversationDirectoryItem>(
    '/api/work/conversations?' +
      new URLSearchParams({
        kind: 'employee',
        project: project.id,
        state: route.archivedChats ? 'archived' : 'active',
      }),
    revision,
    { preserveVisibleRange: true },
  )
  const [editing, setEditing] = useState(false)
  const [draft, setDraft, clear] = useLightDraft<Draft>(key, () => ({
    employeeId: employees.length === 1 ? employees[0]!.id : '',
    description: '',
    title: '',
    titleEdited: false,
    includeMemory: true,
  }))
  const pending = recovery.pending && recovery.pending !== 'damaged' ? recovery.pending : null
  const chosen = employees.find((m) => m.id === draft.employeeId)
  const fields = pending ?? draft
  const blocked = write.busy || !!recovery.pending
  function retryList() {
    if (list.fresh && list.page?.next) void list.more()
    else refresh()
  }
  async function start() {
    let command = pending
    if (!command) {
      if (
        !canCreate ||
        !chosen ||
        !draft.description.trim() ||
        !draft.title.trim() ||
        recovery.pending
      )
        return
      command = {
        requestId: crypto.randomUUID(),
        employeeId: chosen.id,
        teamId: chosen.teamId,
        memberLabel: chosen.teamName + ' · ' + chosen.name,
        title: draft.title.trim(),
        description: draft.description,
        includeMemory: draft.includeMemory,
      }
      if (!recovery.remember(command)) return
    }
    const result = await write.send<{ id: string }>(
      employeeDialoguePath(command.teamId, command.employeeId),
      {
        mode: 'new',
        projectId: project.id,
        projectOptions: { title: command.title, includeMemory: command.includeMemory },
      },
      'POST',
      command.requestId,
    )
    if (!result) return
    if (!readDraft(scope, result.id, 'full'))
      saveDraft(scope, result.id, 'full', command.description)
    if (!recovery.remember(null)) return
    clear()
    location.hash = 'conversation=' + result.id
  }
  return (
    <section className={css.conversations} aria-label={t('project.chat.list')}>
      <header>
        <h3>{t('project.chat.list')}</h3>
        <div className={css.actions}>
          <select
            aria-label={t('project.chat.list')}
            value={route.archivedChats ? 'archived' : 'active'}
            onChange={(e) => {
              location.hash = projectLink(
                project.id,
                route.team,
                route.material,
                e.target.value === 'archived',
                route.filters,
              )
            }}
          >
            <option value="active">{t('project.current')}</option>
            <option value="archived">{t('status.archived')}</option>
          </select>
          {canCreate && (
            <ToolbarIconButton
              label={t('project.chat.new')}
              icon={MessageCirclePlus}
              disabled={write.busy}
              onClick={() => setEditing(true)}
            />
          )}
          <ToolbarIconButton label={t('project.refresh')} icon={RefreshCw} onClick={refresh} />
        </div>
      </header>
      {recovery.pending && (
        <div role="status">
          {pending && (
            <button type="button" disabled={write.busy} onClick={() => setEditing(true)}>
              {t('project.chat.recover')}
            </button>
          )}
          {recovery.pending === 'damaged' && <span>{t('recovery.nextStep')}</span>}
          <button type="button" disabled={write.busy} onClick={() => recovery.remember(null)}>
            {t('recovery.discard')}
          </button>
        </div>
      )}
      {recovery.storageError && <p role="alert">{t(recovery.storageError)}</p>}
      {list.page?.items.map((row) => {
        if (!row.employee) return null
        const member = project.members.find((m) => m.id === row.employee!.id)
        return (
          <div key={row.id} className={css.conversationRow}>
            <div>
              <a href={'#conversation=' + row.id}>
                {row.title ?? t('conversationDirectory.employeeTitle', { name: row.employee.name })}
              </a>
              <small>
                {[
                  member?.teamName,
                  row.employee.name,
                  t(
                    row.includeProjectMemory ? 'project.chat.useMemory' : 'project.chat.skipMemory',
                  ),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </div>
          </div>
        )
      })}
      {(list.error || !list.page) && <RequestStatus error={list.error} retry={retryList} />}
      {list.page?.items.length === 0 && !list.error && (
        <p className={formCss.muted}>{t('project.noneLinked')}</p>
      )}
      {list.page?.next && !list.error && (
        <button
          type="button"
          disabled={list.loadingMore}
          {...pagePress}
          onClick={() => void list.more()}
        >
          {t('project.overview.loadMore')}
        </button>
      )}
      <ProjectConversationLinks
        key={project.id}
        project={project}
        scope={scope}
        revision={revision}
        refresh={refresh}
      />
      {editing && (
        <ContextDrawer
          title={t('project.chat.new')}
          close={() => setEditing(false)}
          canClose={!write.busy}
        >
          <form
            className={formCss.form + ' ' + css.conversationForm}
            onSubmit={(e) => {
              e.preventDefault()
              void start()
            }}
          >
            <p className={css.workContext}>{project.title}</p>
            <label>
              {t('collaboration.form.tab.members')}
              <select
                required
                value={fields.employeeId}
                disabled={blocked}
                onChange={(e) => setDraft({ ...draft, employeeId: e.target.value })}
              >
                <option value="">{t('project.chat.chooseMember')}</option>
                {pending ? (
                  <option value={pending.employeeId}>{pending.memberLabel}</option>
                ) : (
                  employees.map((m) => (
                    <option value={m.id} key={m.id}>
                      {m.teamName} · {m.name}
                    </option>
                  ))
                )}
              </select>
            </label>
            <label>
              {t('project.chat.work')}
              <textarea
                className={css.workDescription}
                placeholder={t('project.chat.example')}
                required
                maxLength={8000}
                rows={8}
                value={fields.description}
                disabled={blocked}
                onChange={(e) => {
                  const description = e.target.value
                  setDraft({
                    ...draft,
                    description,
                    title: draft.titleEdited ? draft.title : proposedTitle(description),
                  })
                }}
              />
            </label>
            <p className={formCss.muted}>{t('project.chat.draftHint')}</p>
            {!!fields.description.trim() && (
              <label className={css.proposedTopic}>
                {t('project.chat.topic')}
                <input
                  required
                  maxLength={200}
                  value={fields.title}
                  disabled={blocked}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value, titleEdited: true })}
                />
              </label>
            )}
            <label>
              {t('memory.project')}
              <select
                value={fields.includeMemory ? 'yes' : 'no'}
                disabled={blocked}
                onChange={(e) => setDraft({ ...draft, includeMemory: e.target.value === 'yes' })}
              >
                <option value="yes">{t('project.chat.useMemory')}</option>
                <option value="no">{t('project.chat.skipMemory')}</option>
              </select>
            </label>
            {!fields.includeMemory && <p className={formCss.muted}>{t('project.chat.skipHint')}</p>}
            {write.error && <p role="alert">{write.error}</p>}
            <footer>
              <button type="button" disabled={write.busy} onClick={() => setEditing(false)}>
                {t('task.form.cancel')}
              </button>
              <button
                className={formCss.primary}
                type="submit"
                disabled={
                  write.busy ||
                  (!pending &&
                    (!canCreate ||
                      !chosen ||
                      !fields.description.trim() ||
                      !fields.title.trim() ||
                      !!recovery.pending))
                }
              >
                {t(pending ? 'project.chat.recover' : 'project.chat.start')}
              </button>
            </footer>
          </form>
        </ContextDrawer>
      )}
    </section>
  )
}
