import { useEffect, useState } from 'react'
import type { DirectoryEntry, EnvironmentDirectory } from '@teloa/protocol'
import { Folder, FolderOpen, RefreshCw } from 'lucide-react'
import { FileTypeIcon } from '../conversation/primitives/FileTypeIcon.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import css from './FilesBody.module.css'

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
function sorted(entries: DirectoryEntry[]) {
  return [...entries].sort(
    (a, b) =>
      Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
      byName.compare(a.name, b.name),
  )
}
interface TreeProps {
  environment: string
  revision: number
  openFile: (entry: DirectoryEntry) => void
}

function Level({ path, tree }: { path: string; tree: TreeProps }) {
  const { t } = useI18n(),
    [cursor, setCursor] = useState<string | null>(null),
    [page, setPage] = useState<EnvironmentDirectory>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  useEffect(() => setCursor(null), [tree.revision])
  useEffect(() => {
    let current = true
    const params = new URLSearchParams({ path, ...(cursor ? { after: cursor } : {}) })
    setError('')
    setBusy(true)
    void teamRequest<EnvironmentDirectory>(
      '/api/environments/' + tree.environment + '/directories?' + params,
    )
      .then((result) => {
        if (current)
          setPage((old) => ({
            ...result,
            entries:
              cursor && old
                ? [...old.entries.filter((e) => e.name <= cursor), ...result.entries]
                : result.entries,
          }))
      })
      .catch((e) => {
        if (current) {
          setError(e.message)
          setPage(undefined)
        }
      })
      .finally(() => {
        if (current) setBusy(false)
      })
    return () => {
      current = false
    }
  }, [tree.environment, path, cursor, tree.revision])
  if (error)
    return (
      <li className={css.note} role="status">
        {t(error === 'node_offline' ? 'place.offline' : 'place.unavailable')}
      </li>
    )
  if (!page)
    return (
      <li className={css.note} role="status">
        {t('workingFile.loading')}
      </li>
    )
  return (
    <>
      {page.entries.length === 0 && <li className={css.note}>{t('workingFile.empty')}</li>}
      {sorted(page.entries).map((item) => (
        <Entry key={item.path} item={item} tree={tree} />
      ))}
      {page.next && (
        <li>
          <button
            type="button"
            className={css.row}
            disabled={busy}
            onClick={() => setCursor(page.next)}
          >
            {t('artifact.publication.more')}
          </button>
        </li>
      )}
    </>
  )
}
function Entry({ item, tree }: { item: DirectoryEntry; tree: TreeProps }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <li className={css.item} data-files-entry={item.kind} data-files-path={item.path}>
      {item.kind === 'directory' ? (
        <>
          <button
            type="button"
            className={css.row}
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? (
              <FolderOpen className={css.icon} size={16} />
            ) : (
              <Folder className={css.icon} size={16} />
            )}
            <span className={css.name}>{item.name}</span>
          </button>
          {expanded && (
            <ul className={css.level}>
              <Level path={item.path} tree={tree} />
            </ul>
          )}
        </>
      ) : item.kind === 'file' ? (
        <button type="button" className={css.row} onClick={() => tree.openFile(item)}>
          <FileTypeIcon path={item.name} size={16} className={css.fileIcon} />
          <span className={css.name}>{item.name}</span>
        </button>
      ) : (
        <span className={css.other} aria-disabled="true">
          {item.name}
        </span>
      )}
    </li>
  )
}
export function FilesBody({
  environment,
  directory,
  onOpen,
}: {
  environment: string
  directory: string
  onOpen: (entry: DirectoryEntry) => void
}) {
  const { t } = useI18n(),
    [revision, setRevision] = useState(0)
  return (
    <div className={css.root} data-files-body data-files-state="tree" data-files-root={directory}>
      <div className={css.header}>
        <span className={css.path} title={directory} data-files-path>
          {directory}
        </span>
        <button
          type="button"
          data-files-reload
          className={css.tool}
          aria-label={t('workingFile.reload')}
          onClick={() => setRevision((n) => n + 1)}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      <div className={css.body}>
        <ul className={css.level}>
          <Level
            key={[environment, directory].join(':')}
            path={directory}
            tree={{ environment, revision, openFile: onOpen }}
          />
        </ul>
      </div>
    </div>
  )
}
