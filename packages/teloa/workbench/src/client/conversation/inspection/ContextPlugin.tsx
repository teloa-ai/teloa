import { loadClientBundle, type ClientBundle as Bundle } from './client-bundle.ts'
import * as React from 'react'
import * as ReactDOM from 'react-dom'
import { SlidersHorizontal } from 'lucide-react'
import * as jsxRuntime from 'react/jsx-runtime'
import type { ContextPanel } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { Modal } from '../primitives/Modal.tsx'
import css from './ComposerInspection.module.css'
import { MarkdownText } from '../primitives/markdown/MarkdownText.tsx'
import { Menu } from '../primitives/Menu.tsx'
import { Tooltip } from '../primitives/Tooltip.tsx'
import { writeClipboard } from '../primitives/clipboard.ts'

type View = (props: {
  sessionId: string
  host: 'tab'
  useProjection: (key: string) => unknown
}) => React.ReactElement
type PreferenceStore = { subscribe: (fn: () => void) => () => void; getSnapshot: () => unknown }
type BoundPreferences = {
  hooks: { contextSettings: PreferenceStore }
  set: (key: string, value: string) => void
}
type PrefsView = (props: {
  useContextSettings: (selector: (s: unknown) => unknown) => unknown
  set: BoundPreferences['set']
}) => React.ReactElement
type Slot = { name: string; id?: string; inject?: () => BoundPreferences }
const localSettings = new Set([
  'defaultGranularity',
  'defaultTrendMode',
  'defaultDurationCurve',
  'defaultDeltaBase',
  'defaultToolSort',
  'defaultFileSort',
])
function preferenceScope(conversation: string) {
  const key = 'teloa:context-options:' + conversation
  let value: Record<string, string> = {}
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (saved && typeof saved === 'object')
      value = Object.fromEntries(
        Object.entries(saved).filter(([k, v]) => localSettings.has(k) && typeof v === 'string'),
      )
  } catch {
    /* Use defaults when local storage is unavailable. */
  }
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => ({ status: 'ready', writable: true, value }),
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    set: async (field: string, v: string) => {
      if (!localSettings.has(field)) return
      value = { ...value, [field]: v }
      try {
        localStorage.setItem(key, JSON.stringify(value))
      } catch {
        /* Session-only preferences are still usable. */
      }
      for (const notify of listeners) notify()
    },
  }
}
function NativePreferences({ render, bound }: { render: PrefsView; bound: BoundPreferences }) {
  const store = bound.hooks.contextSettings
  const state = React.useSyncExternalStore(store.subscribe, store.getSnapshot)
  return render({ useContextSettings: (selector) => selector(state), set: bound.set })
}
const dependencies: Record<string, unknown> = {
  react: React,
  'react-dom': ReactDOM,
  'react/jsx-runtime': jsxRuntime,
  '@deepseek-ai/dsh-client-ui-primitives': { MarkdownText, Menu, Tooltip, writeClipboard },
}
const asset = '/assets/dsh-context-0.65.0-070e82d3.js'
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
/** The pinned DSH represents tool messages as direct blocks. The plugin's history RPC
 * also accepts the legacy result-block envelope, which its reader uses for full content. */
function historyRecord(record: ContextPanel['records'][number]) {
  if (record.type !== 'tool/result' || !isRecord(record.data)) return record
  const message = record.data.message
  if (
    !isRecord(message) ||
    message.role !== 'tool' ||
    !Array.isArray(message.content) ||
    message.content[0]?.type === 'tool-result'
  )
    return record
  return {
    ...record,
    data: {
      ...record.data,
      message: {
        ...message,
        content: [
          {
            type: 'tool-result',
            toolCallId: message.toolCallId,
            content: message.content,
            isError: message.isError,
          },
        ],
      },
    },
  }
}

function mount(bundle: Bundle, snapshot: ContextPanel, sessionId: string, language: string) {
  const disposers: (() => void)[] = []
  let view: View | undefined
  let preferences: React.ReactElement | undefined
  let dictionary: Record<string, string> = {}
  const noop = () => {}
  const own = (dispose: unknown) => {
    if (typeof dispose === 'function') disposers.push(() => dispose())
  }
  const locale = {
    register: (_namespace: string, dictionaries: Record<string, Record<string, string>>) => {
      dictionary = {
        ...(dictionaries[language] ?? dictionaries.en),
        'settings.desc':
          language === 'zh'
            ? '设置统计粒度、趋势和排序。'
            : 'Choose the granularity, trends and sorting.',
        'gate.body':
          language === 'zh'
            ? '上下文浏览器需要 DeepSeek Harness v{minimum} 或更新版本。'
            : 'The context browser requires DeepSeek Harness v{minimum} or later.',
      }
      return noop
    },
    bind:
      () =>
      (key: string, args: Record<string, unknown> = {}) =>
        (dictionary[key] ?? key).replace(/\{(\w+)\}/gu, (match, id: string) =>
          String(args[id] ?? match),
        ),
    getLocale: () => ({ active: language }),
  }
  // The native history face is scoped to this mounted snapshot. The plugin pairs calls,
  // results, and complete system/tool epochs with its own upstream history reader.
  const records = snapshot.records.map(historyRecord)
  const remote = {
    session: {
      page: async (query: { address: { sessionId: string } }) => ({
        records: query.address.sessionId === sessionId ? records : [],
      }),
    },
  }
  const binding = preferenceScope(sessionId)
  const configForms = {
    get: () => binding,
    whileServed: (_keys: string[], subscribe: () => unknown) => subscribe(),
  }
  const plugin = bundle.factory((name) => {
    if (!(name in dependencies)) throw Error('unknown_context_dependency')
    return dependencies[name]
  })
  plugin.apply({
    locale,
    get: (key: string) => (key === 'locale' ? locale : undefined),
    effect: (effect: () => unknown) => own(effect()),
    inject: (names: string[], effect: (face: unknown) => unknown) => {
      if (names.every((name) => name === 'remote' || name === 'remote.session'))
        own(effect({ remote }))
      if (names.length === 1 && names[0] === 'configForms')
        own(
          effect({
            configForms,
            effect: (run: () => unknown) => own(run()),
            slots: {
              inject: (slot: string, attach: () => unknown) =>
                slot === 'plugins.bundle.config' ? attach() : noop,
              register: (slot: Slot, render: PrefsView) => {
                const bound = slot.inject?.()
                if (bound) preferences = <NativePreferences render={render} bound={bound} />
                return noop
              },
            },
          }),
        )
      return { dispose: noop }
    },
    slots: {
      inject: (name: string, mountSlot: () => void) => {
        if (name === 'conversation.view') mountSlot()
        return noop
      },
      register: (slot: { name: string; id: string }, render: View) => {
        if (slot.name === 'conversation.view' && slot.id === 'context') view = render
        return noop
      },
    },
  })
  if (!view) throw Error('context_view_unavailable')
  return {
    view,
    preferences,
    dispose: () => {
      for (const dispose of disposers.reverse()) dispose()
    },
  }
}
export default function ContextPlugin({
  snapshot,
  conversation,
  actionHost,
}: {
  snapshot: ContextPanel
  conversation: string
  actionHost: HTMLElement | null
}) {
  const { locale, t } = useI18n()
  const [view, setView] = React.useState<React.ReactElement | null>(null)
  const [preferences, setPreferences] = React.useState<React.ReactElement | undefined>(),
    [settings, setSettings] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  React.useEffect(() => {
    let live = true,
      release: (() => void) | undefined
    setView(null)
    setFailed(false)
    void loadClientBundle('dsh-context', asset)
      .then((bundle) => {
        if (!live) return
        const host = mount(bundle, snapshot, conversation, locale.startsWith('zh') ? 'zh' : 'en')
        release = host.dispose
        setPreferences(host.preferences)
        setView(
          host.view({
            sessionId: conversation,
            host: 'tab',
            useProjection: (key) => snapshot.projections[key],
          }),
        )
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
      release?.()
    }
  }, [snapshot, conversation, locale])
  if (view)
    return (
      <div className={css.nativeView}>
        {preferences &&
          actionHost &&
          ReactDOM.createPortal(
            <button
              type="button"
              className={css.metric}
              aria-label={t('composer.contextSettings')}
              title={t('composer.contextSettings')}
              onClick={() => setSettings(true)}
            >
              <SlidersHorizontal size={16} aria-hidden="true" />
            </button>,
            actionHost,
          )}
        {view}
        {settings && preferences && (
          <Modal
            open
            title={t('composer.contextSettings')}
            closeLabel={t('market.common.close')}
            onClose={() => setSettings(false)}
            className={css.preferencePanel!}
          >
            <div className={css.preferences}>{preferences}</div>
          </Modal>
        )}
      </div>
    )
  return <p role="status">{t(failed ? 'composer.contextUnavailable' : 'navigation.reading')}</p>
}
