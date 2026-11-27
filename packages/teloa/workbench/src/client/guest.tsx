import { directoryVisit } from './conversation/directory/type-navigation.ts'
import { loadWorkbenchPage } from './load-workbench-page.tsx'
import type { DialogueEmployee } from '@teloa/protocol'
import { useWorkbenchHash } from './route-query.ts'
import { useSearchNavigation } from './work-search/navigation.ts'
import { isProjectRoute } from './projects/route.ts'
import { isGroupRoute, useGroupRoute } from './groups/route.ts'
import { directoryKind } from './work/directory-route.ts'
import { isSettingsRoute } from './settings-route.ts'
import {
  KeyboardContext,
  useWorkbenchKeyboard,
  useKeyboardTarget,
} from './shortcuts/use-shortcuts.ts'
import { ShortcutOverlay } from './shortcuts/ShortcutOverlay.tsx'
import { useWorkbenchWrite } from './use-workbench-write.ts'
import { useMousePress } from './use-mouse-press.ts'
import './browser-crypto-compat.js'
import {
  useCallback,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { employeeComputerTarget } from './employee-computer/employee-computer-navigation.ts'
import { defaultDisplayPreferences, type DeploymentSession } from '@teloa/protocol'
import { EmployeeConversationHeader } from './EmployeeConversationHeader.tsx'
import { EmployeeAvatar } from './EmployeeAvatar.tsx'
import { createToastStore, ToastHost, ToastProvider } from './Toast.tsx'
import { createRoot } from 'react-dom/client'
import type { TeloaFeedbackModel } from './about/TeloaFeedbackClient.ts'
import { flushSync } from 'react-dom'
import clsx from 'clsx'
import {
  ArrowUp,
  Menu,
  PanelRight,
  PanelLeft,
  Plus,
  Search,
  Settings2,
  UserRound,
} from 'lucide-react'
import {
  WorkbenchNavigationBrand,
  WorkbenchNavigationItems,
  WorkbenchHubNavigation,
  primaryNavigation,
  workbenchHubNavigation,
} from './WorkbenchNavigationChrome.js'
import type { WorkbenchView } from './navigation.ts'
import { I18nProvider, useI18n } from './i18n/provider.js'
import type { TeloaI18n } from './i18n/index.js'
import { resolveProductLocale, type ProductLocale } from './i18n/locale.js'
import { translateMessage } from './i18n/messages.js'
import {
  useWorkbenchDisplay,
  useWorkbenchColorScheme,
  workbenchStyle,
} from './display/workbench-display.ts'
import { guestCopy } from './guest-copy.js'
import { personalAvatarInitials } from './personal-identity.js'
import { installGuestStyles } from './guest-styles.js'
import { SettingsLayout, settingsPageTitle } from './SettingsLayout.js'
import { Eye, EyeOff } from 'lucide-react'
import { useCompanionVisibility } from './companion/visibility.ts'
import { useAttentionCount } from './feeds/attention-count.ts'
import { useOwnerProfile } from './profile/use-owner-profile.ts'
import { DeveloperToolsContext } from './display/developer-tools.ts'
import css from './WorkbenchFrame.module.css'
import guestCss from './GuestWorkbench.module.css'
import settingsCss from './SettingsShell.module.css'
import tokens from './theme-tokens.module.css'
const PinnedTeamPages = loadWorkbenchPage(() => import('./team-directory/PinnedTeamPages.tsx'))
const TeamHub = loadWorkbenchPage(() => import('./team-directory/TeamHub.tsx'))
const WorkspaceSearch = loadWorkbenchPage(() => import('./work-search/WorkspaceSearch.tsx'))
const WorkbenchCompanion = loadWorkbenchPage(() => import('./companion/WorkbenchCompanion.tsx'))
const ProjectsPage = loadWorkbenchPage(() => import('./projects/ProjectsPage.tsx'))
const DiscussionGroups = loadWorkbenchPage(() => import('./groups/DiscussionGroups.tsx'))
const EmployeeComputerRoute = loadWorkbenchPage(
  () => import('./employee-computer/EmployeeComputerRoute.tsx'),
)
const SignedInConversation = loadWorkbenchPage(
  () => import('./conversation/SignedInConversation.tsx'),
)
const TeamMarket = loadWorkbenchPage(() => import('./TeamMarket.tsx'))
const MaterialLibrary = loadWorkbenchPage(() => import('./library/MaterialLibrary.tsx'))
const TeamDirectory = loadWorkbenchPage(() => import('./TeamDirectory.tsx'))
const TeamSettings = loadWorkbenchPage(() => import('./TeamSettings.tsx'))
const BackgroundControl = loadWorkbenchPage(() => import('./work/BackgroundControl.tsx'))
const WorkDirectoryPage = loadWorkbenchPage(() => import('./work/WorkDirectoryPage.tsx'))
const AttentionPage = loadWorkbenchPage(() => import('./work/AttentionPage.tsx'))
const BusinessPage = loadWorkbenchPage(() => import('./business/BusinessPage.tsx'))

export type GuestWorkbenchSettings = Readonly<{
  entries: readonly Readonly<{ id: string; label: string; content: HTMLElement }>[]
  onClose: () => void | Promise<void>
  onSelect?: (id: string) => void
}>

export type GuestWorkbenchOptions = Readonly<{
  product: 'Free' | 'Pro'
  initialPrompt?: string
  maxPromptLength?: number
  styleNonce?: string
  onPromptChange: (prompt: string) => void
  onStart: () => void | Promise<void>
  onAccount: () => void | Promise<void>
  /** The platform will supply the first session; a standalone guest host starts signed out. */
  sessionPending?: boolean
  onSessionRefresh?: () => void
  onLocaleChange?: (language: ProductLocale) => void
  settings?: GuestWorkbenchSettings
}>
export type GuestWorkbenchAccount = Readonly<{
  displayName: string | null
  principal?: Extract<DeploymentSession, { status: 'signed-in' }>
}>
export type GuestWorkbenchHandle = Readonly<{
  dispose: () => void
  update: (input: Readonly<{ prompt?: string; account?: GuestWorkbenchAccount | null }>) => void
  openSettings: (id?: string) => void
  closeSettings: () => void
}>
type GuestController = {
  setPrompt?: (value: string) => void
  setAccount?: (value: GuestWorkbenchAccount | null) => void
  openSettings?: (id?: string) => void
  closeSettings?: () => void
}

/** 保持宿主节点与事件处理器原样；退出设置后归还节点，不复制业务表单。 */
function HostSettingsContent({ element }: { element: HTMLElement }) {
  const container = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const target = container.current
    if (!target) return
    const parent = element.parentNode,
      next = element.nextSibling,
      hidden = element.hidden
    element.hidden = false
    target.appendChild(element)
    return () => {
      element.hidden = hidden
      if (element.parentNode !== target) return
      if (parent) parent.insertBefore(element, next?.parentNode === parent ? next : null)
      else target.removeChild(element)
    }
  }, [element])
  return <div ref={container} />
}

function readGuestSettings(
  element: HTMLElement,
  settings: GuestWorkbenchSettings | undefined,
): GuestWorkbenchSettings | undefined {
  if (settings === undefined) return
  const ElementClass = element.ownerDocument.defaultView?.HTMLElement
  const ids = new Set<string>(),
    contents = new Set<HTMLElement>()
  if (
    !settings ||
    !Array.isArray(settings.entries) ||
    settings.entries.length === 0 ||
    typeof settings.onClose !== 'function' ||
    (settings.onSelect !== undefined && typeof settings.onSelect !== 'function') ||
    !ElementClass
  )
    throw Error('设置目录无效。')
  const entries = settings.entries.map((row: GuestWorkbenchSettings['entries'][number]) => {
    if (
      !row ||
      typeof row.id !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(row.id) ||
      ids.has(row.id) ||
      typeof row.label !== 'string' ||
      !row.label.trim() ||
      row.label.length > 256 ||
      Array.from(row.label).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
      !(row.content instanceof ElementClass) ||
      row.content.ownerDocument !== element.ownerDocument ||
      row.content.contains(element) ||
      element.contains(row.content) ||
      contents.has(row.content)
    )
      throw Error('设置目录无效。')
    ids.add(row.id)
    contents.add(row.content)
    return Object.freeze({ id: row.id, label: row.label, content: row.content })
  })
  return Object.freeze({
    entries: Object.freeze(entries),
    onClose: settings.onClose,
    ...(settings.onSelect ? { onSelect: settings.onSelect } : {}),
  })
}

/** 只复用工作台的呈现层；不装配本人资料、导航存储、RPC 或执行服务。 */
function viewForHash(hash: string): WorkbenchView | undefined {
  if (isSettingsRoute(hash)) return 'settings'
  if (isProjectRoute(hash)) return 'projects'
  const work = directoryKind(hash)
  if (work) return work
  if (hash === '#home') return 'home'
  if (/^#attention(?:\?|$)/.test(hash)) return 'attention'
  if (/^#employees(?:\?|$)/.test(hash)) return 'team'
  if (/^#materials(?:\?|$)/.test(hash)) return 'resources'
  if (/^#teams(?:\?|$)/.test(hash) || hash.startsWith('#business?')) return 'spaces'
  if (/^#market(?:\?|$)/.test(hash)) return 'market'
  if (
    /^#conversations(?:\?|$)/.test(hash) ||
    hash.startsWith('#conversation=') ||
    hash === '#assistant' ||
    isGroupRoute(hash)
  )
    return 'messages'
}

function GuestWorkbench({
  options,
  controller,
  account,
  display,
  awaitingIdentity,
}: {
  options: GuestWorkbenchOptions
  controller: GuestController
  account: GuestWorkbenchAccount | null
  awaitingIdentity: boolean
  display: ReturnType<typeof useWorkbenchDisplay>
}) {
  const { locale, t } = useI18n(),
    copy = guestCopy(locale)
  const groupRoute = useGroupRoute()
  const teamHub = /^#teams(?:\?|$)/.test(useWorkbenchHash())
  const settingsTitle = useSyncExternalStore(
    settingsPageTitle.subscribe,
    settingsPageTitle.getSnapshot,
  )
  const [view, setView] = useState<WorkbenchView>(() => viewForHash(location.hash) ?? 'home'),
    [prompt, setPrompt] = useState(options.initialPrompt ?? '')
  const [navOpen, setNavOpen] = useState(false),
    [wideNavigationHidden, setWideNavigationHidden] = useState(false),
    [pending, setPending] = useState(false),
    [notice, setNotice] = useState<string>()
  const preferences = display.data?.preferences ?? defaultDisplayPreferences
  const colorScheme = useWorkbenchColorScheme(preferences.theme)
  const [filesOpen, setFilesOpen] = useState(false)
  const fileTogglePress = useMousePress()
  const [directoryOpen, setDirectoryOpen] = useState(
    () =>
      /^#conversations(?:\?|$)/.test(location.hash) ||
      !window.matchMedia('(max-width: 740px)').matches,
  )
  const directoryToggle = useRef<HTMLButtonElement>(null)
  const [selectedSettings, setSelectedSettings] = useState(options.settings?.entries[0]?.id)
  const active = useRef(false),
    closing = useRef(false),
    pendingNavigation = useRef<{ view: WorkbenchView }>(),
    previousView = useRef<WorkbenchView>('home'),
    previousRoute = useRef<string>(),
    currentSession = useRef(account?.principal?.sessionId),
    currentView = useRef(view),
    frame = useRef<HTMLDivElement>(null)
  currentView.current = view
  const searchScope = account?.principal
    ? account.principal.sessionId + ':' + account.principal.workspace.id
    : undefined
  const keyboard = useWorkbenchKeyboard(account?.principal?.sessionId, frame)
  const search = useSearchNavigation(searchScope, view)
  currentSession.current = account?.principal?.sessionId
  const creation = useWorkbenchWrite(currentSession.current ?? '', 'conversation')
  const [activeEmployee, setActiveEmployee] = useState<DialogueEmployee>()
  const [conversationTopic, setConversationTopic] = useState<string>()
  const [conversationMenu, setConversationMenu] = useState<HTMLDivElement | null>(null)
  const toastStore = useMemo(() => createToastStore(), [account?.principal?.sessionId])
  const feedbackDrafts = useMemo(() => new Map<string, TeloaFeedbackModel>(), [searchScope])
  const [searchDirectory, setSearchDirectory] = useState(() =>
    location.hash.startsWith('#conversations?'),
  )
  useEffect(() => {
    const restore = () => {
      const hash = location.hash
      const origin = history.state?.teloaWorkspaceSearch
      const next = origin?.scope === searchScope && origin?.view ? origin.view : viewForHash(hash)
      if (next) setView(next)
      if (next !== 'messages') return
      if (directoryVisit(currentSession.current) || /^#conversations(?:\?|$)/.test(hash)) {
        setDirectoryOpen(true)
        if (hash.startsWith('#conversations?')) setSearchDirectory(true)
      } else if (window.matchMedia('(max-width: 740px)').matches) {
        setDirectoryOpen(false)
      }
    }
    const narrow = window.matchMedia('(max-width: 740px)')
    const resize = (event: MediaQueryListEvent) => {
      if (
        event.matches &&
        (location.hash.startsWith('#conversation=') || location.hash === '#assistant')
      )
        setDirectoryOpen(false)
    }
    narrow.addEventListener('change', resize)
    window.addEventListener('hashchange', restore)
    window.addEventListener('popstate', restore)
    // A deep link can change between the shell's first render and installing these listeners.
    restore()
    return () => {
      narrow.removeEventListener('change', resize)
      window.removeEventListener('hashchange', restore)
      window.removeEventListener('popstate', restore)
    }
  }, [searchScope])
  const refreshIdentity = useCallback(() => options.onSessionRefresh?.(), [options])
  controller.setPrompt = setPrompt
  useEffect(() => {
    if (creation.status === 401) refreshIdentity()
  }, [creation.status, refreshIdentity])
  const needCount = useAttentionCount(account?.principal)
  const [companionVisible, setCompanionVisible] = useCompanionVisibility(
    account?.principal?.workspace.id,
  )
  const companionLabel = t(companionVisible ? 'companion.hide' : 'companion.show')
  const openPrimary = () => {
    select('messages')
    location.hash = 'assistant'
  }
  const profile = useOwnerProfile(account?.principal)
  const initials = account
    ? personalAvatarInitials(account.displayName ?? profile.data?.basics.displayName ?? '')
    : ''
  const accountLabel = account ? copy.account : copy.login
  const openSettings = (id?: string) => {
    const entries = options.settings?.entries
    const selected = id ?? selectedSettings ?? entries?.[0]?.id
    if (!entries || !entries.some((row) => row.id === selected)) throw Error('设置目录不可用。')
    if (currentView.current !== 'settings') previousView.current = currentView.current
    currentView.current = 'settings'
    setSelectedSettings(selected)
    setView('settings')
    setNavOpen(false)
    setNotice(undefined)
    if (selected !== undefined) options.settings?.onSelect?.(selected)
  }
  const closeSettings = () => {
    if (currentView.current !== 'settings' || !options.settings) return
    const navigation = pendingNavigation.current,
      next = navigation?.view ?? previousView.current
    pendingNavigation.current = undefined
    closing.current = false
    currentView.current = next
    setView(next)
    setNavOpen(false)
    setNotice(undefined)
    setPending(false)
  }
  controller.openSettings = openSettings
  controller.closeSettings = closeSettings
  const select = (next: WorkbenchView) => {
    if (next === 'settings' && currentView.current !== 'settings') {
      previousView.current = currentView.current
      previousRoute.current = location.hash
    }
    if (next === 'settings' && !options.settings && !isSettingsRoute(location.hash))
      location.hash = 'settings'
    else if (next === 'spaces') location.hash = 'teams'
    else if (next === 'projects') location.hash = 'projects'
    else if (next === 'resources' && !/^#materials(?:\?|$)/.test(location.hash))
      location.hash = 'materials'
    else if (next === 'messages' && isGroupRoute(location.hash)) location.hash = 'assistant'
    else if (next === 'tasks' || next === 'plans') location.hash = next
    else if (next === 'attention') location.hash = 'attention'
    else if (next === 'team' && !/^#employees(?:\?|$)/.test(location.hash))
      location.hash = 'employees'
    else if (
      isProjectRoute(location.hash) ||
      (next !== 'settings' && isSettingsRoute(location.hash)) ||
      isGroupRoute(location.hash) ||
      location.hash.startsWith('#business?') ||
      /^#teams(?:\?|$)/.test(location.hash) ||
      (next !== 'team' && /^#employees(?:\?|$)/.test(location.hash)) ||
      (next !== 'market' && /^#market(?:\?|$)/.test(location.hash)) ||
      (next !== 'resources' && /^#materials(?:\?|$)/.test(location.hash)) ||
      viewForHash(location.hash) === 'attention' ||
      directoryKind(location.hash) ||
      (next === 'home' &&
        (location.hash.startsWith('#conversation=') ||
          location.hash === '#assistant' ||
          /^#conversations(?:\?|$)/.test(location.hash)))
    )
      history.replaceState(history.state, '', location.pathname + location.search)
    if (next === 'settings' && options.settings) {
      openSettings()
      return
    }
    if (currentView.current === 'settings' && options.settings) {
      if (active.current || closing.current) return
      pendingNavigation.current = { view: next }
      request('settings-close')
      return
    }
    currentView.current = next
    setView(next)
    setNavOpen(false)
    setNotice(undefined)
  }
  const returnFromSettings = () => {
    const route = previousRoute.current
    select(previousView.current)
    if (!options.settings && route !== undefined && location.hash !== route) location.hash = route
  }
  async function newConversation(assistantMode?: 'creator') {
    const owner = currentSession.current
    if (!owner || creation.busy) return
    setNotice(undefined)
    const result = await creation.send<{ id: string }>(
      '/conversations',
      assistantMode ? { assistantMode } : {},
    )
    if (currentSession.current !== owner) return
    if (!result) return
    select('messages')
    location.hash = 'conversation=' + result.id
  }
  useKeyboardTarget(keyboard, 'session.search', () => () => {
    select('messages')
    if (!location.hash.startsWith('#conversation=')) location.hash = 'conversations'
    setDirectoryOpen(true)
    setSearchDirectory(true)
  })
  useKeyboardTarget(keyboard, 'session.new', () => () => void newConversation())
  useKeyboardTarget(
    keyboard,
    'settings.open',
    () => () => (view === 'settings' ? returnFromSettings() : select('settings')),
  )
  useKeyboardTarget(
    keyboard,
    'sidebar.left.toggle',
    () => () =>
      window.matchMedia('(max-width: 1080px)').matches
        ? setNavOpen((v) => !v)
        : setWideNavigationHidden((v) => !v),
  )
  useKeyboardTarget(keyboard, 'sidebar.right.toggle', () =>
    view === 'messages' && !groupRoute.open ? () => setFilesOpen((v) => !v) : undefined,
  )
  useKeyboardTarget(keyboard, 'workspace.files', () =>
    view === 'messages' && !groupRoute.open ? () => setFilesOpen(true) : undefined,
  )
  const request = (kind: 'start' | 'account' | 'settings-close') => {
    if (active.current || closing.current) return
    if (kind === 'start' && !prompt.trim()) {
      setNotice(copy.emptyPrompt)
      return
    }
    if (kind === 'settings-close') closing.current = true
    active.current = true
    setPending(true)
    setNotice(undefined)
    Promise.resolve()
      .then(() =>
        kind === 'start'
          ? options.onStart()
          : kind === 'account'
            ? options.onAccount()
            : options.settings?.onClose(),
      )
      .catch(() => {
        if (kind === 'settings-close') {
          closing.current = false
          pendingNavigation.current = undefined
        }
        setNotice(copy.failed)
      })
      .finally(() => {
        active.current = false
        setPending(closing.current)
      })
  }
  useEffect(() => {
    if (view !== 'settings' || !options.settings || !frame.current) return
    const document = frame.current.ownerDocument
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        !frame.current?.contains(event.target as Node) ||
        (event.target instanceof Element &&
          event.target.closest('dialog[open],[role="dialog"][aria-modal="true"]'))
      )
        return
      event.preventDefault()
      request('settings-close')
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  })
  const row = primaryNavigation.find(([id]) => id === (view === 'team' ? 'spaces' : view)),
    hubRow = workbenchHubNavigation.find(([id]) => id === view),
    title = hubRow
      ? t(account?.principal ? 'navigation.home' : hubRow[1])
      : row
        ? t(row[1])
        : t('navigation.v2.settings'),
    Icon = row?.[2] ?? Settings2
  const settingsEntry =
    options.settings?.entries.find((row) => row.id === selectedSettings) ??
    options.settings?.entries[0]
  const brand = (
    <WorkbenchNavigationBrand
      product={options.product}
      colorScheme={colorScheme}
      onClose={() => setNavOpen(false)}
    />
  )
  const accountButton = (
    <button
      type="button"
      className={clsx(css.profileButton, css.avatar)}
      aria-label={accountLabel}
      disabled={pending}
      onClick={() => request('account')}
    >
      {initials || <UserRound size={16} aria-hidden />}
    </button>
  )
  const workbench = (
    <div
      ref={frame}
      lang={locale}
      data-guest-workbench
      data-theme={colorScheme}
      className={clsx(
        tokens.tokens,
        css.frame,
        !account?.principal && guestCss.guest,
        navOpen && css.navOpen,
        wideNavigationHidden && css.collapsedNavigation,
        account?.principal &&
          view === 'messages' &&
          !groupRoute.open &&
          directoryOpen &&
          css.directoryOpen,
      )}
      style={workbenchStyle(colorScheme, preferences)}
    >
      <aside
        className={css.navigation}
        aria-label={t('navigation.main')}
        aria-hidden={awaitingIdentity || undefined}
        style={awaitingIdentity ? { visibility: 'hidden' } : undefined}
      >
        {account?.principal ? (
          <>
            <div className={css.navHeader}>
              {brand}
              <div className={css.quickActions}>
                <button
                  type="button"
                  className={css.newWork}
                  aria-label={t('navigation.new')}
                  title={t('navigation.new')}
                  onClick={() => select('home')}
                >
                  <Plus size={16} aria-hidden />
                </button>
                <button
                  type="button"
                  className={css.iconButton}
                  aria-label={t('navigation.search')}
                  title={t('navigation.search') + ' · ⌘ K'}
                  onClick={search.show}
                >
                  <Search size={16} aria-hidden />
                </button>
              </div>
            </div>
            <div className={css.assistantEntry}>
              <button
                type="button"
                className={css.assistantPrimary}
                title="Teloa"
                onClick={openPrimary}
              >
                <EmployeeAvatar assistant size="sm" />
                <span>Teloa</span>
              </button>
              <button
                type="button"
                className={clsx(css.iconButton, css.assistantToggle)}
                aria-pressed={companionVisible}
                aria-label={companionLabel}
                title={companionLabel}
                onClick={() => setCompanionVisible(!companionVisible)}
              >
                {companionVisible ? <Eye size={16} /> : <EyeOff size={16} />}
              </button>
            </div>
          </>
        ) : (
          <>
            {brand}
            <button type="button" className={css.newWork} onClick={() => select('home')}>
              <Plus size={16} />
              <span>{t('navigation.new')}</span>
            </button>
          </>
        )}
        <div className={css.navScroll}>
          <WorkbenchNavigationItems
            view={view}
            onSelect={select}
            needCount={needCount ?? 0}
            attentionKnown={needCount !== undefined}
          />
          {account?.principal && (
            <Suspense fallback={null}>
              <PinnedTeamPages
                owner={account.principal}
                closeMenu={() => setNavOpen(false)}
                onSessionRefresh={refreshIdentity}
              />
            </Suspense>
          )}
        </div>
        <div className={css.navFooter}>
          {account?.principal ? (
            <div className={css.footerTools}>
              {accountButton}
              <span className={css.footerSpacer} />
              <button
                type="button"
                className={clsx(css.iconButton, view === 'settings' && css.active)}
                aria-label={t('navigation.v2.settings')}
                title={t('navigation.v2.settings')}
                onClick={() => select('settings')}
              >
                <Settings2 size={16} aria-hidden />
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                className={css.navItem}
                aria-current={view === 'settings' ? 'page' : undefined}
                onClick={() => select('settings')}
              >
                <Settings2 size={16} />
                <span>{t('navigation.v2.settings')}</span>
              </button>
              <div className={css.account}>{accountButton}</div>
            </>
          )}
        </div>
      </aside>
      {navOpen && (
        <button
          type="button"
          className={css.navMask}
          aria-label={t('shell.navigation.close')}
          onClick={() => setNavOpen(false)}
        />
      )}
      <div className={css.workspace}>
        <header className={css.topbar}>
          <button
            type="button"
            className={css.mobileNavigation}
            aria-label={t('shell.navigation.open')}
            disabled={awaitingIdentity}
            onClick={() =>
              window.matchMedia('(max-width: 1080px)').matches
                ? setNavOpen(true)
                : setWideNavigationHidden(false)
            }
          >
            <Menu size={16} />
          </button>
          {account?.principal && view === 'messages' && !groupRoute.open ? (
            <EmployeeConversationHeader
              name={activeEmployee?.name ?? 'Teloa'}
              avatar={
                <EmployeeAvatar
                  assistant={!activeEmployee}
                  avatarKey={activeEmployee?.avatarKey ?? undefined}
                  size="md"
                />
              }
              topic={
                activeEmployee?.projectTitle ??
                conversationTopic ??
                (activeEmployee
                  ? t('conversationDirectory.employeeTitle', { name: activeEmployee.name })
                  : undefined)
              }
            />
          ) : view === 'settings' && settingsTitle ? (
            <div className={guestCss.settingsBreadcrumb}>
              <span>{title}</span>
              <span aria-hidden="true">›</span>
              <strong>{settingsTitle}</strong>
            </div>
          ) : (
            <strong>{title}</strong>
          )}
          {account?.principal && view === 'messages' && !groupRoute.open && (
            <button
              ref={directoryToggle}
              type="button"
              className={css.iconButton}
              onClick={() => setDirectoryOpen((v) => !v)}
              aria-label={t('shell.conversationDirectory')}
              aria-expanded={directoryOpen}
            >
              <PanelLeft size={16} />
            </button>
          )}
          {account?.principal && (view === 'home' || (view === 'messages' && !groupRoute.open)) && (
            <button
              type="button"
              className={css.iconButton}
              aria-label={t('workingFile.panel')}
              data-environment-panel-toggle
              {...fileTogglePress}
              aria-expanded={filesOpen}
              onClick={() => setFilesOpen((v) => !v)}
            >
              <PanelRight size={16} />
            </button>
          )}
          {account?.principal && (
            <Suspense fallback={null}>
              <BackgroundControl owner={account.principal} />
            </Suspense>
          )}
          <button
            key="account"
            type="button"
            className={clsx(css.button, guestCss.headerAccount)}
            aria-label={accountLabel}
            disabled={pending}
            onClick={() => request('account')}
          >
            {account ? initials || <UserRound size={16} /> : copy.login}
          </button>
          {account?.principal && view === 'messages' && !groupRoute.open && (
            <div ref={setConversationMenu} />
          )}
        </header>
        {!awaitingIdentity && <WorkbenchHubNavigation view={view} onSelect={select} />}
        {account?.principal && !options.settings && (notice || creation.error) && (
          <p className={guestCss.notice} role="alert">
            {notice ?? copy.failed}
          </p>
        )}
        <main
          className={clsx(
            css.main,
            view === 'settings' &&
              (options.settings || account?.principal) &&
              guestCss.settingsMain,
          )}
        >
          {awaitingIdentity ? (
            <p role="status" aria-busy="true">
              {t('navigation.reading')}
            </p>
          ) : view === 'settings' && options.settings && settingsEntry ? (
            <SettingsLayout
              label={t('shell.settings')}
              heading={<span>{t('shell.settings')}</span>}
              actions={
                <div className={settingsCss.documentAction}>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => request('settings-close')}
                  >
                    {copy.closeSettings}
                  </button>
                </div>
              }
              entries={options.settings.entries}
              selectedId={settingsEntry.id}
              onSelect={openSettings}
              notice={
                notice ? (
                  <p className={settingsCss.connection} role="status">
                    {notice}
                  </p>
                ) : null
              }
            >
              <HostSettingsContent element={settingsEntry.content} />
            </SettingsLayout>
          ) : account?.principal && view === 'settings' ? (
            <Suspense fallback={null}>
              <TeamSettings
                key={account.principal.sessionId}
                profile={profile}
                display={display}
                theme={colorScheme}
                owner={account.principal}
                onSessionRefresh={refreshIdentity}
                close={returnFromSettings}
                createPrivateDraft={() => void newConversation('creator')}
                creatingPrivateDraft={creation.busy}
              />
            </Suspense>
          ) : account?.principal && view === 'projects' ? (
            <Suspense fallback={null}>
              <ProjectsPage
                key={account.principal.sessionId}
                owner={account.principal}
                onSessionRefresh={refreshIdentity}
              />
            </Suspense>
          ) : account?.principal && view === 'resources' ? (
            <Suspense fallback={null}>
              <MaterialLibrary
                key={account.principal.sessionId}
                owner={account.principal}
                onSessionRefresh={refreshIdentity}
              />
            </Suspense>
          ) : account?.principal && (view === 'tasks' || view === 'plans') ? (
            <Suspense fallback={null}>
              <WorkDirectoryPage
                key={account.principal.sessionId + view}
                kind={view}
                owner={account.principal}
                onSessionRefresh={refreshIdentity}
              />
            </Suspense>
          ) : account?.principal && view === 'attention' ? (
            <Suspense fallback={null}>
              <AttentionPage owner={account.principal} onSessionRefresh={refreshIdentity} />
            </Suspense>
          ) : account?.principal && view === 'spaces' && teamHub ? (
            <Suspense fallback={null}>
              <TeamHub
                key={account.principal.sessionId}
                owner={account.principal}
                onSessionRefresh={refreshIdentity}
              />
            </Suspense>
          ) : account?.principal && view === 'spaces' ? (
            <Suspense fallback={null}>
              <BusinessPage
                key={account.principal.sessionId}
                owner={account.principal}
                onSessionRefresh={refreshIdentity}
              />
            </Suspense>
          ) : account?.principal && view === 'team' ? (
            <Suspense fallback={null}>
              <TeamDirectory
                key={account.principal.sessionId}
                owner={account.principal}
                onSessionRefresh={refreshIdentity}
              />
            </Suspense>
          ) : account?.principal && view === 'market' ? (
            <Suspense fallback={null}>
              <TeamMarket key={account.principal.sessionId} owner={account.principal} />
            </Suspense>
          ) : account?.principal && view === 'messages' && groupRoute.open ? (
            <Suspense fallback={null}>
              <DiscussionGroups
                key={account.principal.sessionId}
                owner={account.principal}
                selected={groupRoute.id}
                message={groupRoute.message}
                onSessionRefresh={refreshIdentity}
              />
            </Suspense>
          ) : account?.principal && (view === 'home' || view === 'messages') ? (
            <Suspense fallback={null}>
              <SignedInConversation
                feedbackDrafts={feedbackDrafts}
                headerActions={conversationMenu}
                closeDirectory={() => {
                  setDirectoryOpen(false)
                  requestAnimationFrame(() =>
                    directoryToggle.current?.focus({ preventScroll: true }),
                  )
                }}
                employeeChanged={setActiveEmployee}
                topicChanged={setConversationTopic}
                focusDirectory={searchDirectory}
                directoryFocused={() => setSearchDirectory(false)}
                newConversation={() => void newConversation()}
                filesOpen={filesOpen}
                openFiles={() => setFilesOpen(true)}
                closeFiles={() => setFilesOpen(false)}
                key={account.principal.sessionId}
                owner={account.principal}
                home={view === 'home'}
                attentionCount={needCount}
                initialDraft={prompt}
                onEngaged={() => {
                  if (window.matchMedia('(max-width: 740px)').matches) setDirectoryOpen(false)
                  select('messages')
                }}
                onSessionLost={refreshIdentity}
              />
            </Suspense>
          ) : (
            <div className={guestCss.content}>
              {view === 'home' ? (
                <section className={guestCss.home}>
                  <h1>{copy.title}</h1>
                  <form
                    className={guestCss.composer}
                    onSubmit={(event) => {
                      event.preventDefault()
                      request('start')
                    }}
                  >
                    <textarea
                      aria-label={copy.prompt}
                      placeholder={copy.placeholder}
                      maxLength={options.maxPromptLength}
                      value={prompt}
                      onChange={(event) => {
                        setPrompt(event.target.value)
                        options.onPromptChange(event.target.value)
                      }}
                    />
                    <div className={guestCss.composerActions}>
                      <button type="submit" className={guestCss.primary} disabled={pending}>
                        <span>{pending ? copy.waiting : copy.start}</span>
                        <ArrowUp size={16} />
                      </button>
                    </div>
                  </form>
                  <p className={guestCss.hint}>{copy.hint}</p>
                </section>
              ) : (
                <section className={guestCss.empty}>
                  <Icon size={32} />
                  <h1>{title}</h1>
                  <p>{copy.description[view]}</p>
                  <button
                    type="button"
                    className={guestCss.primary}
                    disabled={pending}
                    onClick={() => request('account')}
                  >
                    {accountLabel}
                  </button>
                </section>
              )}
              {notice && (
                <p className={guestCss.notice} role="status">
                  {notice}
                </p>
              )}
            </div>
          )}
        </main>
        {account?.principal && companionVisible && (
          <Suspense fallback={null}>
            <WorkbenchCompanion
              key={account.principal.sessionId + locale}
              owner={account.principal}
              sessionLost={refreshIdentity}
              needCount={needCount}
              close={() => setCompanionVisible(false)}
              openConversation={openPrimary}
              openAttention={() => select('attention')}
            />
          </Suspense>
        )}
      </div>
      {account?.principal && search.id && (
        <Suspense fallback={null}>
          <WorkspaceSearch
            key={search.id + ':' + locale}
            owner={account.principal}
            entryId={search.id}
            close={search.close}
            visit={(target) => {
              setNavOpen(false)
              search.visit(target)
            }}
            onSessionRefresh={refreshIdentity}
          />
        </Suspense>
      )}
      {keyboard && <ShortcutOverlay keyboard={keyboard} frame={frame} />}
      <ToastHost />
    </div>
  )
  return (
    <KeyboardContext.Provider value={keyboard}>
      <ToastProvider store={toastStore}>{workbench}</ToastProvider>
    </KeyboardContext.Provider>
  )
}

function WorkbenchRoot({
  options,
  controller,
  initialLocale,
}: {
  options: GuestWorkbenchOptions
  controller: GuestController
  initialLocale: ProductLocale
}) {
  const [account, setAccount] = useState<GuestWorkbenchAccount | null | undefined>(
    options.sessionPending ? undefined : null,
  )
  controller.setAccount = setAccount
  const display = useWorkbenchDisplay(account?.principal)
  const locale = display.data?.preferences.language ?? initialLocale
  const runtime = useMemo<TeloaI18n>(() => {
    const snapshot = { locale, revision: 0 }
    return {
      t: (key, params) => translateMessage(locale, key, params),
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
    }
  }, [locale])
  useLayoutEffect(() => options.onLocaleChange?.(locale), [options, locale])
  const employeeId = employeeComputerTarget(location.href)
  const refreshSession = useCallback(() => options.onSessionRefresh?.(), [options])
  if (employeeId && account === undefined)
    return (
      <main role="status" aria-busy="true" lang={locale}>
        {runtime.t('team.loading')}
      </main>
    )
  return (
    <I18nProvider runtime={runtime}>
      <DeveloperToolsContext.Provider value={display.data?.preferences.developerTools === true}>
        {account?.principal && employeeId ? (
          <Suspense fallback={null}>
            <EmployeeComputerRoute
              key={account.principal.sessionId + employeeId}
              employeeId={employeeId}
              owner={account.principal}
              preferences={display.data?.preferences ?? defaultDisplayPreferences}
              refreshSession={refreshSession}
            />
          </Suspense>
        ) : (
          <GuestWorkbench
            options={options}
            controller={controller}
            account={account ?? null}
            awaitingIdentity={account === undefined}
            display={display}
          />
        )}
      </DeveloperToolsContext.Provider>
    </I18nProvider>
  )
}

/** 可脱离 DSH 宿主挂载的公共工作台浏览入口。登录取消时保留此实例即可保留输入和导航。 */
export function mountGuestWorkbench(
  element: HTMLElement,
  options: GuestWorkbenchOptions,
): GuestWorkbenchHandle {
  const settings = readGuestSettings(element, options.settings)
  options = { ...options, ...(settings ? { settings } : {}) }
  const locale = resolveProductLocale(
    element.ownerDocument.documentElement.lang ||
      element.ownerDocument.defaultView?.navigator.language ||
      'en',
  )
  installGuestStyles(element.ownerDocument, options.styleNonce)
  const root = createRoot(element),
    controller: GuestController = {}
  flushSync(() =>
    root.render(<WorkbenchRoot options={options} controller={controller} initialLocale={locale} />),
  )
  let disposed = false
  return {
    dispose: () => {
      if (disposed) return
      disposed = true
      delete controller.setPrompt
      delete controller.setAccount
      delete controller.openSettings
      delete controller.closeSettings
      root.unmount()
    },
    update: (input) => {
      if (!disposed)
        flushSync(() => {
          if (input.prompt !== undefined) controller.setPrompt?.(input.prompt)
          if (input.account !== undefined) controller.setAccount?.(input.account)
        })
    },
    openSettings: (id) => {
      if (!disposed) flushSync(() => controller.openSettings?.(id))
    },
    closeSettings: () => {
      if (!disposed) flushSync(() => controller.closeSettings?.())
    },
  }
}
