import { useMemo, useReducer } from 'react'
import type { PreparationInput } from '@teloa/protocol'

export interface PendingPreparation {
  id: string
  key: string
  label: string
  createAnother: boolean
}

export function preparationKey(kind: string, digest: string, target: PreparationInput['target']) {
  return JSON.stringify([kind, digest, target])
}

function read(scope: string): PendingPreparation[] {
  try {
    const value = JSON.parse(sessionStorage.getItem(scope) ?? 'null')
    if (Array.isArray(value))
      return value.filter(
        (r) =>
          r &&
          typeof r.id === 'string' &&
          typeof r.key === 'string' &&
          typeof r.label === 'string' &&
          typeof r.createAnother === 'boolean',
      )
    // Earlier builds kept one request with the original confirmation flag inside its key.
    if (value && typeof value.key === 'string' && typeof value.id === 'string') {
      const [kind, digest, target, createAnother] = JSON.parse(value.key)
      const label = target?.name ?? target?.teamId
      if (
        typeof kind === 'string' &&
        typeof digest === 'string' &&
        typeof label === 'string' &&
        typeof createAnother === 'boolean'
      )
        return [
          {
            key: preparationKey(kind, digest, target),
            id: value.id,
            label,
            createAnother,
          },
        ]
    }
  } catch {
    /* A tab without storage can still reconcile its outstanding requests in memory. */
  }
  return []
}

export function usePreparationRequests(scope: string) {
  const store = useMemo(() => ({ items: read(scope) }), [scope])
  const [, changed] = useReducer((v: number) => v + 1, 0)
  function save(items: PendingPreparation[]) {
    store.items = items
    try {
      if (items.length) sessionStorage.setItem(scope, JSON.stringify(items))
      else sessionStorage.removeItem(scope)
    } catch {
      /* The in-memory request is still available in this tab. */
    }
    changed()
  }
  return {
    items: store.items,
    find: (key: string) => store.items.find((r) => r.key === key),
    begin(key: string, label: string, createAnother: boolean) {
      const existing = store.items.find((r) => r.key === key)
      if (existing) return existing
      const request = { key, id: crypto.randomUUID(), label, createAnother }
      save([...store.items, request])
      return request
    },
    finish(id: string) {
      save(store.items.filter((r) => r.id !== id))
    },
  }
}
