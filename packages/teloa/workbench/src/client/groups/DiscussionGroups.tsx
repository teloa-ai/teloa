import { useState } from 'react'
import clsx from 'clsx'
import { UsersRound } from 'lucide-react'
import type { GroupDetail } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { ConversationDirectory } from '../conversation/directory/ConversationDirectory.tsx'
import frame from '../WorkbenchFrame.module.css'
import { groupLink, type GroupPanel } from './route.ts'
import { GroupMembersPanel } from './GroupMembersPanel.tsx'
import { GroupWorkOverview } from './GroupWorkOverview.tsx'
import { GroupSettings } from './GroupSettings.tsx'
import { GroupDiscussion } from './GroupDiscussion.tsx'
import css from './CollaborationPage.module.css'

export default function DiscussionGroups({
  owner,
  selected,
  closeDirectory,
  showDirectory,
  entryOpened,
  directoryOpen,
  focusDirectory,
  directoryFocused,
  newConversation,
  message,
  panel,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  selected: string | null
  closeDirectory: () => void
  showDirectory: () => void
  entryOpened: () => void
  directoryOpen: boolean
  focusDirectory: boolean
  directoryFocused: () => void
  newConversation: () => void
  message: string | null
  panel: GroupPanel | null
  onSessionRefresh: () => void
}) {
  const { t } = useI18n()
  const { revision, refresh } = useWorkChanges(owner, null, onSessionRefresh)
  const draftScope = owner.sessionId + ':' + owner.workspace.id
  const detail = useBusinessRead<GroupDetail>(
    selected ? '/api/groups/' + encodeURIComponent(selected) : null,
    revision,
    true,
  )
  const [editor, setEditor] = useState<GroupDetail | null>(null)
  const [preview, setPreview] = useState<{ group: string; employee: string } | null>(null)
  const [initialMembers, setInitialMembers] = useState(false)
  function edit(group: GroupDetail, members = false) {
    setInitialMembers(members)
    setEditor(group)
  }
  const employee = preview && preview.group === selected ? preview.employee : null
  const showingMembers = !!selected && panel === 'members'
  const showingOverview = !!selected && panel === 'overview' && !employee
  function selectPanel(next?: GroupPanel) {
    if (selected) location.hash = groupLink(selected, message ?? undefined, next)
  }
  const scope = owner.workspace.id + ':' + owner.sessionId
  return (
    <section className={css.page} aria-label={t('collaboration.saved.title')}>
      <div
        data-directory-open={directoryOpen || undefined}
        className={clsx(css.layout, (showingMembers || showingOverview) && css.withPanel)}
      >
        <aside
          className={frame.directory}
          data-conversation-directory
          aria-label={t('frame.directoryAria')}
        >
          <ConversationDirectory
            owner={owner}
            groupId={selected}
            entryOpened={entryOpened}
            close={closeDirectory}
            open={(id, message) => {
              const target = new URLSearchParams({ conversation: id })
              if (message) target.set('message', message)
              location.hash = target.toString()
              entryOpened()
            }}
            create={newConversation}
            revision={revision}
            focus={focusDirectory}
            onFocus={directoryFocused}
          />
        </aside>
        {selected ? (
          detail.data ? (
            <GroupDiscussion
              session={owner.sessionId}
              key={selected + '/' + (message ?? '')}
              message={message}
              showDirectory={showDirectory}
              group={detail.data}
              revision={revision}
              scope={scope}
              draftScope={draftScope}
              refresh={refresh}
              settings={() => edit(detail.data!)}
              employee={employee}
              changeEmployee={(id) => {
                if (panel) selectPanel()
                setPreview(id ? { group: selected, employee: id } : null)
              }}
              showMembers={() => selectPanel(showingMembers ? undefined : 'members')}
              membersOpen={showingMembers}
              showOverview={() => selectPanel(showingOverview ? undefined : 'overview')}
              overviewOpen={showingOverview}
            />
          ) : (
            <div className={css.discussion}>
              <button type="button" className={css.mobileBack} onClick={showDirectory}>
                {t('collaboration.action.back')}
              </button>
              <RequestStatus error={detail.error} />
            </div>
          )
        ) : (
          <div className={css.discussion}>
            <div className={css.empty}>
              <UsersRound size={28} aria-hidden />
              <h2>{t('collaboration.empty.title')}</h2>
              {!directoryOpen && (
                <button type="button" className={css.secondary} onClick={showDirectory}>
                  {t('shell.conversationDirectory')}
                </button>
              )}
            </div>
          </div>
        )}
        {showingMembers && detail.data && (
          <GroupMembersPanel
            revision={revision}
            refreshed={refresh}
            key={selected}
            group={detail.data}
            edit={() => edit(detail.data!, true)}
            close={() => selectPanel()}
          />
        )}
        {showingOverview && detail.data?.id === selected && (
          <GroupWorkOverview
            key={selected}
            group={detail.data}
            revision={revision}
            refresh={refresh}
            close={() => selectPanel()}
          />
        )}
      </div>
      {editor && editor.id === selected && (
        <GroupSettings
          initialMembers={initialMembers}
          group={editor}
          scope={scope}
          revision={revision}
          close={() => setEditor(null)}
          saved={(id) => {
            setEditor(null)
            refresh()
            location.hash = groupLink(id)
          }}
        />
      )}
    </section>
  )
}
