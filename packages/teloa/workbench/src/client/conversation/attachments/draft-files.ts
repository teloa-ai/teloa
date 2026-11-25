import { useSyncExternalStore } from 'react'
import { conversationFileMetadata, maxMessageFiles } from '@teloa/protocol'

export type DraftFile = { id: string; file: File }
type Snapshot = { files: DraftFile[]; ready: boolean; temporary: boolean }
const empty: Snapshot = { files: [], ready: false, temporary: false }
type Entry = {
  scope: string
  key: string
  value: Snapshot
  loaded: Promise<void>
  writes: Promise<void>
  controller: AbortController
  alive: boolean
  listeners: Set<() => void>
}
const entries = new Map<string, Entry>()
const signedOut = new Set<string>()
let db: Promise<IDBDatabase> | undefined
function database() {
  return (db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open('teloa-conversation-file-drafts', 1)
    opening.onupgradeneeded = () =>
      opening.result
        .createObjectStore('drafts', { keyPath: ['scope', 'key'] })
        .createIndex('scope', 'scope')
    opening.onsuccess = () => {
      opening.result.onversionchange = () => {
        opening.result.close()
        db = undefined
      }
      resolve(opening.result)
    }
    opening.onerror = () => reject(opening.error)
    opening.onblocked = () => reject(Error('attachment_storage_unavailable'))
  }).catch((error) => {
    db = undefined
    throw error
  }))
}
async function transaction<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const connection = await database()
  return new Promise<T>((resolve, reject) => {
    const tx = connection.transaction('drafts', mode),
      request = run(tx.objectStore('drafts'))
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error ?? Error('attachment_storage_unavailable'))
    tx.onerror = () => reject(tx.error ?? Error('attachment_storage_unavailable'))
  })
}
let tab: string | undefined
function tabId() {
  if (tab) return tab
  try {
    tab = sessionStorage.getItem('teloa:attachment-tab') ?? crypto.randomUUID()
    sessionStorage.setItem('teloa:attachment-tab', tab)
  } catch {
    tab = crypto.randomUUID()
  }
  return tab
}
function notify(entry: Entry, value: Snapshot) {
  if (!entry.alive) return
  entry.value = value
  for (const listener of entry.listeners) listener()
}
function entryFor(scope: string, id: string) {
  const key = tabId() + ':' + id,
    address = JSON.stringify([scope, key])
  const saved = entries.get(address)
  if (saved) return saved
  const entry: Entry = {
    scope,
    key,
    value: empty,
    loaded: Promise.resolve(),
    writes: Promise.resolve(),
    controller: new AbortController(),
    alive: true,
    listeners: new Set(),
  }
  entries.set(address, entry)
  entry.loaded = transaction('readonly', (store) => store.get([scope, key]))
    .then((row) => {
      const files: DraftFile[] = row?.files ?? []
      if (
        !Array.isArray(files) ||
        files.some((v) => !v || typeof v.id !== 'string' || !(v.file instanceof File))
      )
        throw Error('attachment_draft_invalid')
      notify(entry, { files, ready: true, temporary: false })
    })
    .catch(() => notify(entry, { files: [], ready: true, temporary: true }))
  return entry
}
/** Capture immutable file objects before changing views. Writes commit in the same order as the edits. */
async function change(entry: Entry, update: (files: DraftFile[]) => DraftFile[]) {
  await entry.loaded
  if (!entry.alive) return
  const files = update(entry.value.files)
  if (files === entry.value.files) return
  notify(entry, { ...entry.value, files })
  const { scope, key } = entry
  entry.writes = entry.writes
    .then(async () => {
      if (!entry.alive) return
      if (files.length) await transaction('readwrite', (store) => store.put({ scope, key, files }))
      else await transaction('readwrite', (store) => store.delete([scope, key]))
      if (entry.value.files === files && entry.value.temporary)
        notify(entry, { ...entry.value, temporary: false })
    })
    .catch(() => notify(entry, { ...entry.value, temporary: true }))
  await entry.writes
}
export async function forgetSentFiles(scope: string, id: string, selected: readonly string[]) {
  if (!selected.length || signedOut.has(scope)) return
  const keep = new Set(selected)
  await change(entryFor(scope, id), (files) =>
    files.some((v) => keep.has(v.id)) ? files.filter((v) => !keep.has(v.id)) : files,
  )
}
export async function forgetFileDrafts(scope: string) {
  signedOut.add(scope)
  const pending: Promise<void>[] = []
  for (const [key, entry] of entries)
    if (entry.scope === scope) {
      notify(entry, empty)
      entry.controller.abort()
      entry.alive = false
      entries.delete(key)
      pending.push(entry.writes)
    }
  await Promise.all(pending)
  await transaction('readwrite', (store) => {
    const cursor = store.index('scope').openCursor(IDBKeyRange.only(scope))
    cursor.onsuccess = () => {
      const current = cursor.result
      if (current) {
        current.delete()
        current.continue()
      }
    }
    return cursor
  }).catch(() => {})
}
export function useFileDraft(scope: string, id: string | undefined) {
  const entry = id ? entryFor(scope, id) : undefined
  const state = useSyncExternalStore(
    (listener) => {
      entry?.listeners.add(listener)
      return () => {
        entry?.listeners.delete(listener)
      }
    },
    () => entry?.value ?? empty,
  )
  return {
    ...state,
    snapshot: () => entry?.value ?? empty,
    signal: entry?.controller.signal,
    add: async (files: readonly File[]) => {
      if (!entry || !files.length) return
      const added = files.map((file) => ({ id: crypto.randomUUID(), file }))
      // Use the public name, type and size rules now. The part stream supplies the authoritative digest on send.
      if (
        added.some(
          (item) =>
            !conversationFileMetadata.safeParse({
              name: item.file.name,
              mediaType: item.file.type,
              bytes: item.file.size,
            }).success,
        )
      )
        throw Error('invalid_attachment_upload')
      await change(entry, (current) => {
        if (current.length + added.length > maxMessageFiles)
          throw Error('attachment_count_exceeded')
        return [...current, ...added]
      })
    },
    remove: (fileId: string) =>
      entry ? change(entry, (files) => files.filter((v) => v.id !== fileId)) : Promise.resolve(),
    persisted: async () => {
      await entry?.loaded
      await entry?.writes
    },
  }
}
