import { useState } from 'react'
import type { LibraryChange, LibraryDirectory } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from './ResourceManager.module.css'

export type FolderEdit =
  | { kind: 'createFolder'; parent: string | null }
  | { kind: 'renameFolder' | 'moveFolder'; id: string }
  | { kind: 'place'; id: string; folder: string | null }

export function LibraryFolderEditor({
  edit,
  directory,
  session,
  close,
  saved,
  refresh,
}: {
  edit: FolderEdit
  directory: LibraryDirectory
  session: string
  close: () => void
  saved: (folder: string | null) => void
  refresh: () => void
}) {
  const { t } = useI18n()
  const write = useWorkbenchWrite(session, 'material-library')
  const folders = new Map(directory.folders.map((f) => [f.id, f]))
  const original =
    edit.kind === 'renameFolder' || edit.kind === 'moveFolder' ? folders.get(edit.id) : undefined
  const [revision, setRevision] = useState(directory.revision)
  const [name, setName] = useState(edit.kind === 'renameFolder' ? (original?.name ?? '') : '')
  const [target, setTarget] = useState(
    (edit.kind === 'place'
      ? edit.folder
      : edit.kind === 'createFolder'
        ? edit.parent
        : original?.parent) ?? '',
  )
  const naming = edit.kind === 'createFolder' || edit.kind === 'renameFolder'
  const title = t(
    edit.kind === 'createFolder'
      ? 'knowledge.manager.newFolder'
      : edit.kind === 'renameFolder'
        ? 'knowledge.manager.rename'
        : 'knowledge.manager.move',
  )
  const destinations = directory.folders.flatMap((f) => {
    const names = [f.name]
    let ancestor = f
    while (true) {
      if (edit.kind === 'moveFolder' && ancestor.id === edit.id) return []
      const parent = ancestor.parent && folders.get(ancestor.parent)
      if (!parent) break
      names.unshift(parent.name)
      ancestor = parent
    }
    return [{ id: f.id, label: names.join(' / ') }]
  })
  async function submit() {
    let change: LibraryChange['change']
    switch (edit.kind) {
      case 'createFolder':
        change = { kind: edit.kind, parent: edit.parent, name: name.trim() }
        break
      case 'renameFolder':
        change = { kind: edit.kind, folder: edit.id, name: name.trim() }
        break
      case 'moveFolder':
        change = { kind: edit.kind, folder: edit.id, parent: target || null }
        break
      case 'place':
        change = { kind: edit.kind, document: edit.id, folder: target || null }
        break
    }
    const result = await write.send<{ folderId: string | null }>('/api/material-library/changes', {
      expectedRevision: revision,
      change,
    })
    if (result) saved(result.folderId)
    else refresh()
  }
  return (
    <ContextDrawer title={title} close={close} canClose={!write.busy} padded>
      <form
        className={css.folderForm}
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        {naming ? (
          <label>
            {t('knowledge.manager.folderName')}
            <input
              autoFocus
              maxLength={200}
              value={name}
              required
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        ) : (
          <label>
            {t('library.location')}
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">{t('navigation.resources')}</option>
              {destinations.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {write.error && <p role="alert">{write.error}</p>}
        {revision !== directory.revision && (
          <button type="button" onClick={() => setRevision(directory.revision)}>
            {t('roleGrant.refresh')}
          </button>
        )}
        <div>
          <button type="button" onClick={close} disabled={write.busy}>
            {t('knowledge.manager.cancel')}
          </button>
          <button
            type="submit"
            disabled={write.busy || revision !== directory.revision || (naming && !name.trim())}
          >
            {t('folders.save')}
          </button>
        </div>
      </form>
    </ContextDrawer>
  )
}
