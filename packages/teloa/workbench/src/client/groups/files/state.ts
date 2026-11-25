export type DraftItem = {
  key: string
  name: string
  file?: File
  fileId?: string
  state: 'uploading' | 'failed' | 'ready'
}
export type Entry = {
  items: DraftItem[]
  listeners: Set<() => void>
  uploads: Map<string, AbortController>
}
const scopes = new Map<string, Map<string, Entry>>()
export function groupDraft(scope: string, group: string) {
  let groups = scopes.get(scope)
  if (!groups) scopes.set(scope, (groups = new Map()))
  let entry = groups.get(group)
  if (!entry) groups.set(group, (entry = { items: [], listeners: new Set(), uploads: new Map() }))
  return entry
}
export function replace(entry: Entry, items: DraftItem[]) {
  entry.items = items
  for (const listen of entry.listeners) listen()
}
export function subscribe(entry: Entry, listen: () => void) {
  entry.listeners.add(listen)
  return () => {
    entry.listeners.delete(listen)
  }
}
export function forgetGroupFileDrafts(scope: string) {
  const groups = scopes.get(scope)
  if (!groups) return
  for (const entry of groups.values()) {
    for (const request of entry.uploads.values()) request.abort()
    replace(entry, [])
  }
  scopes.delete(scope)
}
