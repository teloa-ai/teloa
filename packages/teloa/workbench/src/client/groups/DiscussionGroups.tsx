import { useState } from 'react'
import clsx from 'clsx'
import { ChevronLeft, Plus, Search, UsersRound } from 'lucide-react'
import type { GroupDetail, GroupSummary } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { groupLink } from './route.ts'
import { GroupMembersPanel } from './GroupMembersPanel.tsx'
import { GroupSettings } from './GroupSettings.tsx'
import { GroupDiscussion } from './GroupDiscussion.tsx'
import css from './CollaborationPage.module.css'

export default function DiscussionGroups({
  owner,
  selected,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  selected: string | null
  onSessionRefresh: () => void
}) {
  const { t } = useI18n()
  const { revision, refresh } = useWorkChanges(owner, null, onSessionRefresh)
  const directory = useBusinessRead<{ groups: GroupSummary[] }>('/api/groups', revision, true)
  const detail = useBusinessRead<GroupDetail>(
    selected ? '/api/groups/' + encodeURIComponent(selected) : null,
    revision,
    true,
  )
  const [search, setSearch] = useState(''),
    [editor, setEditor] = useState<GroupDetail | 'create' | null>(null)
  const [memberPanel, setMemberPanel] = useState(''),
    [initialMembers, setInitialMembers] = useState(false)
  function edit(group: GroupDetail | 'create', members = false) {
    setInitialMembers(members)
    setEditor(group)
  }
  const showingMembers = !!selected && selected === memberPanel
  const scope = owner.workspace.id + ':' + owner.sessionId
  const groups = directory.data?.groups.filter((g) =>
    g.name.toLowerCase().includes(search.trim().toLowerCase()),
  )
  return (
    <section className={css.page} aria-label={t('collaboration.saved.title')}>
      <div
        className={clsx(css.layout, selected && css.hasSelection, showingMembers && css.withPanel)}
      >
        <aside className={css.directory} aria-label={t('collaboration.directory.aria')}>
          <header>
            <div>
              <h2>{t('collaboration.directory.title')}</h2>
            </div>
            <button
              type="button"
              className={css.iconButton}
              aria-label={t('collaboration.action.new')}
              onClick={() => edit('create')}
            >
              <Plus size={16} />
            </button>
          </header>
          <label className={css.search}>
            <Search size={15} />
            <input
              aria-label={t('collaboration.search.aria')}
              placeholder={t('collaboration.search.aria')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <div className={css.groupList}>
            {!groups ? (
              <RequestStatus error={directory.error} />
            ) : (
              groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className={clsx(css.groupRow, css.mailRow)}
                  aria-current={selected === g.id ? 'page' : undefined}
                  onClick={() => {
                    location.hash = groupLink(g.id)
                  }}
                >
                  <span className={css.avatar}>
                    <UsersRound size={16} />
                  </span>
                  <span className={css.mailBody}>
                    <span className={css.rowTop}>
                      <strong>{g.name}</strong>
                    </span>
                  </span>
                </button>
              ))
            )}
            {groups?.length === 0 && (
              <p className={css.hint}>
                {t(search ? 'collaboration.directory.noMatch' : 'group.history.emptyDirectory')}
              </p>
            )}
          </div>
          <div className={css.directoryFoot}>
            <button
              type="button"
              className={css.secondary}
              onClick={() => {
                location.hash = 'assistant'
              }}
            >
              <ChevronLeft size={16} />
              {t('group.history.openChats')}
            </button>
          </div>
        </aside>
        {selected ? (
          detail.data ? (
            <GroupDiscussion
              key={selected}
              group={detail.data}
              revision={revision}
              scope={scope}
              refresh={refresh}
              settings={() => edit(detail.data!)}
              showMembers={() => setMemberPanel(showingMembers ? '' : selected)}
              membersOpen={showingMembers}
            />
          ) : (
            <div className={css.discussion}>
              <button
                type="button"
                className={css.mobileBack}
                onClick={() => {
                  location.hash = groupLink()
                }}
              >
                {t('collaboration.action.back')}
              </button>
              <RequestStatus error={detail.error} />
            </div>
          )
        ) : (
          <div className={css.discussion}>
            <div className={css.empty}>
              <UsersRound size={32} />
              <h2>{t('collaboration.empty.title')}</h2>
              <p>{t('collaboration.empty.description')}</p>
            </div>
          </div>
        )}
        {showingMembers && detail.data && (
          <GroupMembersPanel
            key={selected}
            group={detail.data}
            edit={() => edit(detail.data!, true)}
            close={() => setMemberPanel('')}
          />
        )}
      </div>
      {editor && (editor === 'create' || editor.id === selected) && (
        <GroupSettings
          initialMembers={initialMembers}
          group={editor === 'create' ? null : editor}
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
