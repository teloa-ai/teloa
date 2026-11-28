import { useState } from 'react'
import clsx from 'clsx'
import { ChevronLeft, Plus, Search, UsersRound } from 'lucide-react'
import type { GroupDetail, GroupSummary } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import {
  FolderSection,
  FolderDialogs,
  EntryFolderMenu,
} from '../conversation/directory/FolderControls.tsx'
import { useDialogueFolders, draggableEntry } from '../conversation/directory/folder-state.ts'
import { DirectoryTypeButtons } from '../conversation/directory/DirectoryTypeButtons.tsx'
import { directoryVisit, visitDirectoryType } from '../conversation/directory/type-navigation.ts'
import { groupLink, type GroupPanel } from './route.ts'
import { GroupMembersPanel } from './GroupMembersPanel.tsx'
import { GroupWorkOverview } from './GroupWorkOverview.tsx'
import { GroupSettings } from './GroupSettings.tsx'
import { GroupDiscussion } from './GroupDiscussion.tsx'
import css from './CollaborationPage.module.css'

export default function DiscussionGroups({
  owner,
  selected,
  message,
  panel,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  selected: string | null
  message: string | null
  panel: GroupPanel | null
  onSessionRefresh: () => void
}) {
  const { t } = useI18n()
  const { revision, refresh } = useWorkChanges(owner, null, onSessionRefresh)
  const visit = directoryVisit(owner.sessionId)
  const draftScope = owner.sessionId + ':' + owner.workspace.id
  const org = useDialogueFolders(draftScope, revision)
  const directory = useBusinessRead<{ groups: GroupSummary[] }>(
    '/api/groups',
    revision + (org.state?.revision ?? 0),
    true,
  )
  const detail = useBusinessRead<GroupDetail>(
    selected ? '/api/groups/' + encodeURIComponent(selected) : null,
    revision,
    true,
  )
  const [search, setSearch] = useState(''),
    [editor, setEditor] = useState<GroupDetail | 'create' | null>(null)
  const [preview, setPreview] = useState<{ group: string; employee: string } | null>(null)
  const [initialMembers, setInitialMembers] = useState(false)
  function edit(group: GroupDetail | 'create', members = false) {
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
  const needle = search.trim().toLocaleLowerCase()
  const groups = directory.data?.groups.filter((g) =>
    [g.name, g.id, g.announcement].some((value) => value.toLocaleLowerCase().includes(needle)),
  )
  function renderGroup(g: GroupSummary) {
    return (
      <div
        key={g.id}
        className={css.filingRow}
        {...draggableEntry(org, { kind: 'group', id: g.id }, g.folderId ?? null)}
      >
        <button
          type="button"
          className={clsx(css.groupRow, css.mailRow)}
          aria-label={g.name}
          aria-description={g.purpose || g.announcement || undefined}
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
            {(g.purpose || g.announcement) && <small>{g.purpose || g.announcement}</small>}
          </span>
        </button>

        <EntryFolderMenu
          org={org}
          entry={{ kind: 'group', id: g.id }}
          title={g.name}
          folderId={g.folderId ?? null}
        />
      </div>
    )
  }
  return (
    <section className={css.page} aria-label={t('collaboration.saved.title')}>
      <div
        className={clsx(
          css.layout,
          selected && css.hasSelection,
          (showingMembers || showingOverview) && css.withPanel,
        )}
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
              placeholder={t('collaboration.search.placeholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          {visit?.type === 'group' && (
            <DirectoryTypeButtons
              active="group"
              focusOnMount={visit.keyboard}
              choose={(type, keyboard) => {
                if (type !== 'group') visitDirectoryType({ ...visit, type, keyboard })
              }}
            />
          )}
          <div className={css.groupList}>
            {!groups ? (
              <RequestStatus error={directory.error} />
            ) : (
              <>
                {org.state?.folders.map((f) => {
                  const rows = groups.filter((g) => g.folderId === f.id)
                  return (
                    <FolderSection
                      key={f.id}
                      org={org}
                      folder={f}
                      count={rows.length}
                      query={search.trim()}
                    >
                      {rows.map(renderGroup)}
                    </FolderSection>
                  )
                })}
                <FolderSection org={org} count={groups.length} query={search.trim()}>
                  {groups.filter((g) => !g.folderId || !org.state).map(renderGroup)}
                </FolderSection>
              </>
            )}
            {groups?.length === 0 && (
              <p className={css.hint}>
                {t(search ? 'collaboration.directory.noMatch' : 'group.history.emptyDirectory')}
              </p>
            )}
          </div>
          <FolderDialogs org={org} />
          <div className={css.directoryFoot}>
            <button
              type="button"
              className={css.secondary}
              disabled={!org.state || org.busy}
              onClick={() => org.open({ kind: 'create' })}
            >
              {t('folders.create')}
            </button>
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
              session={owner.sessionId}
              key={selected + '/' + (message ?? '')}
              message={message}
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
