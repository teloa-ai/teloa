import './browser-crypto-compat.js'
import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import clsx from 'clsx'
import { Menu, MessageSquarePlus, PanelRight, Settings2, Sun, Moon } from 'lucide-react'
import { prototypeThemes } from '../brand/prototype-theme.js'
import { resolveProductLocale } from './i18n/locale.js'
import { translateMessage } from './i18n/messages.js'
import { I18nProvider, useI18n } from './i18n/provider.js'
import type { TeloaI18n } from './i18n/index.js'
import { WorkbenchNavigationBrand, WorkbenchNavigationItems, WorkbenchHubNavigation } from './WorkbenchNavigationChrome.js'
import type { WorkbenchView } from './store.js'
import { ThemePresenter } from './theme-presenter.js'
import { createSolarisApiClient, type SolarisApiClient, type SolarisModelSnapshot } from './platform/rpc-client.ts'
import {
  SolarisComposer,
  SolarisConversationView,
  SolarisDomainHub,
  SolarisHostRoot,
  SolarisModelSettings,
  SolarisRightRail,
  SolarisSessionStore,
  createSolarisClientHost,
  type SolarisClientHostOptions,
  type SolarisDomainView,
} from './solaris/index.ts'
import { apply as applyTeloaWorkbench } from './index.ts'
import css from './WorkbenchFrame.module.css'
import tokens from './theme-tokens.module.css'

export type SolarisWorkbenchAppProps = Readonly<{
  api?: SolarisApiClient
  initialSessionId?: string
}>

export function SolarisWorkbenchApp({ api: providedApi, initialSessionId }: SolarisWorkbenchAppProps = {}) {
  const api = useMemo(() => providedApi ?? createSolarisApiClient(), [providedApi])
  const sessionStore = useMemo(() => new SolarisSessionStore(api), [api])
  const { t } = useI18n()

  const [view, setView] = useState<WorkbenchView>('home')
  const [navOpen, setNavOpen] = useState(false)
  const [rightOpen, setRightOpen] = useState(true)
  const [colorScheme, setColorScheme] = useState<'light' | 'dark'>(() =>
    globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  )
  const [sessions, setSessions] = useState<Array<{ sessionId: string; title?: string }>>([])
  const [activeSessionId, setActiveSessionId] = useState<string>(initialSessionId ?? 'main')
  const [modelSnapshot, setModelSnapshot] = useState<SolarisModelSnapshot>()
  const [selectedModel, setSelectedModel] = useState<string>('')
  const [effort, setEffort] = useState<'low' | 'medium' | 'high'>('medium')
  const [permissionMode, setPermissionMode] = useState<'auto' | 'confirm' | 'readonly'>('auto')
  const [suggestion, setSuggestion] = useState<string | null>(null)

  useEffect(() => {
    const presenter = new ThemePresenter()
    presenter.apply({
      active: { colorScheme, tokens: {} },
      fontSizes: { text: 14, code: 12, terminal: 13 },
    })
    return () => presenter.dispose()
  }, [colorScheme])

  useEffect(() => {
    let active = true
    void Promise.all([
      api.getModels().catch(() => undefined),
      api.listSessions().catch(() => ({ sessions: [] })),
    ]).then(([models, list]) => {
      if (!active) return
      if (models) {
        setModelSnapshot(models)
        if (models.defaultModel) setSelectedModel(models.defaultModel)
      }
      const rows = list?.sessions ?? []
      setSessions(rows)
      const target = initialSessionId ?? rows[0]?.sessionId
      if (target) {
        setActiveSessionId(target)
        void sessionStore.openSession(target)
      }
    })
    return () => {
      active = false
      sessionStore.dispose()
    }
  }, [api, sessionStore, initialSessionId])

  const activeStore = useMemo(() => sessionStore.getStore(activeSessionId), [sessionStore, activeSessionId])
  const sessionState = useSyncExternalStore(
    activeStore.subscribe,
    activeStore.getSnapshot,
    activeStore.getSnapshot,
  )

  const availableModels = useMemo(
    () => (modelSnapshot?.groups ?? []).flatMap(g => g.models.map(m => `${g.id}/${m.id}`)),
    [modelSnapshot],
  )

  const createAndOpenSession = async (title = '新对话') => {
    const created = await api.createSession({ metadata: { title } })
    setSessions(prev => [{ sessionId: created.sessionId, title }, ...prev])
    setActiveSessionId(created.sessionId)
    setView('messages')
    await sessionStore.openSession(created.sessionId)
    return created.sessionId
  }

  const ensureActiveAndRun = async (fn: (sessionId: string) => Promise<void>) => {
    let target = activeSessionId
    if (!sessions.some(s => s.sessionId === target) && !initialSessionId) {
      const created = await api.createSession({ metadata: { title: '新对话' } })
      target = created.sessionId
      setSessions(prev => [{ sessionId: target, title: '新对话' }, ...prev])
      setActiveSessionId(target)
      await sessionStore.openSession(target)
    }
    await fn(target)
  }

  return (
    <div
      data-solaris-workbench="true"
      data-theme={colorScheme}
      className={clsx(tokens.tokens, css.frame, navOpen && css.navOpen)}
      style={{ ...prototypeThemes[colorScheme], colorScheme } as CSSProperties}
    >
      <aside className={css.navigation} aria-label={t('navigation.main')}>
        <WorkbenchNavigationBrand product="Free" colorScheme={colorScheme} onClose={() => setNavOpen(false)} />
        <button type="button" className={css.newWork} onClick={() => void createAndOpenSession()}>
          <MessageSquarePlus size={16} />
          <span>{t('navigation.new')}</span>
        </button>
        <div className={css.navScroll}>
          <WorkbenchNavigationItems view={view} onSelect={next => { setView(next); setNavOpen(false) }} />
          {sessions.length > 0 && (
            <div style={{ padding: '12px 8px', display: 'grid', gap: 4 }}>
              <div style={{ fontSize: 11, opacity: 0.65, padding: '0 6px' }}>会话</div>
              {sessions.slice(0, 12).map(row => (
                <button
                  key={row.sessionId}
                  type="button"
                  className={css.navItem}
                  aria-current={view !== 'settings' && activeSessionId === row.sessionId ? 'page' : undefined}
                  onClick={() => {
                    setActiveSessionId(row.sessionId)
                    setView('messages')
                    void sessionStore.openSession(row.sessionId)
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {row.title ?? row.sessionId}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className={css.navFooter}>
          <button
            type="button"
            className={css.navItem}
            aria-current={view === 'settings' ? 'page' : undefined}
            onClick={() => setView('settings')}
          >
            <Settings2 size={16} />
            <span>{t('navigation.v2.settings')}</span>
          </button>
          <button
            type="button"
            className={css.navItem}
            aria-label="切换深浅主题"
            onClick={() => setColorScheme(s => (s === 'light' ? 'dark' : 'light'))}
          >
            {colorScheme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            <span>{colorScheme === 'light' ? '深色' : '浅色'}</span>
          </button>
        </div>
      </aside>

      <div className={css.workspace}>
        <header className={css.topbar}>
          <button
            type="button"
            className={css.mobileNavigation}
            aria-label={t('shell.navigation.open')}
            onClick={() => setNavOpen(true)}
          >
            <Menu size={16} />
          </button>
          <strong>Teloa · Solaris</strong>
          <button
            type="button"
            className={css.button}
            aria-label="切换 Solaris 运行时面板"
            onClick={() => setRightOpen(v => !v)}
            style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <PanelRight size={15} />
            <span>运行时</span>
          </button>
        </header>

        <WorkbenchHubNavigation view={view} onSelect={next => setView(next)} />

        <main className={css.main} style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden' }}>
          {view === 'settings' ? (
            <div style={{ flex: 1, overflowY: 'auto', padding: 24 }}>
              <SolarisModelSettings api={api} />
            </div>
          ) : view !== 'home' && view !== 'messages' ? (
            <SolarisDomainHub
              view={view as SolarisDomainView}
              api={api}
              onStartSession={async (title, initialPrompt) => {
                await createAndOpenSession(title)
                if (initialPrompt) setSuggestion(initialPrompt)
              }}
            />
          ) : (
            <>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
                <SolarisConversationView
                  state={sessionState}
                  onResolveInteraction={(interactionId, resolution) =>
                    sessionStore.resolveInteraction(activeSessionId, interactionId, resolution)
                  }
                />
                <SolarisComposer
                  running={sessionState.status === 'running'}
                  models={availableModels}
                  selectedModel={selectedModel}
                  onSelectModel={setSelectedModel}
                  effort={effort}
                  onSelectEffort={setEffort}
                  permissionMode={permissionMode}
                  onSelectPermissionMode={setPermissionMode}
                  suggestion={suggestion}
                  onSubmit={text =>
                    ensureActiveAndRun(id =>
                      sessionStore.sendMessage(id, text, {
                        type: 'submit',
                        model: selectedModel || undefined,
                        effort,
                        permissionMode,
                      }),
                    ).then(() => setSuggestion(null))
                  }
                  onSteer={text =>
                    sessionStore.sendMessage(activeSessionId, text, { type: 'steer' })
                  }
                  onInterrupt={text =>
                    sessionStore.sendMessage(activeSessionId, text, { type: 'interrupt' })
                  }
                  onCancel={() => sessionStore.cancelTurn(activeSessionId)}
                />
              </div>
              {rightOpen && (
                <SolarisRightRail
                  state={sessionState}
                  onCompact={() => sessionStore.compact(activeSessionId)}
                  onRewind={safePointId => sessionStore.rewind(activeSessionId, safePointId)}
                  onFork={async safePointId => {
                    const forkedId = await sessionStore.fork(activeSessionId, safePointId)
                    setSessions(prev => [{ sessionId: forkedId, title: '分叉会话' }, ...prev])
                    setActiveSessionId(forkedId)
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  )
}

export async function mountTeloaWorkbench(
  element: HTMLElement,
  options: SolarisClientHostOptions = {},
): Promise<{ dispose: () => void }> {
  const host = await createSolarisClientHost(options)
  await applyTeloaWorkbench(host.ctx)
  const root = createRoot(element)
  root.render(<SolarisHostRoot host={host} />)
  return {
    dispose: () => {
      root.unmount()
      host.dispose()
    },
  }
}

export function mountSolarisWorkbench(
  element: HTMLElement,
  props: SolarisWorkbenchAppProps = {},
): { dispose: () => void } {
  const locale = resolveProductLocale(
    element.ownerDocument.documentElement.lang || element.ownerDocument.defaultView?.navigator.language || 'zh-CN',
  )
  const snapshot = Object.freeze({ locale, dshLocale: locale, revision: 0 })
  const runtime: TeloaI18n = {
    t: (key, params) => translateMessage(locale, key, params),
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
  }
  const root = createRoot(element)
  root.render(
    <I18nProvider runtime={runtime}>
      <SolarisWorkbenchApp {...props} />
    </I18nProvider>,
  )
  return { dispose: () => root.unmount() }
}

if (typeof document !== 'undefined') {
  const container = document.getElementById('root')
  if (container && !container.hasAttribute('data-solaris-manual-mount')) {
    void mountTeloaWorkbench(container).catch(error => {
      console.error('[teloa] Failed to mount workbench:', error)
    })
  }
}
