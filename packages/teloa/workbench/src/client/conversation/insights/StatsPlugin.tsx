import * as React from 'react'
import * as jsx from 'react/jsx-runtime'
import type { ConversationActivity } from '@teloa/protocol'
import { loadClientBundle, type ClientBundle } from '../inspection/client-bundle.ts'
import { Switch } from '../primitives/Switch.tsx'
import { HoverCard } from '../primitives/HoverCard.tsx'
import { ImageLightbox } from '../primitives/ImageLightbox.tsx'
import { MarkdownText } from '../primitives/markdown/MarkdownText.tsx'
import { SegmentedControl } from '../primitives/SegmentedControl.tsx'
import { viewRegistry } from './native-views.ts'
import type { MessageImageLoader } from '../trajectory/inspection-data.ts'
import { useI18n } from '../../i18n/provider.tsx'

const id = '@deepseek-ai/dsh-experimental-client-ui-stats'
const asset = '/assets/dsh-stats-0.2.3-alpha.3-f3b4019b.js'
type Preferences = {
  mode: 'newest' | 'all' | 'none'
  showTotals: boolean
  showEvents: boolean
  showContextDelta: boolean
  contextMode: 'latest' | 'cumulative'
}
function preferencesStore(defaults: Preferences) {
  const key = 'teloa:conversation-stats:preferences'
  let value = { ...defaults }
  try {
    const saved: Partial<Preferences> = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (['newest', 'all', 'none'].includes(saved.mode ?? '')) value.mode = saved.mode!
    if (saved.contextMode === 'latest' || saved.contextMode === 'cumulative')
      value.contextMode = saved.contextMode
    for (const k of ['showTotals', 'showEvents', 'showContextDelta'] as const)
      if (typeof saved[k] === 'boolean') value[k] = saved[k]
  } catch {
    /* The view can operate with in-memory preferences. */
  }
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    update: (edit: (draft: Preferences) => void) => {
      const next = { ...value }
      edit(next)
      value = next
      try {
        localStorage.setItem(key, JSON.stringify(value))
      } catch {
        /* Browser storage is optional. */
      }
      for (const fn of listeners) fn()
    },
  }
}
type Store = ReturnType<typeof preferencesStore>
type ViewProps = {
  useStats: (select: (v: unknown) => unknown) => unknown
  usePreferences: (select: (v: Preferences) => unknown) => unknown
  useProjection: (key: keyof ConversationActivity['projections']) => unknown
  setPreferences: (patch: Partial<Preferences>) => void
  loadOlder: () => Promise<'exhausted'>
  consumeOlder: () => boolean
  cancel: () => void
  loadImage: MessageImageLoader
  t: (key: string, args?: Record<string, unknown>) => string
}
const primitives = { Switch, HoverCard, ImageLightbox, MarkdownText, SegmentedControl }
const noop = () => {}
const exhausted = async () => 'exhausted' as const

function mount(bundle: ClientBundle, language: string) {
  const registry = viewRegistry()
  let view: React.ComponentType<ViewProps> | undefined, prefs: Store | undefined
  let dictionary: Record<string, string> = {}
  const translate = (key: string, args: Record<string, unknown> = {}) =>
    (dictionary[key] ?? key).replace(/\{(\w+)\}/gu, (match, k: string) => String(args[k] ?? match))
  const dependencies: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': jsx,
    '@deepseek-ai/dsh-client-ui-primitives/client': primitives,
    '@deepseek-ai/dsh-client-store': {
      createSnapshotStore: (defaults: Preferences) => {
        prefs = preferencesStore(defaults)
        return prefs
      },
    },
  }
  bundle
    .factory((name) => {
      if (!(name in dependencies)) throw Error('unknown_stats_dependency')
      return dependencies[name]
    })
    .apply({
      ...registry.host,
      effect: (attach: () => unknown) => attach(),
      locale: {
        register: (_ns: string, locales: Record<string, Record<string, string>>) => {
          dictionary = locales[language] ?? locales.en ?? {}
          return noop
        },
        bind: () => translate,
      },
      slots: {
        inject: (slot: string, attach: () => void) => {
          if (slot === 'conversation.view') attach()
        },
        register: (slot: { id: string }, component: React.ComponentType<ViewProps>) => {
          if (slot.id === 'stats') view = component
          return noop
        },
      },
    })
  if (!view || !prefs) throw Error('stats_view_unavailable')
  const styles = bundle.meta?.().stylesheets
  if (styles && !document.getElementById('teloa-dsh-stats-css')) {
    const el = document.createElement('style')
    el.id = 'teloa-dsh-stats-css'
    el.textContent = Object.values(styles)
      .map((s) => s.text({}))
      .join('\n')
    document.head.append(el)
  }
  return { View: view, prefs, assemble: registry.assemble, t: translate }
}

function NativeStats({
  host,
  data,
  loadImage,
}: {
  host: ReturnType<typeof mount>
  data: ConversationActivity
  loadImage: MessageImageLoader
}) {
  const snapshot = React.useMemo(() => host.assemble(data.records, 'stats'), [host, data.records])
  const preferences = React.useSyncExternalStore(host.prefs.subscribe, host.prefs.getSnapshot)
  return (
    <host.View
      t={host.t}
      useStats={(select) => select(snapshot)}
      usePreferences={(select) => select(preferences)}
      setPreferences={(patch) => host.prefs.update((draft) => Object.assign(draft, patch))}
      useProjection={(key) => data.projections[key]}
      loadImage={loadImage}
      loadOlder={exhausted}
      consumeOlder={() => false}
      cancel={noop}
    />
  )
}
export default function StatsPlugin({
  data,
  loadImage,
}: {
  data: ConversationActivity
  loadImage: MessageImageLoader
}) {
  const { locale, t } = useI18n(),
    language = locale.split('-')[0]!
  const [bundle, setBundle] = React.useState<ClientBundle>(),
    [failed, setFailed] = React.useState(false),
    [retry, setRetry] = React.useState(0)
  React.useEffect(() => {
    let live = true
    setFailed(false)
    void loadClientBundle(id, asset).then(
      (result) => {
        if (live) setBundle(result)
      },
      () => {
        if (live) setFailed(true)
      },
    )
    return () => {
      live = false
    }
  }, [retry])
  const host = React.useMemo(() => bundle && mount(bundle, language), [bundle, language])
  if (failed)
    return (
      <p role="status">
        {t('composer.contextUnavailable')}{' '}
        <button onClick={() => setRetry((n) => n + 1)}>{t('common.retry')}</button>
      </p>
    )
  return host ? (
    <NativeStats host={host} data={data} loadImage={loadImage} />
  ) : (
    <p role="status">{t('navigation.reading')}</p>
  )
}
