import { forgetFileDrafts } from './attachments/draft-files.ts'
import { useSyncExternalStore } from 'react'

const cached = new Map<string, string>()
const revisions = new Map<string, number>()
const temporary = new Set<string>()
const listeners = new Set<() => void>()
const prefix = (scope: string) => 'teloa:draft:' + scope + ':'
type Surface = 'full' | 'quick' | 'resource' | 'group-reply' | 'workspace-search' | 'task-sources'

export function isDraftTemporary(scope: string, id: string, surface: Surface) {
  return temporary.has(prefix(scope) + surface + ':' + id)
}

export function draftRevision(scope: string, id: string, surface: Surface) {
  return revisions.get(prefix(scope) + surface + ':' + id) ?? 0
}

export function readDraft(scope: string, id: string, surface: Surface) {
  const key = prefix(scope) + surface + ':' + id
  const value = cached.get(key)
  if (value !== undefined) return value
  try {
    return sessionStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

export function draftTaskIds(scope: string, id: string): string[] {
  try {
    const saved: unknown = JSON.parse(readDraft(scope, id, 'task-sources'))
    return Array.isArray(saved) && saved.every((value) => typeof value === 'string') ? saved : []
  } catch {
    return []
  }
}

export function saveDraftTaskIds(scope: string, id: string, sources: string[]) {
  return saveDraft(scope, id, 'task-sources', sources.length ? JSON.stringify(sources) : '')
}
export function saveDraft(scope: string, id: string, surface: Surface, value: string) {
  const key = prefix(scope) + surface + ':' + id
  const changed = readDraft(scope, id, surface) !== value
  if (!changed && !temporary.has(key)) return true
  if (changed) revisions.set(key, (revisions.get(key) ?? 0) + 1)
  cached.set(key, value)
  try {
    if (value) sessionStorage.setItem(key, value)
    else sessionStorage.removeItem(key)
    temporary.delete(key)
  } catch {
    temporary.add(key)
  }
  for (const listen of listeners) listen()
  return !temporary.has(key)
}
export function forgetDrafts(scope: string) {
  void forgetFileDrafts(scope)
  const selected = prefix(scope)
  for (const key of cached.keys()) if (key.startsWith(selected)) cached.delete(key)
  for (const key of revisions.keys()) if (key.startsWith(selected)) revisions.delete(key)
  for (const key of temporary) if (key.startsWith(selected)) temporary.delete(key)
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith(selected)) sessionStorage.removeItem(key)
  } catch {
    /* Storage is optional. */
  }
  for (const listen of listeners) listen()
}
function subscribe(listen: () => void) {
  listeners.add(listen)
  return () => {
    listeners.delete(listen)
  }
}
export function useFullDraft(scope: string, id?: string) {
  const value = useSyncExternalStore(subscribe, () => (id ? readDraft(scope, id, 'full') : ''))
  return [
    value,
    (next: string) => {
      if (id) {
        if (!next.trim()) saveDraftTaskIds(scope, id, [])
        saveDraft(scope, id, 'full', next)
      }
    },
  ] as const
}
