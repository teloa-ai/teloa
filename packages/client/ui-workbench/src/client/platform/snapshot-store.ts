import { useSyncExternalStore } from 'react'

export interface ObservableSnapshot<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

export interface SnapshotStore<T> extends ObservableSnapshot<T> {
  set(next: T | ((prev: T) => T)): void
}

export function createSnapshotStore<T>(initial: T): SnapshotStore<T> {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe: listener => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set: next => {
      const resolved = typeof next === 'function' ? (next as (prev: T) => T)(value) : next
      if (Object.is(resolved, value)) return
      value = resolved
      for (const listener of [...listeners]) listener()
    },
  }
}

export type StoreActionMap<S> = Record<string, (state: S, ...args: any[]) => any>

type BoundActionMap<A extends Record<string, (...args: any[]) => any>> = {
  [K in keyof A]: A[K] extends (state: any, ...args: infer P) => infer R ? (...args: P) => R : never
}

export interface StoreInstance<S, A extends StoreActionMap<S>> extends ObservableSnapshot<S> {
  actions: BoundActionMap<A>
}

export interface StoreDefinition<S = any, A extends StoreActionMap<S> = any> {
  readonly __state?: S
  readonly __actions?: A
  create(): StoreInstance<S, A>
}

export type BoundActions<T> =
  T extends StoreDefinition<any, infer A>
    ? BoundActionMap<A>
    : T extends Record<string, (...args: any[]) => any>
      ? BoundActionMap<T>
      : never

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
}

function deepClonePlain<T>(value: T): T {
  if (Array.isArray(value)) return value.map(deepClonePlain) as unknown as T
  if (isPlainObject(value)) {
    const copy: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) copy[key] = deepClonePlain(item)
    return copy as T
  }
  return value
}

function reconcile<T>(prev: T, next: T): T {
  if (Object.is(prev, next)) return prev
  if (Array.isArray(prev) && Array.isArray(next)) {
    let same = prev.length === next.length
    const out = next.map((item, idx) => {
      const rec = idx < prev.length ? reconcile(prev[idx], item) : item
      if (!same || !Object.is(rec, prev[idx])) same = false
      return rec
    })
    return same ? prev : (out as unknown as T)
  }
  if (isPlainObject(prev) && isPlainObject(next)) {
    const prevKeys = Object.keys(prev)
    const nextKeys = Object.keys(next)
    let same = prevKeys.length === nextKeys.length
    const out: Record<string, unknown> = {}
    for (const key of nextKeys) {
      const has = Object.prototype.hasOwnProperty.call(prev, key)
      const rec = has ? reconcile(prev[key], next[key]) : next[key]
      if (!has || !Object.is(rec, prev[key])) same = false
      out[key] = rec
    }
    return same ? prev : (out as T)
  }
  return next
}

export function defineStore<S, A extends StoreActionMap<S>>(config: {
  init: () => S
  actions: A
}): StoreDefinition<S, A> {
  return {
    create(): StoreInstance<S, A> {
      let state = config.init()
      const listeners = new Set<() => void>()
      const notify = () => {
        for (const listener of [...listeners]) listener()
      }
      const bound = {} as Record<string, (...args: unknown[]) => unknown>
      for (const [name, handler] of Object.entries(config.actions)) {
        bound[name] = (...args: unknown[]) => {
          const draft = deepClonePlain(state)
          const result = handler(draft, ...args)
          const reconciled = reconcile(state, draft)
          if (!Object.is(reconciled, state)) {
            state = reconciled
            notify()
          }
          return result
        }
      }
      return {
        getSnapshot: () => state,
        subscribe: listener => {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
        actions: bound as BoundActionMap<A>,
      }
    },
  }
}

export function useSnapshotStore<T>(store: ObservableSnapshot<T>): T {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}

export interface MutableSessionEventWindow<E = any> {
  entries: readonly E[]
  hasMore: boolean
  change: { kind: 'init' | 'replace' | 'prepend' | 'append'; entries: readonly E[] }
}

/** In-memory observable event source for session event projections and unit tests. */
export class MutableSessionEventSource<E = any> {
  private snapshot: MutableSessionEventWindow<E> = {
    entries: [],
    hasMore: false,
    change: { kind: 'init', entries: [] },
  }
  private readonly listeners = new Set<() => void>()

  private notify(): void {
    for (const listener of [...this.listeners]) listener()
  }

  getSnapshot = (): MutableSessionEventWindow<E> => this.snapshot

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  replace(entries: readonly E[], hasMore = false): void {
    const next = [...entries]
    this.snapshot = {
      entries: next,
      hasMore,
      change: { kind: 'replace', entries: next },
    }
    this.notify()
  }

  prepend(entries: readonly E[], hasMore = this.snapshot.hasMore): void {
    const prefix = [...entries]
    this.snapshot = {
      entries: [...prefix, ...this.snapshot.entries],
      hasMore,
      change: { kind: 'prepend', entries: prefix },
    }
    this.notify()
  }

  append(entry: E): void {
    this.snapshot = {
      entries: [...this.snapshot.entries, entry],
      hasMore: this.snapshot.hasMore,
      change: { kind: 'append', entries: [entry] },
    }
    this.notify()
  }
}
