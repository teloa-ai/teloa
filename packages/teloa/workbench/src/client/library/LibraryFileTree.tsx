import { useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderPlus,
  MessageSquare,
  RefreshCw,
} from 'lucide-react'
import type { LibraryDirectory, LibraryFolder, LibraryItem } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus } from '../business/read.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import css from './ResourceManager.module.css'

function FolderDocuments({
  folder,
  revision,
  selected,
  open,
}: {
  folder: string | null
  revision: number
  selected: string
  open: (id: string, version: number) => void
}) {
  const { t } = useI18n()
  const list = useDirectoryPages<LibraryItem>(
    '/api/material-library/items?view=space&direct=1' + (folder ? '&folder=' + folder : ''),
    revision,
  )
  if (list.error || !list.page) return <RequestStatus error={list.error} />
  return (
    <>
      {list.page.items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={css.treeDocument}
          aria-current={item.id === selected ? 'page' : undefined}
          onClick={() => open(item.id, item.latest.version)}
        >
          <FileText size={16} />
          <span>
            <strong>{item.latest.title}</strong>
          </span>
        </button>
      ))}
      {list.page.next && (
        <button type="button" disabled={list.loadingMore} onClick={() => void list.more()}>
          {t('plan.directory.more')}
        </button>
      )}
    </>
  )
}
export function LibraryFileTree({
  directory,
  error,
  revision,
  current,
  selected,
  select,
  open,
  create,
  refresh,
  draft,
}: {
  directory: LibraryDirectory | undefined
  error: string | undefined
  revision: number
  current: string | null | undefined
  selected: string
  select: (folder: string | null) => void
  open: (id: string, version: number) => void
  create: () => void
  refresh: () => void
  draft: () => void
}) {
  const { t } = useI18n()
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const byParent = new Map<string | null, LibraryFolder[]>()
  for (const item of directory?.folders ?? []) {
    const children = byParent.get(item.parent) ?? []
    children.push(item)
    byParent.set(item.parent, children)
  }
  function branch(id: string | null, title: string, documents: number): React.ReactNode {
    const key = id ?? 'root',
      expanded = !collapsed.has(key)
    const children = byParent.get(id) ?? []
    return (
      <div key={key} className={css.fileTreeBranch}>
        <div className={css.fileTreeFolder} data-current={current === id || undefined}>
          <button
            type="button"
            className={css.fileTreeToggle}
            aria-expanded={expanded}
            aria-label={title}
            onClick={() =>
              setCollapsed((previous) => {
                const next = new Set(previous)
                if (next.has(key)) next.delete(key)
                else next.add(key)
                return next
              })
            }
          >
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
          <button
            type="button"
            className={css.fileTreeFolderName}
            onClick={() => {
              setCollapsed((previous) => {
                const next = new Set(previous)
                next.delete(key)
                return next
              })
              select(id)
            }}
          >
            <Folder size={16} />
            <span>{title}</span>
          </button>
        </div>
        {expanded && (
          <div className={css.treeGroup}>
            {children.map((f) => branch(f.id, f.name, f.documents))}
            {documents > 0 && (
              <FolderDocuments folder={id} revision={revision} selected={selected} open={open} />
            )}
          </div>
        )}
      </div>
    )
  }
  return (
    <div className={css.taxonomy}>
      <header className={css.treeHeader}>
        <h2>{t('library.space')}</h2>
        <div>
          <button
            type="button"
            aria-label={t('knowledge.manager.newFolder')}
            title={t('knowledge.manager.newFolder')}
            disabled={!directory}
            onClick={create}
          >
            <FolderPlus size={16} />
          </button>
          <button
            type="button"
            aria-label={t('resourceDraft.create')}
            title={t('resourceDraft.create')}
            onClick={draft}
          >
            <MessageSquare size={16} />
          </button>
          <button
            type="button"
            aria-label={t('roleGrant.refresh')}
            title={t('roleGrant.refresh')}
            onClick={refresh}
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </header>
      {error || !directory ? (
        <RequestStatus error={error} />
      ) : (
        <>
          <div className={css.wikiTree}>
            <nav className={css.fileTree} aria-label={t('knowledge.directory')}>
              {branch(null, t('navigation.resources'), directory.rootDocuments)}
            </nav>
            {directory.rootDocuments === 0 && directory.folders.length === 0 && (
              <div className={css.treeEmpty}>
                <p>{t('knowledge.manager.emptyTree')}</p>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
