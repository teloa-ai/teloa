import { useEffect, useId, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import { ChevronRight, MoreHorizontal, X } from 'lucide-react'
import type { DialogueFolder, FolderEntry } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { RequestStatus } from '../../business/read.tsx'
import { DirectoryFilterPopover } from '../../DirectoryFilterPopover.tsx'
import { openDialog } from '../../dialog-focus.ts'
import { useDialogDismiss } from '../../use-dialog-dismiss.ts'
import { useLightDraft } from '../../light-dialog-drafts.ts'
import type { FolderController } from './folder-state.ts'
import base from './dialog-base.module.css'
import actions from './ConversationActions.module.css'
import css from './DialogueDirectory.module.css'

export function EntryFolderMenu({
  org,
  entry,
  title,
  folderId,
  allowMove = true,
  children,
}: {
  org: FolderController
  entry: FolderEntry
  title: string
  folderId: string | null
  allowMove?: boolean
  children?: ReactNode
}) {
  const { t } = useI18n()
  if (!children && !org.state?.folders.length) return null
  return (
    <DirectoryFilterPopover
      label={t('folders.manage', { name: title })}
      icon={<MoreHorizontal size={16} />}
      closeOnSelect
      panelClassName={css.folderMenu}
    >
      {children}
      {allowMove && !!org.state?.folders.length && (
        <button
          type="button"
          onClick={() => org.open({ kind: 'move', entry, title, from: folderId })}
        >
          {t('folders.move')}
        </button>
      )}
    </DirectoryFilterPopover>
  )
}
export function FolderSection({
  org,
  folder,
  count,
  query,
  children,
}: {
  org: FolderController
  folder?: DialogueFolder
  count: number
  query: string
  children: ReactNode
}) {
  const { t } = useI18n()
  const [hovered, setHovered] = useState<FolderController['drag']>()
  const over = !!org.drag && hovered === org.drag
  const expanded = !folder || !folder.collapsed || !!query
  const folderId = folder?.id
  useEffect(() => {
    if (!over || expanded || !folderId || !hovered) return
    const timer = setTimeout(
      () => hovered.apply({ kind: 'collapse', folderId, collapsed: false }),
      450,
    )
    return () => clearTimeout(timer)
  }, [over, expanded, folderId, hovered])
  const target: HTMLAttributes<HTMLElement> = {
    onDragLeave: (event) => {
      if (
        !(event.relatedTarget instanceof Node) ||
        !event.currentTarget.contains(event.relatedTarget)
      )
        setHovered(undefined)
    },
    onDragOver: (event) => {
      if (org.drag) {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setHovered(org.drag)
      }
    },
    onDrop: (event) => {
      const dragged = org.drag
      if (!dragged) return
      event.preventDefault()
      setHovered(undefined)
      org.endDrag()
      if (dragged.from === (folderId ?? null) && !folder?.collapsed) return
      dragged.apply({
        kind: 'move',
        entry: dragged.entry,
        fromFolderId: dragged.from,
        folderId: folderId ?? null,
        expandDestination: true,
      })
    },
  }
  if (!folder)
    return (
      <section
        {...target}
        data-drop-target={(org.drag && over) || undefined}
        className={css.unfiledSection}
        aria-label={t('folders.unfiled')}
      >
        {!!org.state?.folders.length && <div className={css.unfiled}>{t('folders.unfiled')}</div>}
        {children}
      </section>
    )
  if (query && !count) return null
  return (
    <section
      {...target}
      data-drop-target={(org.drag && over) || undefined}
      className={css.folder}
      aria-label={folder.name}
    >
      <header>
        <button
          type="button"
          // Firefox suppresses the native drop on a disabled button under the pointer.
          disabled={!!query || (org.busy && !over)}
          aria-expanded={expanded}
          onClick={() =>
            void org.save({ kind: 'collapse', folderId: folder.id, collapsed: !folder.collapsed })
          }
        >
          <ChevronRight size={14} aria-hidden className={expanded ? css.expanded : undefined} />
          <strong>{folder.name}</strong>
          {count > 0 && <small>{count}</small>}
        </button>
        <DirectoryFilterPopover
          label={t('folders.manage', { name: folder.name })}
          icon={<MoreHorizontal size={16} />}
          closeOnSelect
          panelClassName={css.folderMenu}
        >
          <button type="button" onClick={() => org.open({ kind: 'rename', folder })}>
            {t('folders.rename')}
          </button>
          <button type="button" onClick={() => org.open({ kind: 'remove', folder })}>
            {t('folders.remove')}
          </button>
        </DirectoryFilterPopover>
      </header>
      {expanded && <div>{children}</div>}
    </section>
  )
}
export function FolderDialogs({ org }: { org: FolderController }) {
  const { t } = useI18n(),
    edit = org.dialog
  if (!edit) {
    if (org.writeError)
      return (
        <p role="alert">
          {t(org.writeError === 'folder_revision_changed' ? 'folders.changed' : 'folders.failed')}
        </p>
      )
    if (org.error)
      return (
        <>
          <RequestStatus error={org.error} />
          <button type="button" onClick={org.refresh}>
            {t('common.retry')}
          </button>
        </>
      )
    return null
  }
  const key =
    edit.target.kind +
    ':' +
    ('folder' in edit.target
      ? edit.target.folder.id
      : edit.target.kind === 'move'
        ? edit.target.entry.id
        : '')
  return <FolderEditor key={key} org={org} draftKey={org.session + ':' + key} edit={edit} />
}
function FolderEditor({
  org,
  draftKey,
  edit,
}: {
  org: FolderController
  draftKey: string
  edit: NonNullable<FolderController['dialog']>
}) {
  const { t } = useI18n(),
    { target } = edit,
    dialog = useRef<HTMLDialogElement>(null),
    first = useRef<HTMLInputElement | HTMLSelectElement | null>(null)
  const [value, setValue, clearDraft] = useLightDraft<string>(draftKey, () =>
    target.kind === 'move'
      ? (target.from ?? '')
      : target.kind === 'rename'
        ? target.folder.name
        : '',
  )
  const id = useId(),
    dismiss = useDialogDismiss(org.close, !org.busy)
  useEffect(() => openDialog(dialog.current, first.current), [])
  const title = t(
    target.kind === 'create'
      ? 'folders.create'
      : target.kind === 'rename'
        ? 'folders.rename'
        : target.kind === 'remove'
          ? 'folders.remove'
          : 'folders.move',
  )
  const currentName =
    'folder' in target ? org.state?.folders.find((f) => f.id === target.folder.id)?.name : undefined
  const changed =
    edit.revision !== org.state?.revision &&
    (target.kind !== 'move' || org.writeError === 'folder_revision_changed')
  const missing =
    ('folder' in target && !org.state?.folders.some((f) => f.id === target.folder.id)) ||
    (target.kind === 'move' && !!value && !org.state?.folders.some((f) => f.id === value))
  async function submit() {
    const change =
      target.kind === 'create'
        ? { kind: 'create' as const, name: value }
        : target.kind === 'rename'
          ? { kind: 'rename' as const, folderId: target.folder.id, name: value }
          : target.kind === 'remove'
            ? { kind: 'remove' as const, folderId: target.folder.id }
            : {
                kind: 'move' as const,
                entry: target.entry,
                fromFolderId: target.from,
                folderId: value || null,
              }
    if (await org.save(change, edit.revision)) {
      clearDraft()
      org.close()
    }
  }
  const error =
    org.writeError === 'folder_name_taken'
      ? 'folders.duplicate'
      : org.writeError === 'invalid_dialogue_folder'
        ? 'folders.invalid'
        : org.writeError === 'folder_revision_changed'
          ? 'folders.changed'
          : 'folders.failed'
  return (
    <dialog
      ref={dialog}
      className={base.dialog + ' ' + actions.dialog}
      aria-labelledby={id}
      {...dismiss}
    >
      <div className={actions.content}>
        <header className={actions.header}>
          <h2 id={id}>{title}</h2>
          <button
            type="button"
            className={actions.close}
            aria-label={t('market.common.close')}
            disabled={org.busy}
            onClick={org.close}
          >
            <X size={16} />
          </button>
        </header>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          {target.kind === 'move' ? (
            <>
              <p className={actions.subject}>{target.title}</p>
              <label className={actions.field}>
                {t('folders.label')}
                <select
                  ref={(el) => {
                    first.current = el
                  }}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                >
                  <option value="">{t('folders.unfiled')}</option>
                  {org.state?.folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : target.kind === 'remove' ? (
            <>
              <p className={actions.subject}>{target.folder.name}</p>
              <p>{t('folders.removeHint')}</p>
            </>
          ) : (
            <label className={actions.field}>
              {t('folders.name')}
              <input
                ref={(el) => {
                  first.current = el
                }}
                value={value}
                maxLength={80}
                required
                onChange={(e) => setValue(e.target.value)}
              />
            </label>
          )}
          {changed && (
            <p role="status">
              {t('folders.changed')}
              {currentName && ' · ' + currentName}{' '}
              <button type="button" disabled={org.busy} onClick={org.rebase}>
                {t('folders.rebase')}
              </button>
            </p>
          )}
          {org.writeError && !(changed && org.writeError === 'folder_revision_changed') && (
            <p role="alert" className={actions.error}>
              {t(error)}
            </p>
          )}
          <footer className={actions.footer}>
            <button
              data-teloa-action="secondary"
              type="button"
              disabled={org.busy}
              onClick={org.close}
            >
              {t('task.form.cancel')}
            </button>
            <button
              type="submit"
              data-teloa-action="primary"
              disabled={org.busy || (!org.outcomeUnknown && (missing || changed))}
            >
              {t(target.kind === 'remove' ? 'folders.remove' : 'folders.save')}
            </button>
          </footer>
        </form>
      </div>
    </dialog>
  )
}
