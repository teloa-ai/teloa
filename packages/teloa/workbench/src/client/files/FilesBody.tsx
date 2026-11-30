import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { DirectoryEntry, EnvironmentDirectory } from '@teloa/protocol'
import {
  IconFolderCloseRegular,
  IconFolderOpenRegular,
  IconPauseOutlineRegular,
  IconPlayOutlineRegular,
  IconRefreshOutlineRegular,
} from '../conversation/primitives/icons/index.tsx'
import { PathLabel } from './PathLabel.tsx'
import { FileTypeIcon } from '../conversation/primitives/FileTypeIcon.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useKeyboard, useKeyboardTarget } from '../shortcuts/use-shortcuts.ts'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { useDirectoryRefresh, type DirectoryReader } from './use-directory-refresh.ts'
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
  observe: (reader: DirectoryReader) => () => void
  openFile: (entry: DirectoryEntry) => void
}

function Level({ path, tree }: { path: string; tree: TreeProps }) {
  const { t } = useI18n(),
    [page, setPage] = useState<EnvironmentDirectory>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const pagesRead = useRef(1)
  const request = useRef<AbortController>()
  const listing = useRef<EnvironmentDirectory>()
  const { environment, observe } = tree
  const read = useCallback(
    async (more: boolean, scope?: AbortSignal) => {
      // A refresh can meet the initial read or a user opening the next page.
      if (scope?.aborted || (more && !listing.current?.next)) return
      if (request.current) {
        if (!more) return
        request.current.abort()
      }
      const abort = new AbortController()
      const cancel = () => abort.abort()
      scope?.addEventListener('abort', cancel, { once: true })
      request.current = abort
      setBusy(more || !listing.current)
      let after = more ? listing.current!.next : null
      const entries: DirectoryEntry[] = more ? [...listing.current!.entries] : []
      let pages = more ? pagesRead.current : 0
      try {
        const count = more ? 1 : pagesRead.current
        for (let i = 0; i < count; i++) {
          const params = new URLSearchParams({ path, ...(after ? { after } : {}) })
          const result = await teamRequest<EnvironmentDirectory>(
            '/api/environments/' + environment + '/directories?' + params,
            'GET',
            undefined,
            abort.signal,
          )
          if (abort.signal.aborted) return
          entries.push(...result.entries)
          pages++
          after = result.next
          if (!after || i === count - 1) {
            const next = { ...result, entries }
            listing.current = next
            pagesRead.current = pages
            setError('')
            setPage(next)
            break
          }
        }
      } catch (cause) {
        if (abort.signal.aborted) return
        const reason = cause instanceof Error ? cause.message : 'directory_unavailable'
        const retryable =
          cause instanceof TeamRequestError &&
          (cause.status === 429 || cause.status >= 500) &&
          reason !== 'node_offline'
        if (!retryable) {
          listing.current = undefined
          pagesRead.current = 1
          setPage(undefined)
        }
        setError(reason)
      } finally {
        scope?.removeEventListener('abort', cancel)
        if (request.current === abort) {
          request.current = undefined
          setBusy(false)
        }
      }
    },
    [environment, path],
  )
  useEffect(() => {
    void read(false)
    const remove = observe((signal) => read(false, signal))
    return () => {
      remove()
      request.current?.abort()
      request.current = undefined
    }
  }, [observe, read])
  const unavailable = error === 'node_offline' ? 'place.offline' : 'place.unavailable'
  const problem = error && (
    <li className={css.note} role="status">
      {t(page ? 'workingFile.directoryReadFailed' : unavailable)}
    </li>
  )
  if (!page)
    return (
      problem || (
        <li className={css.note} role="status">
          {t('workingFile.loading')}
        </li>
      )
    )
  return (
    <>
      {problem}
      {page.entries.length === 0 && <li className={css.note}>{t('workingFile.empty')}</li>}
      {sorted(page.entries).map((item) => (
        <Entry key={item.path} item={item} tree={tree} />
      ))}
      {page.next && (
        <li>
          <button type="button" className={css.row} disabled={busy} onClick={() => void read(true)}>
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
              <IconFolderOpenRegular className={css.icon} size={16} />
            ) : (
              <IconFolderCloseRegular className={css.icon} size={16} />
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
  tab,
  environment,
  directory,
  visible,
  onOpen,
}: {
  tab: RefObject<HTMLButtonElement>
  environment: string
  directory: string
  visible: boolean
  onOpen: (entry: DirectoryEntry) => void
}) {
  const { t } = useI18n(),
    { observe, automatic, setAutomatic, refresh } = useDirectoryRefresh(visible)
  const root = useRef<HTMLDivElement>(null)
  const keyboard = useKeyboard()
  useKeyboardTarget(keyboard, 'page.refresh', () => {
    if (!visible || !root.current) return
    const focused = root.current.ownerDocument.activeElement
    if (focused && (tab.current === focused || root.current.contains(focused)))
      return () => void refresh()
  })
  return (
    <div
      ref={root}
      className={css.root}
      data-files-body
      data-files-state="tree"
      data-files-root={directory}
      data-files-environment={environment}
    >
      <div className={css.header}>
        <PathLabel className={css.path} path={directory} data-files-path />
        <button
          type="button"
          data-files-auto-refresh
          className={css.tool}
          aria-label={t('workingFile.autoRefresh')}
          aria-pressed={automatic}
          title={t(automatic ? 'workingFile.pauseRefresh' : 'workingFile.resumeRefresh')}
          onClick={() => setAutomatic(!automatic)}
        >
          {automatic ? <IconPauseOutlineRegular size={16} /> : <IconPlayOutlineRegular size={16} />}
        </button>
        <button
          type="button"
          data-files-reload
          className={css.tool}
          aria-label={t('workingFile.reload')}
          onClick={() => void refresh()}
        >
          <IconRefreshOutlineRegular size={16} />
        </button>
      </div>
      <div className={css.body}>
        <ul className={css.level}>
          <Level
            key={[environment, directory].join(':')}
            path={directory}
            tree={{ environment, observe, openFile: onOpen }}
          />
        </ul>
      </div>
    </div>
  )
}
