import { useState, type DragEvent } from 'react'
import type {
  DialogueFolder,
  DialogueFolderChange,
  DialogueFolders,
  FolderEntry,
} from '@teloa/protocol'
import { useBusinessRead } from '../../business/read.tsx'
import { useWorkbenchWrite } from '../../use-workbench-write.ts'

const path = '/api/work/dialogue-folders'
type Edit =
  | { kind: 'create' }
  | { kind: 'rename'; folder: DialogueFolder }
  | { kind: 'remove'; folder: DialogueFolder }
  | { kind: 'move'; entry: FolderEntry; title: string; from: string | null }
type FolderChange = DialogueFolderChange['change']
type FolderDrag = {
  entry: FolderEntry
  from: string | null
  apply: (change: FolderChange) => void
}
export function useDialogueFolders(session: string, revision: number) {
  const [version, refresh] = useState(0),
    state = useBusinessRead<DialogueFolders>(path, version + revision, true)
  const write = useWorkbenchWrite(session, 'dialogue-folders')
  const [dialog, edit] = useState<{ target: Edit; revision: number }>(),
    [drag, dragging] = useState<FolderDrag>()
  function open(target: Edit) {
    write.clearError()
    if (state.data) edit({ target, revision: state.data.revision })
  }
  async function save(change: FolderChange, base = state.data?.revision) {
    if (base === undefined) return
    const result = await write.send<{ revision: number; folderId: string | null }>(
      path + '/changes',
      { expectedRevision: base, change },
      'POST',
      undefined,
      change,
    )
    refresh((n) => n + 1)
    return result
  }
  function startDrag(entry: FolderEntry, from: string | null) {
    if (!state.data || write.busy) return
    // A drop can arrive before the hover expansion receipt or its directory refresh.
    let revision = Promise.resolve<number | undefined>(state.data.revision)
    dragging({
      entry,
      from,
      apply(change) {
        revision = revision.then(async (base) =>
          base === undefined ? undefined : (await save(change, base))?.revision,
        )
      },
    })
  }
  return {
    session,
    state: state.data,
    error: state.error,
    writeError: write.error,
    outcomeUnknown: !!write.error && (write.status === undefined || write.status >= 500),
    busy: write.busy,
    dialog,
    open,
    close: () => {
      write.clearError()
      edit(undefined)
    },
    refresh: () => refresh((n) => n + 1),
    rebase: () => {
      write.clearError()
      if (dialog && state.data) edit({ ...dialog, revision: state.data.revision })
    },
    save,
    drag,
    startDrag,
    endDrag: () => dragging(undefined),
  }
}
export type FolderController = ReturnType<typeof useDialogueFolders>
export function draggableEntry(folders: FolderController, entry: FolderEntry, from: string | null) {
  return {
    draggable: !!folders.state?.folders.length && (!folders.busy || !!folders.drag),
    onDragStart: (event: DragEvent) => {
      folders.startDrag(entry, from)
      event.dataTransfer.setData('application/x-teloa-dialogue-entry', JSON.stringify(entry))
      event.dataTransfer.effectAllowed = 'move'
    },
    onDragEnd: folders.endDrag,
  }
}
