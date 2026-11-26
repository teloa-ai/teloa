import { useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import { z } from 'zod'
import { changeMemory, createMemory } from '@teloa/protocol'
import { preferenceStorageKey } from './preference-storage.ts'

export const preferenceChange = z.union([
  z.strictObject({ entry: z.null(), input: createMemory }),
  z.strictObject({ entry: z.uuid(), input: changeMemory }),
])
export type PreferenceChange = z.infer<typeof preferenceChange>
const messageSource = z.strictObject({
  kind: z.literal('message'),
  conversationId: z.uuid(),
  messageId: z.uuid(),
})
const preferenceDraft = z.strictObject({
  target: z.union([z.literal('new'), z.uuid()]),
  title: z.string().max(240),
  body: z.string().max(8192),
  base: z.int().nonnegative(),
  kind: z.enum(['owner', 'message']),
  source: messageSource.nullable(),
  before: z
    .string()
    .regex(/^[1-9][0-9]{0,17}$/)
    .nullable(),
})
export type PreferenceDraft = z.infer<typeof preferenceDraft>
export function samePreferenceDraft(left: PreferenceDraft | null, right: PreferenceDraft | null) {
  if (!left || !right) return left === right
  return (
    left.target === right.target &&
    left.title === right.title &&
    left.body === right.body &&
    left.base === right.base &&
    left.before === right.before &&
    left.kind === right.kind &&
    left.source?.conversationId === right.source?.conversationId &&
    left.source?.messageId === right.source?.messageId
  )
}
const journal = z.strictObject({
  draft: preferenceDraft.nullable(),
  command: preferenceChange.nullable(),
})
type Journal = z.infer<typeof journal>
const blank: Journal = { draft: null, command: null }

/** Both projects and browser tabs address the same owner's unfinished edit on this device. */
export function usePreferenceJournal(scope: string) {
  const key = preferenceStorageKey(scope)
  const subscribe = useCallback(
    (notify: () => void) => {
      const changed = (event: StorageEvent) => {
        if (event.key === key || event.key === null) notify()
      }
      window.addEventListener('storage', changed)
      window.addEventListener(key, notify)
      return () => {
        window.removeEventListener('storage', changed)
        window.removeEventListener(key, notify)
      }
    },
    [key],
  )
  const read = useCallback(() => {
    try {
      return localStorage.getItem(key)
    } catch {
      return undefined
    }
  }, [key])
  const raw = useSyncExternalStore(subscribe, read)
  const current = useMemo(() => {
    try {
      return raw === null ? blank : raw === undefined ? null : journal.parse(JSON.parse(raw))
    } catch {
      return null
    }
  }, [raw])
  const [failure, setFailure] = useState('')
  function write(next: Journal | null, previous: string | null | undefined) {
    try {
      if (previous === undefined) throw Error()
      if (read() !== previous) {
        setFailure('error.conflict')
        return false
      }
      if (next && (next.command || next.draft)) localStorage.setItem(key, JSON.stringify(next))
      else localStorage.removeItem(key)
      window.dispatchEvent(new Event(key))
      setFailure('')
      return true
    } catch {
      setFailure('roleMemory.edit.storage')
      return false
    }
  }
  // Read again at the point of mutation. A late receipt may only complete its original request.
  function update(change: (value: Journal) => Journal | null) {
    const previous = read()
    try {
      if (previous === undefined) throw Error()
      const value = previous === null ? blank : journal.parse(JSON.parse(previous))
      const next = change(value)
      if (!next) {
        setFailure('error.conflict')
        return false
      }
      return write(next, previous)
    } catch {
      setFailure('roleMemory.edit.storage')
      return false
    }
  }
  function rememberDraft(next: PreferenceDraft | null, expected: PreferenceDraft | null) {
    return update((v) =>
      !v.command && samePreferenceDraft(v.draft, expected) ? { ...v, draft: next } : null,
    )
  }
  return {
    current,
    update,
    rememberDraft,
    damaged: raw !== undefined && !current,
    discardDamaged: () => write(null, raw),
    error: raw === undefined ? 'roleMemory.edit.storage' : failure,
  }
}
