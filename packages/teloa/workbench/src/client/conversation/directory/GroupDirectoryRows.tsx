import clsx from 'clsx'
import { UsersRound } from 'lucide-react'
import type { GroupSummary } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../../business/read.tsx'
import { groupLink } from '../../groups/route.ts'
import { draggableEntry, type FolderController } from './folder-state.ts'
import { EntryFolderMenu, FolderSection } from './FolderControls.tsx'
import directory from '../../DirectoryPane.module.css'
import css from './WorkDirectory.module.css'

export function GroupDirectoryRows({
  org,
  query,
  revision,
  selected,
  retry,
  onSelect,
}: {
  org: FolderController
  query: string
  revision: number
  selected: string | null | undefined
  retry: () => void
  onSelect: () => void
}) {
  const { t } = useI18n()
  const read = useBusinessRead<{ groups: GroupSummary[] }>('/api/groups', revision, true)
  if (!read.data) return <RequestStatus error={read.error} retry={retry} />
  const needle = query.trim().toLocaleLowerCase()
  const groups = read.data.groups.filter((g) =>
    [g.name, g.id, g.announcement].some((text) => text.toLocaleLowerCase().includes(needle)),
  )
  function row(g: GroupSummary) {
    return (
      <div
        key={g.id}
        className={clsx(css.row, directory.row)}
        data-active={selected === g.id || undefined}
        {...draggableEntry(org, { kind: 'group', id: g.id }, g.folderId ?? null)}
      >
        <button
          type="button"
          className={css.open}
          aria-label={g.name}
          aria-description={g.purpose || g.announcement || undefined}
          aria-current={selected === g.id ? 'page' : undefined}
          onClick={() => {
            location.hash = groupLink(g.id)
            onSelect()
          }}
        >
          <span className={css.mailRow}>
            <span className={css.groupAvatar}>
              <UsersRound size={16} aria-hidden />
            </span>
            <span className={css.mailBody}>
              <strong>{g.name}</strong>
              {(g.purpose || g.announcement) && <small>{g.purpose || g.announcement}</small>}
            </span>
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
    <>
      {!groups.length && (
        <p role="status">
          {t(needle ? 'collaboration.directory.noMatch' : 'group.history.emptyDirectory')}
        </p>
      )}
      <div className={clsx(css.rows, directory.rows)}>
        {org.state?.folders.map((folder) => {
          const entries = groups.filter((g) => g.folderId === folder.id)
          return (
            <FolderSection
              key={folder.id}
              org={org}
              folder={folder}
              count={entries.length}
              query={needle}
            >
              {entries.map(row)}
            </FolderSection>
          )
        })}
        <FolderSection org={org} count={groups.length} query={needle}>
          {groups.filter((g) => !g.folderId || !org.state).map(row)}
        </FolderSection>
      </div>
    </>
  )
}
