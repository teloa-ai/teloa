import { environmentLabel } from '../environments/environment-label.ts'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Files, FileText, ListTree, Maximize, Minimize, X } from 'lucide-react'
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
import { TerminalGuide } from '../terminals/TerminalGuide.tsx'
import { TerminalTitle } from '../terminals/TerminalTitle.tsx'
import { useBusinessRead } from '../business/read.tsx'
import type { useTerminalLauncher } from '../terminals/use-terminal-launcher.ts'
import { teamRequest } from '../teams-client.ts'
import { DockedFileTabs, dockedView, useFileDock, type FileDockTab } from './DockedFileTabs.tsx'
import { SidebarRightTabTitle } from '../conversation/inspection/SidebarRightTabTitle.tsx'
import { SidebarRightTabBody } from '../conversation/inspection/SidebarRightTabBody.tsx'
import type { BusinessTabTarget } from '../conversation/inspection/use-conversation-panels.ts'
import { BusinessNavigationContext } from '../business/route.ts'
import { useKeyboard, useKeyboardTarget } from '../shortcuts/use-shortcuts.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'
import {
  useTaskInspection,
  type TaskTabTarget,
} from '../conversation/inspection/use-task-inspection.ts'
const ConversationOverview = lazy(() => import('../conversation/overview/ConversationOverview.tsx'))
const TaskInspection = lazy(() => import('../conversation/inspection/TaskInspection.tsx'))
const EmployeeInspection = lazy(() => import('../conversation/inspection/EmployeeInspection.tsx'))
const BusinessPage = lazy(() => import('../business/BusinessPage.tsx'))
const TerminalBody = lazy(() => import('../terminals/TerminalBody.tsx'))
const narrowPanel = '(max-width: 740px)'

function fileKey(tab: Pick<FileTab, 'environment' | 'path'>) {
  return tab.environment + ':' + tab.path
}

export default function FilePanels({
  visible,
  fileTreeRef,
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
  fileTreeRef: (button: HTMLElement | null) => void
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
  const session = owner.sessionId
  const task = useTaskInspection(conversation, taskTab, workRevision)
  const sidebar = useRef<HTMLElement>(null)
  const treeTab = useRef<HTMLElement | null>(null)
  const taskTrigger = useRef<HTMLButtonElement | null>(null)
  const focusAfterChange = useRef<'tab' | 'return' | 'tree' | null>(null)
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
      '[data-files-reload], [data-file-preview-reload]',
    )
    if (reload) return () => reload.click()
  })
  useKeyboardTarget(keyboard, 'page.close', () => {
    const target = focusedRightTab()
    if (!target) return
    const tab = Object.values(dock.layout.tabs).find(
      (item) => item.id === target.dataset.workbenchDockTabId,
    )
    if (tab?.kind === 'guide') return () => dock.controller.closeTab(tab.id)
    if (tab) return dock.content.get(tab.contentId)?.close
  })
  function selectTerminal(tab: TerminalView) {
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
    showFiles()
    setActiveKey(null)
    setTerminal(null)
  }
  const treeName = t('workingFile.tree')
  const views: FileDockTab[] = [
    {
      id: 'tree',
      name: treeName,
      title: (
        <span
          ref={(element) => {
            treeTab.current = element?.closest<HTMLElement>('[role=tab]') ?? null
          }}
          data-file-tree-tab
          className={css.chip}
        >
          <Files size={15} />
          {treeName}
        </span>
      ),
      select: selectTree,
      retain: true,
      render: (shown) => (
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
    },
  ]
  if (overviewTab) {
    const name = t('overview.title')
    views.push({
      id: 'overview',
      name,
      title: (
        <span className={css.chip}>
          <ListTree size={15} />
          {name}
        </span>
      ),
      retain: true,
      select: showOverview,
      render: () => (
        <div className={css.body}>
          <Suspense fallback={null}>
            <ConversationOverview
              key={conversation}
              conversation={conversation}
              revision={workRevision}
              openTask={(item, trigger) => {
                taskTrigger.current = trigger
                focusAfterChange.current = 'tab'
                showTask(item)
              }}
            />
          </Suspense>
        </div>
      ),
    })
  }
  if (taskTab) {
    const name = task.view?.task.title ?? t('sidebarRight.tab.task')
    views.push({
      id: 'task:' + taskTab.id,
      name,
      title: (
        <SidebarRightTabTitle
          initialTitle={t('sidebarRight.tab.task')}
          title={task.view?.task.title}
        />
      ),
      select: () => showTask(taskTab),
      close: () => {
        focusAfterChange.current = 'return'
        closeTask()
      },
      render: () => (
        <div className={css.body} data-conversation-task-tab={taskTab.id}>
          <Suspense fallback={null}>
            <TaskInspection
              key={taskTab.id}
              read={task}
              session={session}
              draftScope={session + ':' + owner.workspace.id}
            />
          </Suspense>
        </div>
      ),
    })
  }
  if (employeeTab) {
    const name = employeeTab.name
    views.push({
      id: 'employee:' + employeeTab.id,
      name,
      title: name,
      retain: true,
      select: () => showEmployee(employeeTab.id),
      close: closeEmployee,
      render: () => (
        <div className={css.body} data-conversation-employee-tab={employeeTab.id}>
          <Suspense fallback={null}>
            <EmployeeInspection
              key={employeeTab.id}
              employee={employeeTab}
              session={session}
              revision={workRevision}
            />
          </Suspense>
        </div>
      ),
    })
  }
  if (businessTab) {
    const name = businessTitle ?? t('sidebarRight.tab.business')
    views.push({
      id: 'business:' + businessTab.team,
      name,
      title: name,
      select: () => showBusiness(businessTab.location),
      close: closeBusiness,
      render: () => (
        <div className={css.body} data-conversation-business-tab={businessTab.team}>
          <SidebarRightTabBody
            target={businessTab.team}
            hasEvidence={false}
            render={() => (
              <BusinessNavigationContext.Provider
                value={{ location: businessTab.location, follow: showBusiness }}
              >
                <Suspense fallback={null}>
                  <BusinessPage owner={owner} onSessionRefresh={onSessionRefresh} />
                </Suspense>
              </BusinessNavigationContext.Provider>
            )}
          />
        </div>
      ),
    })
  }
  for (const file of tabs) {
    const key = fileKey(file)
    views.push({
      id: 'file:' + key,
      name: file.title,
      title: (
        <span title={file.name + ' · ' + file.path} className={css.chip}>
          <FileText size={14} />
          {file.title}
        </span>
      ),
      select: () => {
        showFiles()
        setActiveKey(key)
        setTerminal(null)
      },
      close: () => {
        setTabs((all) => all.filter((entry) => fileKey(entry) !== key))
        if (activeKey === key) {
          setActiveKey(null)
          focusAfterChange.current = 'tree'
        }
      },
      render: () => <div className={css.body}>{environmentContent(file)}</div>,
    })
  }
  const listed = list.data?.terminals ?? []
  const terminals =
    terminal && !listed.some((item) => item.id === terminal.id) ? [...listed, terminal] : listed
  for (const [index, item] of terminals.entries()) {
    const name = item.title ?? t('pty.title') + ' ' + (index + 1)
    views.push({
      id: 'terminal:' + item.id,
      name,
      title: <TerminalTitle title={name} rename={(next) => void editTerminal(item, next)} />,
      select: () => selectTerminal(item),
      close: () => void editTerminal(item),
      render: () => <div className={css.body}>{environmentContent(undefined, item)}</div>,
    })
  }
  const selection =
    (taskActive && taskTab && 'task:' + taskTab.id) ||
    (employeeActive && employeeTab && 'employee:' + employeeTab.id) ||
    (businessActive && businessTab && 'business:' + businessTab.team) ||
    (overviewActive && 'overview') ||
    (terminal && 'terminal:' + terminal.id) ||
    (activeKey && 'file:' + activeKey) ||
    'tree'
  const dock = useFileDock(views, selection, visible)
  useLayoutEffect(() => {
    // The tab host must clear inert before a queued keyboard request can focus the tree.
    fileTreeRef(visible && dock.layout.expanded ? treeTab.current : null)
    restoreBusinessFocus()
    return () => fileTreeRef(null)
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
    const tab = [
      ...(sidebar.current?.querySelectorAll<HTMLElement>('[role=tab][aria-selected=true]') ?? []),
    ].find(
      (element) =>
        element.querySelector<HTMLElement>('[data-workbench-dock-content]')?.dataset
          .workbenchDockContent === (request === 'tree' ? 'tree' : selection),
    )
    if (tab) {
      focusAfterChange.current = null
      tab.focus()
    }
  }, [dock.layout, selection, overviewActive, visible])
  if (!visible && !opened) return null
  const sizing = width ? { flexBasis: width } : undefined
  return [
    <aside
      key="surface"
      ref={sidebar}
      className={css.panel}
      aria-label={t('workingFile.panel')}
      data-environment-files
      data-file-panel-collapsed={!visible || undefined}
      data-file-panel-fullscreen={(visible && fullscreen) || undefined}
      style={sizing}
    >
      <div
        className={css.sizer}
        role="separator"
        aria-label={t('workingFile.panel')}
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
              name: dock.content.get(tab.contentId)?.name ?? t('workingFile.newPane'),
            }),
          tabNameFor: (tab) => dock.content.get(tab.contentId)?.name ?? t('workingFile.newPane'),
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
          tabList: t('workingFile.panel'),
        }}
        seed={() => (
          <div className={css.guide}>
            <button
              type="button"
              onClick={() => {
                selectTree()
                const tree = Object.values(dock.layout.tabs).find((tab) => tab.contentId === 'tree')
                if (tree) dock.controller.focusTab(tree.id)
              }}
            >
              {treeName}
            </button>
            <TerminalGuide
              target={chosen}
              disabled={!launcher.available || launcher.busy}
              launch={(shell) => void launcher.launch(shell)}
            />
          </div>
        )}
        chrome={
          <div className={css.strip}>
            <TerminalGuide
              key={chosen?.id ?? ''}
              target={chosen}
              disabled={!launcher.available || launcher.busy}
              launch={(shell) => void launcher.launch(shell)}
            />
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
            <button type="button" aria-label={t('workingFile.close')} onClick={close}>
              <X size={16} />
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
