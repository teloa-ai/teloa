import { environmentLabel } from '../environments/environment-label.ts'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { Maximize, Minimize, PanelRightClose } from 'lucide-react'
import type {
  ConversationPlace,
  DialogueEmployee,
  DirectoryEntry,
  TerminalView,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { FilesBody } from './FilesBody.tsx'
import { WorkingFilePreview, type FileDisplay, type FileTab } from './WorkingFilePreview.tsx'
import css from './FilePanels.module.css'
import { workbenchSidebarTools } from './sidebar/tools.ts'
import { GuideBody } from './sidebar/GuideBody.tsx'
import type { SidebarTool, SidebarGuideHost, SidebarTabSources } from './sidebar/registry.ts'
import type { TabId } from './dockkit/index.ts'
import { fileKey } from './sidebar/workspace-tabs.tsx'
import { useBusinessRead } from '../business/read.tsx'
import type { useTerminalLauncher } from '../terminals/use-terminal-launcher.ts'
import { teamRequest } from '../teams-client.ts'
import { DockedFileTabs, dockedView, useFileDock } from './DockedFileTabs.tsx'
import type { BusinessTabTarget } from '../conversation/inspection/use-conversation-panels.ts'
import { useKeyboard, useKeyboardTarget } from '../shortcuts/use-shortcuts.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'
import {
  useTaskInspection,
  type TaskTabTarget,
} from '../conversation/inspection/use-task-inspection.ts'
const TerminalBody = lazy(() => import('../terminals/TerminalBody.tsx'))
const narrowPanel = '(max-width: 740px)'

export default function FilePanels({
  visible,
  toolRequest,
  toolHandled,
  place,
  changingPlace,
  conversation,
  close,
  launcher,
  requestedFile,
  fileOpened,
  overviewTab,
  overviewActive,
  taskTab,
  taskActive,
  showTask,
  closeTask,
  employeeTab,
  employeeActive,
  showEmployee,
  closeEmployee,
  owner,
  onSessionRefresh,
  businessTab,
  businessActive,
  showBusiness,
  closeBusiness,
  restoreBusinessFocus,
  showOverview,
  showFiles,
  workRevision,
}: {
  visible: boolean
  toolRequest: { kind: string } | undefined
  toolHandled: () => void
  place: ConversationPlace
  changingPlace: boolean
  conversation: string
  overviewTab: boolean
  overviewActive: boolean
  taskTab: TaskTabTarget | undefined
  taskActive: boolean
  showTask: (task: TaskTabTarget) => void
  closeTask: () => void
  employeeTab: DialogueEmployee | undefined
  employeeActive: boolean
  showEmployee: (id: string) => void
  closeEmployee: () => void
  owner: DirectoryOwner
  onSessionRefresh: () => void
  businessTab: BusinessTabTarget | undefined
  businessActive: boolean
  showBusiness: (href: string) => void
  closeBusiness: () => void
  restoreBusinessFocus: () => void
  showOverview: () => void
  showFiles: () => void
  workRevision: number
  close: () => void
  launcher: ReturnType<typeof useTerminalLauncher>
  requestedFile: Pick<FileTab, 'environment' | 'path' | 'title'> | null
  fileOpened: () => void
}) {
  const { t } = useI18n(),
    [tabs, setTabs] = useState<FileTab[]>([]),
    [activeKey, setActiveKey] = useState<string | null>(null)
  const plugins = useSyncExternalStore(
    workbenchSidebarTools.subscribe,
    workbenchSidebarTools.getSnapshot,
  )
  const [treeOpened, setTreeOpened] = useState(false)
  const [pages, setPages] = useState<{ id: string; tool: string; title?: string }[]>([])
  const [activePage, setActivePage] = useState<string>()
  useEffect(() => {
    setPages((prior) =>
      prior.every((page) => plugins.some((tool) => tool.id === page.tool))
        ? prior
        : prior.filter((page) => plugins.some((tool) => tool.id === page.tool)),
    )
  }, [plugins])
  const nextPage = useRef(0)
  const unpinned = useSyncExternalStore(
    workbenchSidebarTools.subscribe,
    workbenchSidebarTools.getUnpinned,
  )
  const pendingFocus = useRef<string>()
  const updateFileDisplay = useCallback(
    (environment: string, path: string, patch: Partial<FileDisplay>) => {
      setTabs((all) => {
        const file = all.find((entry) => entry.environment === environment && entry.path === path)
        if (
          !file ||
          (Object.keys(patch) as (keyof FileDisplay)[]).every(
            (property) => file.display[property] === patch[property],
          )
        )
          return all
        return all.map((entry) =>
          entry === file ? { ...entry, display: { ...entry.display, ...patch } } : entry,
        )
      })
    },
    [],
  )
  const [opened, setOpened] = useState(visible)
  const [fullscreen, setFullscreen] = useState(false)
  const [narrow, setNarrow] = useState(() => window.matchMedia(narrowPanel).matches)
  useEffect(() => {
    const media = window.matchMedia(narrowPanel)
    const resize = () => setNarrow(media.matches)
    media.addEventListener('change', resize)
    resize()
    return () => media.removeEventListener('change', resize)
  }, [])
  const modeButton = useRef<HTMLButtonElement>(null)
  const expanded = narrow || fullscreen
  const modeLabel = t(expanded ? 'workingFile.exitFullscreen' : 'workingFile.fullscreen')
  const readingWork = overviewActive || taskActive || employeeActive || businessActive
  const businessTitle =
    businessTab && place.teams.find((team) => team.id === businessTab.team)?.name
  const task = useTaskInspection(conversation, taskTab, workRevision)
  const sidebar = useRef<HTMLElement>(null)
  const taskTrigger = useRef<HTMLButtonElement | null>(null)
  const focusAfterChange = useRef<'tab' | 'return' | 'tree' | 'remaining' | null>(null)
  const [visitedFiles, setVisitedFiles] = useState(!readingWork)
  useEffect(() => {
    if (visible) setOpened(true)
  }, [visible])
  useEffect(() => {
    if (!readingWork) setVisitedFiles(true)
  }, [readingWork])
  const renderFiles = !readingWork || visitedFiles
  const path = '/conversations/' + conversation + '/terminals'
  const [revision, refresh] = useState(0),
    [terminal, setTerminal] = useState<TerminalView | null>(null),
    [error, setError] = useState(false)
  const [width, setWidth] = useState<number>(),
    list = useBusinessRead<{ terminals: TerminalView[] }>(
      (visible || opened) && renderFiles ? path : null,
      revision,
      true,
    )
  const chosen = place.environments.find((e) => e.id === place.environmentId)
  const keyboard = useKeyboard()
  const splitDock = useRef<(element: Element) => void>()
  function focusedRightTab() {
    const panel = sidebar.current
    const focused = panel?.ownerDocument.activeElement
    if (!panel || !focused || !panel.contains(focused)) return
    const chip = focused.closest('[data-dockkit-tab]')
    if (chip) return dockedView(chip.querySelector('[data-workbench-dock-content]'))
    return (
      dockedView(focused) ??
      dockedView(
        focused.closest('[data-dockkit-float]')?.querySelector('[data-workbench-dock-content]'),
      )
    )
  }
  useKeyboardTarget(keyboard, 'pane.fullscreen.toggle', () => {
    const button = modeButton.current
    const tab = focusedRightTab()
    if (
      button?.getClientRects().length &&
      ((tab && !tab.closest('[data-dockkit-float]')) || document.activeElement === button)
    )
      return () => button.click()
  })
  useKeyboardTarget(keyboard, 'pane.split', () => {
    const target = focusedRightTab()
    if (target && !narrow) return () => splitDock.current?.(target)
  })
  useKeyboardTarget(keyboard, 'page.refresh', () => {
    const target = focusedRightTab()
    if (!target) return
    const identity = target.dataset.workbenchDockContent
    const content = [
      ...(sidebar.current?.querySelectorAll<HTMLElement>(
        '[role=tabpanel][data-workbench-dock-content]',
      ) ?? []),
    ].find((item) => item.dataset.workbenchDockContent === identity && item.getClientRects().length)
    const reload = content?.querySelector<HTMLButtonElement>(
      '[data-files-reload], [data-file-preview-reload], [data-sidebar-page-refresh]',
    )
    if (reload) return () => reload.click()
  })
  useKeyboardTarget(keyboard, 'page.close', () => {
    const target = focusedRightTab()
    if (!target) return
    const tab = Object.values(dock.layout.tabs).find(
      (item) => item.id === target.dataset.workbenchDockTabId,
    )
    if (tab?.kind === 'guide' && Object.keys(dock.layout.tabs).length > 1)
      return () => dock.controller.closeTab(tab.id)
    if (tab) return dock.content.get(tab.contentId)?.close
  })
  function selectTerminal(tab: TerminalView) {
    setActivePage(undefined)
    showFiles()
    setActiveKey(null)
    setTerminal(tab)
  }
  useEffect(() => {
    if (launcher.opened) {
      selectTerminal(launcher.opened)
      refresh((n) => n + 1)
      launcher.acknowledge(launcher.opened.id)
    }
  }, [launcher.opened, launcher.acknowledge])
  async function editTerminal(tab: TerminalView, title?: string) {
    setError(false)
    try {
      if (title) await teamRequest(path + '/' + tab.id + '/title', 'PUT', { title })
      else {
        await teamRequest(path + '/' + tab.id, 'DELETE')
        if (focusedRightTab()?.dataset.workbenchDockContent === 'terminal:' + tab.id)
          focusAfterChange.current = 'tree'
        setTerminal((current) => (current?.id === tab.id ? null : current))
      }
      refresh((n) => n + 1)
    } catch {
      setError(true)
    }
  }
  function size(value: number) {
    setWidth(Math.min(Math.max(250, value), Math.max(250, window.innerWidth - 220)))
  }
  function selectFile(
    location: Pick<FileTab, 'environment' | 'path' | 'title'>,
    name: string,
    exact = false,
  ) {
    setActivePage(undefined)
    setTerminal(null)
    const tab: FileTab = {
      ...location,
      name,
      ...(exact ? { exactPath: true } : {}),
      readRevision: 0,
      display: { viewer: null, wrap: true },
      scroll: { current: 0 },
    }
    const key = fileKey(tab)
    setTabs((before) => {
      const prior = before.find((t) => fileKey(t) === key)
      if (!prior) return [...before, tab]
      const sameReadMode = prior.exactPath === tab.exactPath
      if (sameReadMode && !exact) return before
      const next = sameReadMode ? { ...prior, readRevision: prior.readRevision + 1 } : tab
      return before.map((entry) => (entry === prior ? next : entry))
    })
    setActiveKey(key)
  }
  function open(entry: DirectoryEntry) {
    if (chosen && !changingPlace)
      selectFile(
        { environment: chosen.id, path: entry.path, title: entry.name },
        environmentLabel(t, chosen, place.environments),
      )
  }
  useEffect(() => {
    if (!requestedFile) return
    const origin = place.environments.find((e) => e.id === requestedFile.environment)
    selectFile(requestedFile, environmentLabel(t, origin, place.environments), true)
    fileOpened()
  }, [requestedFile])
  function environmentContent(file?: FileTab, item?: TerminalView): ReactNode {
    const source = item?.environmentId ?? file?.environment
    const origin = source
      ? place.environments.find((environment) => environment.id === source)
      : chosen
    if (!source && changingPlace) return <p role="status">{t('workingFile.loading')}</p>
    if (!origin || !origin.available)
      return <p role="status">{t(file || origin ? 'place.revoked' : 'place.noTarget')}</p>
    if (!origin.online) return <p role="status">{t('place.offline')}</p>
    if (item)
      return (
        <Suspense fallback={<p role="status">{t('pty.connecting')}</p>}>
          <TerminalBody
            key={item.id}
            tab={item}
            name={environmentLabel(t, origin, place.environments)}
          />
        </Suspense>
      )
    if (file)
      return (
        <WorkingFilePreview
          key={fileKey(file) + (file.exactPath ? ':exact:' + file.readRevision : ':tree')}
          file={file}
          desktopSession={origin.profile?.kind === 'computer' ? owner.sessionId : undefined}
          onDisplayChange={updateFileDisplay}
        />
      )
    if (!place.directory) return <p role="status">{t('place.profilePending')}</p>
  }
  function selectTree() {
    setTreeOpened(true)
    setActivePage(undefined)
    showFiles()
    setActiveKey(null)
    setTerminal(null)
  }
  const listed = list.data?.terminals ?? []
  const terminals =
    terminal && !listed.some((item) => item.id === terminal.id) ? [...listed, terminal] : listed
  const sources: SidebarTabSources = {
    files: {
      treeOpened,
      treeName: t('workingFile.tree'),
      selectTree,
      renderTree: (shown) => (
        <div className={css.body}>
          {chosen?.available && chosen.online && place.directory && (
            <div className={css.tree} hidden={changingPlace}>
              <FilesBody
                key={chosen.id + ':' + place.directory}
                environment={chosen.id}
                directory={place.directory}
                desktopSession={chosen.profile?.kind === 'computer' ? owner.sessionId : undefined}
                visible={shown && !changingPlace}
                onOpen={open}
              />
            </div>
          )}
          {environmentContent()}
        </div>
      ),
      tabs,
      selectFile: (key) => {
        showFiles()
        setActivePage(undefined)
        setActiveKey(key)
        setTerminal(null)
      },
      closeFile: (key) => {
        setTabs((all) => all.filter((entry) => fileKey(entry) !== key))
        if (activeKey === key) {
          setActiveKey(null)
          focusAfterChange.current = 'tree'
        }
      },
      renderFile: (file) => <div className={css.body}>{environmentContent(file)}</div>,
    },
    terminals: {
      terminals,
      defaultName: t('pty.title'),
      selectTerminal,
      editTerminal,
      renderTerminal: (item) => (
        <div className={css.body}>{environmentContent(undefined, item)}</div>
      ),
    },
    work: {
      t,
      owner,
      conversation,
      workRevision,
      overviewTab,
      showOverview,
      taskTab,
      task,
      showTask,
      openTask: (item, trigger) => {
        taskTrigger.current = trigger
        focusAfterChange.current = 'tab'
        showTask(item)
      },
      closeTask: () => {
        focusAfterChange.current = 'return'
        closeTask()
      },
      employeeTab,
      showEmployee,
      closeEmployee,
      businessTab,
      businessTitle,
      showBusiness,
      closeBusiness,
      onSessionRefresh,
    },
  }
  const views = plugins.flatMap((tool) => tool.tabs?.(sources) ?? [])
  function selectPage(id: string) {
    showFiles()
    setTerminal(null)
    setActiveKey(null)
    setActivePage(id)
  }
  for (const page of pages) {
    const plugin = plugins.find((tool) => tool.id === page.tool)
    if (!plugin?.Page) continue
    const { Page, icon: Icon } = plugin
    const name = page.title ?? t(plugin.title)
    views.push({
      id: page.id,
      name,
      title: (
        <span className={css.chip}>
          <Icon size={15} />
          {name}
        </span>
      ),
      retain: plugin.keepMounted === true,
      select: () => selectPage(page.id),
      close: () => {
        setPages((prior) => prior.filter((tab) => tab.id !== page.id))
        if (activePage === page.id) {
          focusAfterChange.current = 'remaining'
          setActivePage(undefined)
        }
      },
      render: () => (
        <div className={css.body}>
          <Suspense fallback={<p role="status">{t('navigation.reading')}</p>}>
            <Page
              conversation={conversation}
              personal={place.fixed === false}
              setTitle={(title) =>
                setPages((prior) =>
                  prior.map((tab) => (tab.id === page.id ? { ...tab, title } : tab)),
                )
              }
            />
          </Suspense>
        </div>
      ),
    })
  }
  const selection =
    (taskActive && taskTab && 'task:' + taskTab.id) ||
    (employeeActive && employeeTab && 'employee:' + employeeTab.id) ||
    (businessActive && businessTab && 'business:' + businessTab.team) ||
    (overviewActive && 'overview') ||
    (terminal && 'terminal:' + terminal.id) ||
    (activeKey && 'file:' + activeKey) ||
    (activePage && views.some((tab) => tab.id === activePage) && activePage) ||
    (treeOpened ? 'tree' : 'guide')
  const dock = useFileDock(views, selection, visible)
  const host: SidebarGuideHost = {
    environment: chosen,
    terminalReady: launcher.available && !launcher.busy,
    openTerminal: (shell) => launcher.launch(shell),
    openTree: () => {
      selectTree()
      return 'tree'
    },
  }
  async function chooseTool(tool: SidebarTool, guideId?: TabId, shell?: string) {
    if (tool.guide?.disabled?.(host)) return
    let id: string | undefined
    if (tool.guide?.open) id = await tool.guide.open(host, shell)
    else if (tool.Page) {
      id = tool.multiple ? tool.id + ':' + ++nextPage.current : tool.id
      const pageId = id
      setPages((prior) =>
        prior.some((item) => item.id === pageId)
          ? prior
          : [...prior, { id: pageId, tool: tool.id }],
      )
      selectPage(pageId)
    }
    if (id) {
      pendingFocus.current = id
      dock.reveal(id, guideId)
    }
  }
  useEffect(() => {
    if (!visible || !toolRequest) return
    const tool = plugins.find((item) => item.id === toolRequest.kind)
    if (tool) void chooseTool(tool)
    toolHandled()
  }, [visible, toolRequest])
  useLayoutEffect(() => {
    restoreBusinessFocus()
    if (!visible || !pendingFocus.current) return
    const selected = [
      ...(sidebar.current?.querySelectorAll<HTMLElement>('[role=tab][aria-selected=true]') ?? []),
    ].find(
      (tab) =>
        tab.querySelector<HTMLElement>('[data-workbench-dock-content]')?.dataset
          .workbenchDockContent === pendingFocus.current,
    )
    if (selected) {
      pendingFocus.current = undefined
      selected.focus()
    }
  })
  useLayoutEffect(() => {
    const request = focusAfterChange.current
    if (!visible || !request) return
    const trigger = taskTrigger.current
    if (request === 'return' && overviewActive) {
      if (trigger?.isConnected && trigger.getClientRects().length) {
        focusAfterChange.current = null
        trigger.focus()
      }
      return
    }
    const selectedTabs = [
      ...(sidebar.current?.querySelectorAll<HTMLElement>('[role=tab][aria-selected=true]') ?? []),
    ]
    const target = request === 'tree' && treeOpened ? 'tree' : selection
    const idOf = (element: HTMLElement) =>
      element.querySelector<HTMLElement>('[data-workbench-dock-content]')?.dataset
        .workbenchDockContent
    const match = selectedTabs.find((element) => idOf(element) === target)
    const tab =
      match ??
      (request === 'remaining' || (request === 'tree' && !treeOpened)
        ? selectedTabs.find((element) => {
            const id = idOf(element)
            return (
              element.getClientRects().length > 0 &&
              (id === 'guide' || views.some((view) => view.id === id))
            )
          })
        : undefined)
    if (tab) {
      focusAfterChange.current = null
      tab.focus()
    }
  }, [dock.layout, selection, overviewActive, treeOpened, visible])
  if (!visible && !opened) return null
  const sizing = width ? { flexBasis: width } : undefined
  return [
    <aside
      key="surface"
      ref={sidebar}
      className={css.panel}
      aria-label={t('sidebarTools.panel')}
      data-environment-files
      data-file-panel-collapsed={!visible || undefined}
      data-file-panel-fullscreen={(visible && fullscreen) || undefined}
      style={sizing}
    >
      <div
        className={css.sizer}
        role="separator"
        aria-label={t('sidebarTools.panel')}
        aria-orientation="vertical"
        tabIndex={0}
        aria-valuemin={250}
        aria-valuemax={Math.max(250, window.innerWidth - 220)}
        aria-valuenow={Math.round(width ?? Math.max(250, window.innerWidth * 0.32))}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          e.preventDefault()
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            const bounds = e.currentTarget.parentElement!.getBoundingClientRect()
            size(
              getComputedStyle(e.currentTarget).direction === 'rtl'
                ? e.clientX - bounds.left
                : bounds.right - e.clientX,
            )
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            const sign = getComputedStyle(e.currentTarget).direction === 'rtl' ? -1 : 1
            size(
              e.currentTarget.parentElement!.clientWidth +
                sign * (e.key === 'ArrowLeft' ? 20 : -20),
            )
          }
        }}
      />
      {(error || launcher.error || list.error) && (
        <p role="alert">
          {t('pty.unavailable')}{' '}
          <button
            type="button"
            onClick={() => {
              setError(false)
              refresh((number) => number + 1)
            }}
          >
            {t('common.retry')}
          </button>
        </p>
      )}
      <DockedFileTabs
        dock={dock}
        splitAllowed={!narrow}
        onSplitReady={(split) => {
          splitDock.current = split
        }}
        labels={{
          emptyPane: t('workingFile.emptyPane'),
          splitPane: t('workingFile.split'),
          splitPaneDisabled: t('workingFile.splitLimit'),
          splitPaneNarrow: t('workingFile.splitNarrow'),
          closeTab: t('market.common.close'),
          closeTabFor: (tab) =>
            t('workingFile.closeTab', {
              name: dock.content.get(tab.contentId)?.name ?? t('sidebarTools.start'),
            }),
          tabNameFor: (tab) => dock.content.get(tab.contentId)?.name ?? t('sidebarTools.start'),
          addTab: t('workingFile.newPane'),
          dockFloat: t('workingFile.dockPane'),
          closeFloat: t('market.common.close'),
          dropZone: {
            center: t('workingFile.moveHere'),
            left: t('workingFile.dropLeft'),
            right: t('workingFile.dropRight'),
            top: t('workingFile.moveHere'),
            bottom: t('workingFile.moveHere'),
          },
          tabList: t('sidebarTools.panel'),
        }}
        guideLabel={t('sidebarTools.start')}
        seed={(guideId) => (
          <GuideBody
            tools={plugins}
            host={host}
            unpinned={unpinned}
            pin={workbenchSidebarTools.setPinned}
            choose={(tool, shell) => void chooseTool(tool, guideId, shell)}
          />
        )}
        chrome={
          <div className={css.strip}>
            {!Object.values(dock.layout.nodes).some(
              (node) =>
                node.kind === 'pane' &&
                node.activeTabId &&
                dock.layout.tabs[node.activeTabId]?.kind === 'guide',
            ) &&
              plugins
                .filter((tool) => tool.guide?.toolbar)
                .map((tool) => (
                  <button
                    key={tool.id}
                    type="button"
                    aria-label={t(tool.title)}
                    title={t(tool.title)}
                    disabled={tool.guide?.disabled?.(host)}
                    onClick={() => void chooseTool(tool)}
                  >
                    <tool.icon size={16} />
                  </button>
                ))}
            <button
              ref={modeButton}
              type="button"
              aria-label={modeLabel}
              title={modeLabel}
              onClick={() => {
                setFullscreen(!expanded)
                if (narrow) close()
              }}
            >
              {expanded ? <Minimize size={16} /> : <Maximize size={16} />}
            </button>
            <button type="button" aria-label={t('sidebarTools.close')} onClick={close}>
              <PanelRightClose size={16} />
            </button>
          </div>
        }
      />
    </aside>,
    <div
      key="track"
      className={css.track}
      style={sizing}
      data-file-panel-track
      aria-hidden="true"
    />,
  ]
}
