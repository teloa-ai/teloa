import {
  Fragment,
  createElement,
  useCallback,
  useMemo,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from 'react'
import type { BoundActions, ObservableSnapshot, StoreDefinition, StoreInstance } from './snapshot-store.ts'
import type { InputState, SessionId, SessionSnapshot, SessionsListState, UseSessions } from './types.ts'

export type { BoundActions }

export type Translate = (key: string, params?: Record<string, string | number>) => string

export interface LocaleNamespaceMap {
  [namespace: string]: string
}

export type HostObservable<T> = ObservableSnapshot<T>

export interface SlotMap {
  root: { kind: 'single'; scope: 'root'; owner?: Record<string, any> }
  sidebar: { kind: 'single'; scope: 'root'; owner?: Record<string, any> }
  'sidebar.settings': { kind: 'single'; scope: 'root'; owner?: Record<string, any> }
  'sidebar.workspaces': { kind: 'single'; scope: 'root'; owner?: Record<string, any> }
  'sidebar.panellist': { kind: 'list'; scope: 'root'; owner?: Record<string, any> }
  main: { kind: 'keyed'; scope: 'root'; owner?: Record<string, any> }
  rightbar: { kind: 'single'; scope: 'root'; owner?: Record<string, any> }
  'shell.overlay': { kind: 'list'; scope: 'root'; owner?: Record<string, any> }
  'settings.header': { kind: 'single'; scope: 'root'; owner?: Record<string, any> }
  'settings.action': { kind: 'list'; scope: 'root'; owner?: Record<string, any> }
  'settings.section': { kind: 'list'; scope: 'root'; owner?: { close?: () => void } }
  'settings.onboarding': {
    kind: 'list'
    scope: 'root'
    owner?: { stepId: string; complete: () => void; openSection: (id: string) => void }
  }
  'settings.general.item': { kind: 'list'; scope: 'root'; owner?: Record<string, any> }
  'settings.plugins.tab': { kind: 'list'; scope: 'root'; owner?: Record<string, any> }
  'plugins.detail.actions': { kind: 'list'; scope: 'root'; owner?: Record<string, any> }
  'conversation.chat.flow': { kind: 'list'; scope: 'session'; owner?: Record<string, any> }
  'conversation.chat.turnTail': { kind: 'list'; scope: 'session'; owner?: Record<string, any> }
  'conversation.chat.node': {
    kind: 'keyed'
    scope: 'session'
    owner?: { node: any; [key: string]: any }
  }
  'conversation.user.text.node': {
    kind: 'keyed'
    scope: 'session'
    owner?: { node: { type?: string; data: any }; [key: string]: any }
  }
  'conversation.session.header.utilities': { kind: 'list'; scope: 'session'; owner?: Record<string, any> }
  'conversation.hero.brand.mark': { kind: 'single'; scope: 'session'; owner?: { className?: string } }
  'conversation.input.dock': { kind: 'list'; scope: 'session'; owner?: Record<string, any> }
  'conversation.input.left': { kind: 'list'; scope: 'session'; owner?: Record<string, any> }
  'conversation.input.right': { kind: 'list'; scope: 'session'; owner?: Record<string, any> }
  'conversation.input.overlay': { kind: 'list'; scope: 'session'; owner?: Record<string, any> }
  'sidebar.right.pane.tab': { kind: 'keyed'; scope: 'session'; owner?: { tabId?: string; params?: any; [key: string]: any } }
  'sidebar.right.pane.tab.title': { kind: 'keyed'; scope: 'session'; owner?: { tabId?: string; params?: any; [key: string]: any } }
  'tool.call.toolview': { kind: 'keyed'; scope: 'session'; owner?: Record<string, any> }
}

type SlotEntryOf<Name extends string> = Name extends keyof SlotMap ? SlotMap[Name] : { scope?: string; owner?: Record<string, any> }

export type OwnerOf<Name extends string = string> = SlotEntryOf<Name> extends { owner?: infer O }
  ? O extends undefined
    ? Record<string, any>
    : NonNullable<O>
  : Record<string, any>

export type SessionIdOf<Name extends string = string> = SlotEntryOf<Name> extends { scope: 'session' }
  ? SessionId
  : SlotEntryOf<Name> extends { scope: 'session-maybe' }
    ? SessionId | undefined
    : SessionId

export type PropsRuntime<Name extends string = string, _Key extends string = string> = OwnerOf<Name> & {
  sessionId: SessionIdOf<Name>
  t: Translate
  useSession: <R = SessionSnapshot>(selector: (state: SessionSnapshot) => R) => R
  useSessions: UseSessions
  useInput: <R = InputState>(selector: (state: InputState) => R) => R
  [key: string]: any
}

export type PropsRenderSlots<Seats extends string = string> = {
  renderSlot: <K extends Seats>(
    name: K,
    owner?: Partial<OwnerOf<K>> & Record<string, any>,
    options?: { only?: string; key?: string; entryKey?: string; fallback?: ReactNode; sessionId?: string },
  ) => ReactNode
  renderSlotChain?: <K extends Seats>(
    name: K,
    owner?: Partial<OwnerOf<K>> & Record<string, any>,
    options?: { fallback?: ReactNode },
  ) => ReactNode
  renderFactorySlot?: <K extends Seats>(
    name: K,
    owner?: Partial<OwnerOf<K>> & Record<string, any>,
    options?: Record<string, any>,
  ) => ReactNode
  useFactorySlot?: (name: Seats) => (...args: any[]) => ReactNode
}

export type PropsStore<T = StoreDefinition<any, any>, A extends Record<string, (...args: any[]) => any> = any> =
  T extends StoreDefinition<infer S, infer Act>
    ? {
        state?: S
        useStore: <R = S>(selector: (state: S) => R) => R
        actions: BoundActions<StoreDefinition<S, Act>>
      }
    : {
        state?: T
        useStore: <R = T>(selector: (state: T) => R) => R
        actions: BoundActions<A>
      }

export type InjectFace<T = Record<string, any>> = T

export type SlotLabel = string | (() => string) | undefined

export function resolveSlotLabel(label: SlotLabel): string | undefined {
  if (typeof label === 'function') return label()
  return label
}

export interface SlotRegistrationOptions {
  name: string
  id?: string
  key?: string
  order?: number
  priority?: number
  label?: SlotLabel
  locale?: string
  children?: Record<string, { kind: string; scope: string }>
  store?: StoreDefinition<any, any>
  inject?: ((id?: any) => Record<string, any>) | undefined
}

export interface StoredEntry {
  options: Partial<SlotRegistrationOptions> & { id?: string; key?: string; order?: number; priority?: number; label?: SlotLabel }
  locale?: string | undefined
  component?: any
  inject?: ((id?: any) => Record<string, any>) | undefined
  children?: Record<string, { kind: string; scope: string }> | undefined
  store?: StoreDefinition<any, any> | undefined
}

export interface SlotRuntimeHooks {
  sessionId: SessionId | undefined
  injectVersion?: number
  t: Translate
  useSession: <R = SessionSnapshot | undefined>(selector: (state: any) => R) => R
  useSessions: UseSessions
  useInput: <R = InputState>(selector: (state: InputState) => R) => R
}

export type SlotRuntimeResolver = (
  slotName: string,
  entry: StoredEntry,
  explicitSessionId?: string,
) => SlotRuntimeHooks

export interface SlotRegistry {
  register(options: SlotRegistrationOptions, component?: ComponentType<any>): () => void
  inject(slotName: string, fn: () => () => void): () => void
  entries(slotName: string): readonly StoredEntry[]
  entriesOfSlot(slotName: string): readonly StoredEntry[]
  getVersion(slotName: string): number
  subscribe(slotName: string, listener: () => void): () => void
  provideRoot(value: { hooks?: Record<string, unknown>; runtime?: SlotRuntimeResolver }): () => void
  bindRuntime?(resolver: SlotRuntimeResolver): () => void
  renderSlot(
    slotName: string,
    owner?: Record<string, unknown>,
    options?: { only?: string; key?: string; entryKey?: string; sessionId?: string; fallback?: ReactNode },
  ): ReactNode
}

const SINGLE_SLOTS = new Set<string>([
  'root',
  'sidebar',
  'sidebar.settings',
  'sidebar.workspaces',
  'rightbar',
  'settings.header',
  'conversation.hero.brand.mark',
  'conversation.session.header.title',
  'teloa.conversation',
])

const EMPTY_SESSIONS_LIST: SessionsListState = {
  phase: 'ready',
  byId: {},
  ids: [],
}

const EMPTY_INPUT_STATE: InputState = {
  phase: 'plain',
  draft: '',
  draftRev: 0,
  focused: false,
  attachmentIds: [],
  occurrences: [],
  queue: [],
}

const FALLBACK_TRANSLATE: Translate = key => key

function fallbackRuntimeHooks(explicitSessionId?: string): SlotRuntimeHooks {
  return {
    sessionId: explicitSessionId as SessionId | undefined,
    t: FALLBACK_TRANSLATE,
    useSession: selector => selector(undefined),
    useSessions: selector => selector(EMPTY_SESSIONS_LIST),
    useInput: selector => selector(EMPTY_INPUT_STATE),
  }
}

function entrySortOrder(entry: StoredEntry): number {
  if (typeof entry.options.priority === 'number') return entry.options.priority
  if (typeof entry.options.order === 'number') return entry.options.order
  return 0
}

type SlotRenderOptions = {
  only?: string
  key?: string
  entryKey?: string
  sessionId?: string
  fallback?: ReactNode
}

export function createSlotRegistry(): SlotRegistry {
  const bySlot = new Map<string, StoredEntry[]>()
  const versions = new Map<string, number>()
  const listeners = new Map<string, Set<() => void>>()
  const storeCache = new WeakMap<StoredEntry, StoreInstance<any, any>>()
  const rootHooksStack: Array<Record<string, unknown>> = []
  let runtimeResolver: SlotRuntimeResolver | undefined
  let rootVersion = 0
  const rootListeners = new Set<() => void>()

  const bumpRoot = () => {
    rootVersion += 1
    for (const fn of [...rootListeners]) fn()
  }

  const bump = (slotName: string) => {
    versions.set(slotName, (versions.get(slotName) ?? 0) + 1)
    const set = listeners.get(slotName)
    if (set) {
      for (const fn of [...set]) fn()
    }
  }

  const entries = (slotName: string): readonly StoredEntry[] => bySlot.get(slotName) ?? []

  const getMergedRootHooks = (): Record<string, unknown> => {
    if (rootHooksStack.length === 0) return {}
    const merged: Record<string, unknown> = {}
    for (const layer of rootHooksStack) Object.assign(merged, layer)
    return merged
  }

  const getStoreInstance = (entry: StoredEntry): StoreInstance<any, any> | undefined => {
    if (!entry.store) return undefined
    let instance = storeCache.get(entry)
    if (!instance) {
      instance = entry.store.create()
      storeCache.set(entry, instance)
    }
    return instance
  }

  function StoreBoundSlotEntry({
    slotName,
    entry,
    owner,
    explicitSessionId,
  }: {
    slotName: string
    entry: StoredEntry
    owner: Record<string, unknown>
    explicitSessionId?: string | undefined
  }) {
    const storeInstance = getStoreInstance(entry)!
    const state = useSyncExternalStore(
      storeInstance.subscribe,
      storeInstance.getSnapshot,
      storeInstance.getSnapshot,
    )
    const useStore = useCallback(
      <R = any,>(selector: (s: any) => R): R =>
        useSyncExternalStore(
          storeInstance.subscribe,
          () => selector(storeInstance.getSnapshot()),
          () => selector(storeInstance.getSnapshot()),
        ),
      [storeInstance],
    )
    const injected = useMemo(
      () => (typeof entry.inject === 'function' ? entry.inject(storeInstance.actions) : {}),
      [entry, storeInstance],
    )
    const runtime = runtimeResolver
      ? runtimeResolver(slotName, entry, explicitSessionId)
      : fallbackRuntimeHooks(explicitSessionId)
    const rootHooks = getMergedRootHooks()
    const Component = entry.component!
    return createElement(Component, {
      ...rootHooks,
      ...runtime,
      ...owner,
      ...injected,
      state,
      useStore,
      actions: storeInstance.actions,
      renderSlot: registry.renderSlot,
      renderSlotChain: registry.renderSlot,
    })
  }

  function PlainSlotEntry({
    slotName,
    entry,
    owner,
    explicitSessionId,
  }: {
    slotName: string
    entry: StoredEntry
    owner: Record<string, unknown>
    explicitSessionId?: string | undefined
  }) {
    const runtime = runtimeResolver
      ? runtimeResolver(slotName, entry, explicitSessionId)
      : fallbackRuntimeHooks(explicitSessionId)
    const effectiveSessionId =
      explicitSessionId ??
      (typeof owner.sessionId === 'string' ? owner.sessionId : undefined) ??
      runtime.sessionId
    const injected = useMemo(
      () => (typeof entry.inject === 'function' ? entry.inject(effectiveSessionId) : {}),
      [entry, effectiveSessionId, runtime.injectVersion],
    )
    const rootHooks = getMergedRootHooks()
    const Component = entry.component!
    return createElement(Component, {
      ...rootHooks,
      ...runtime,
      ...(effectiveSessionId !== undefined ? { sessionId: effectiveSessionId } : {}),
      ...owner,
      ...injected,
      renderSlot: registry.renderSlot,
      renderSlotChain: registry.renderSlot,
    })
  }

  function SlotOutlet({
    slotName,
    owner,
    options,
  }: {
    slotName: string
    owner: Record<string, unknown>
    options: SlotRenderOptions
  }) {
    useSyncExternalStore(
      useCallback(
        listener => {
          const offSlot = registry.subscribe(slotName, listener)
          rootListeners.add(listener)
          return () => {
            offSlot()
            rootListeners.delete(listener)
          }
        },
        [slotName],
      ),
      () => `${registry.getVersion(slotName)}:${rootVersion}`,
      () => `${registry.getVersion(slotName)}:${rootVersion}`,
    )

    const targetKey = options.entryKey ?? options.key
    const explicitSessionId =
      options.sessionId ?? (typeof owner.sessionId === 'string' ? owner.sessionId : undefined)

    const filtered = entries(slotName).filter(entry => {
      if (!entry.component) return false
      if (options.only !== undefined && entry.options.id !== options.only) return false
      if (targetKey !== undefined && entry.options.key !== targetKey) return false
      return true
    })

    if (filtered.length === 0) {
      return createElement(Fragment, null, options.fallback ?? null)
    }

    const activeList =
      SINGLE_SLOTS.has(slotName) && options.only === undefined && targetKey === undefined
        ? [filtered[0]!]
        : filtered

    if (activeList.length === 1) {
      const entry = activeList[0]!
      const reactKey = entry.options.id ?? entry.options.key ?? `${slotName}-0`
      return entry.store
        ? createElement(StoreBoundSlotEntry, {
            key: reactKey,
            slotName,
            entry,
            owner,
            explicitSessionId,
          })
        : createElement(PlainSlotEntry, {
            key: reactKey,
            slotName,
            entry,
            owner,
            explicitSessionId,
          })
    }

    return createElement(
      Fragment,
      null,
      activeList.map((entry, idx) => {
        const reactKey = entry.options.id ?? entry.options.key ?? `${slotName}-${idx}`
        return entry.store
          ? createElement(StoreBoundSlotEntry, {
              key: reactKey,
              slotName,
              entry,
              owner,
              explicitSessionId,
            })
          : createElement(PlainSlotEntry, {
              key: reactKey,
              slotName,
              entry,
              owner,
              explicitSessionId,
            })
      }),
    )
  }

  const registry: SlotRegistry = {
    register(options, component) {
      const entry: StoredEntry = {
        options,
        locale: options.locale,
        component,
        inject: options.inject,
        children: options.children,
        store: options.store,
      }
      const list = [...(bySlot.get(options.name) ?? [])]
      list.push(entry)
      list.sort((a, b) => entrySortOrder(a) - entrySortOrder(b))
      bySlot.set(options.name, list)
      bump(options.name)
      return () => {
        const current = bySlot.get(options.name)
        if (!current) return
        const idx = current.indexOf(entry)
        if (idx >= 0) {
          const next = [...current]
          next.splice(idx, 1)
          bySlot.set(options.name, next)
          bump(options.name)
        }
      }
    },
    inject(_slotName, fn) {
      return fn()
    },
    entries,
    entriesOfSlot: entries,
    getVersion: slotName => versions.get(slotName) ?? 0,
    subscribe(slotName, listener) {
      let set = listeners.get(slotName)
      if (!set) {
        set = new Set()
        listeners.set(slotName, set)
      }
      set.add(listener)
      return () => {
        set?.delete(listener)
      }
    },
    provideRoot(value) {
      const disposers: Array<() => void> = []
      if (value.hooks) {
        rootHooksStack.push(value.hooks)
        disposers.push(() => {
          const idx = rootHooksStack.indexOf(value.hooks!)
          if (idx >= 0) rootHooksStack.splice(idx, 1)
        })
      }
      if (value.runtime) {
        const prev = runtimeResolver
        runtimeResolver = value.runtime
        disposers.push(() => {
          if (runtimeResolver === value.runtime) runtimeResolver = prev
        })
      }
      bumpRoot()
      return () => {
        for (const fn of disposers) fn()
        bumpRoot()
      }
    },
    bindRuntime(resolver) {
      const prev = runtimeResolver
      runtimeResolver = resolver
      bumpRoot()
      return () => {
        if (runtimeResolver === resolver) {
          runtimeResolver = prev
          bumpRoot()
        }
      }
    },
    renderSlot(slotName, owner = {}, options = {}) {
      if (!runtimeResolver && !entries(slotName).length) {
        return options.fallback ?? null
      }
      const keyParts = [slotName, options.only ?? '', options.entryKey ?? options.key ?? '', options.sessionId ?? ''].join('|')
      return createElement(SlotOutlet, {
        key: keyParts,
        slotName,
        owner,
        options,
      })
    },
  }
  return registry
}

/** Class wrapper over {@link createSlotRegistry} for declarative slot registration & tests. */
export class SlotCore implements SlotRegistry {
  private readonly inner = createSlotRegistry()

  register(options: SlotRegistrationOptions, component?: ComponentType<any>): () => void {
    return this.inner.register(options, component)
  }

  inject(slotName: string, fn: () => () => void): () => void {
    return this.inner.inject(slotName, fn)
  }

  entries(slotName: string): readonly StoredEntry[] {
    return this.inner.entries(slotName)
  }

  entriesOfSlot(slotName: string): readonly StoredEntry[] {
    return this.inner.entriesOfSlot(slotName)
  }

  getVersion(slotName: string): number {
    return this.inner.getVersion(slotName)
  }

  subscribe(slotName: string, listener: () => void): () => void {
    return this.inner.subscribe(slotName, listener)
  }

  provideRoot(value: { hooks?: Record<string, unknown>; runtime?: SlotRuntimeResolver }): () => void {
    return this.inner.provideRoot(value)
  }

  bindRuntime(resolver: SlotRuntimeResolver): () => void {
    return this.inner.bindRuntime!(resolver)
  }

  renderSlot(
    slotName: string,
    owner?: Record<string, unknown>,
    options?: { only?: string; key?: string; entryKey?: string; sessionId?: string; fallback?: ReactNode },
  ): ReactNode {
    return this.inner.renderSlot(slotName, owner, options)
  }
}
