import { ChevronRight, Link2 } from 'lucide-react'
import type { DirectoryEntry } from '@teloa/protocol'
import { FileTypeIcon } from '../conversation/primitives/FileTypeIcon.tsx'
import {
  IconFolderCloseRegular,
  IconFolderOpenRegular,
} from '../conversation/primitives/icons/index.tsx'
import css from './FilesBody.module.css'

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
export function sortDirectoryEntries(entries: readonly DirectoryEntry[]) {
  return [...entries].sort(
    (a, b) =>
      Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
      byName.compare(a.name, b.name),
  )
}

/** Tree and picker own navigation. This row only describes what the selected Node returned. */
export function DirectoryEntryRow({
  entry,
  open,
  expanded,
}: {
  entry: DirectoryEntry
  open?: (() => void) | undefined
  expanded?: boolean | undefined
}) {
  const FolderIcon = expanded ? IconFolderOpenRegular : IconFolderCloseRegular
  const content = (
    <>
      {entry.kind === 'directory' ? (
        <FolderIcon size={16} className={css.icon} />
      ) : entry.kind === 'link' ? (
        <Link2 size={16} className={css.icon} aria-hidden />
      ) : (
        <FileTypeIcon path={entry.name} size={16} className={css.fileIcon} />
      )}
      <span className={css.name}>{entry.name}</span>
      {open && entry.kind !== 'file' && (
        <ChevronRight size={13} className={css.disclosure} aria-hidden />
      )}
    </>
  )
  return open ? (
    <button
      data-directory-entry-row
      type="button"
      className={css.row}
      aria-expanded={expanded}
      title={entry.name}
      onClick={open}
    >
      {content}
    </button>
  ) : (
    <span
      data-directory-entry-row
      className={css.row + ' ' + css.other}
      title={entry.name}
      aria-disabled="true"
    >
      {content}
    </span>
  )
}
