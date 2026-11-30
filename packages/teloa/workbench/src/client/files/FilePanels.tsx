import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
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
import { ConversationObjectTab } from './ConversationObjectTab.tsx'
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
  showOverview,
  showFiles,
  workRevision,
}: {
  visible: boolean
  fileTreeRef: (button: HTMLButtonElement | null) => void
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
  const [replyFileOpenCount, setReplyFileOpenCount] = useState(0)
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
  const active = tabs.find((tab) => fileKey(tab) === activeKey)
  const changeDisplay = useCallback(
    (patch: Partial<FileDisplay>) => {
      setTabs((all) =>
        all.map((tab) =>
          fileKey(tab) === activeKey ? { ...tab, display: { ...tab.display, ...patch } } : tab,
        ),
      )
    },
    [activeKey],
  )
  const readingWork = overviewActive || taskActive || employeeActive || businessActive
  const businessTitle =
    businessTab && place.teams.find((team) => team.id === businessTab.team)?.name
  const session = owner.sessionId
  const task = useTaskInspection(conversation, taskTab, workRevision)
  const sidebar = useRef<HTMLElement>(null)
  const tabList = useRef<HTMLDivElement>(null)
  const fileContent = useRef<HTMLDivElement>(null)
  const taskTrigger = useRef<HTMLButtonElement | null>(null)
  const focusAfterChange = useRef<'tab' | 'return' | null>(null)
  useLayoutEffect(() => {
    const request = focusAfterChange.current
    if (!request) return
    focusAfterChange.current = null
    const trigger = taskTrigger.current
    if (
      request === 'return' &&
      overviewActive &&
      trigger?.isConnected &&
      trigger.getClientRects().length
    ) {
      trigger.focus()
    } else {
      tabList.current?.querySelector<HTMLButtonElement>('[role=tab][aria-selected=true]')?.focus()
    }
  }, [taskTab?.id, taskActive, overviewActive])
  const [visitedFiles, setVisitedFiles] = useState(!readingWork)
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
      visible && renderFiles ? path : null,
      revision,
      true,
    )
  const chosen = place.environments.find((e) => e.id === place.environmentId)
  const oldEnvironment = terminal?.environmentId ?? active?.environment
  const origin = oldEnvironment ? place.environments.find((e) => e.id === oldEnvironment) : chosen
  function focusedRightTab() {
    const panel = sidebar.current
    const focused = panel?.ownerDocument.activeElement
    const strip = tabList.current
    if (!panel || !focused || !strip) return
    if (strip.contains(focused)) {
      const tab = focused.closest<HTMLButtonElement>('[role=tab]')
      if (tab) return tab
      if (focused.hasAttribute('data-right-tab-close'))
        return focused.parentElement?.querySelector<HTMLButtonElement>('[role=tab]') ?? undefined
      return
    }
    if (panel.querySelector(':scope > [role=tabpanel]:not([hidden])')?.contains(focused))
      return strip.querySelector<HTMLButtonElement>('[role=tab][aria-selected=true]') ?? undefined
  }
  function focusFileTree() {
    tabList.current?.querySelector<HTMLButtonElement>('[data-file-tree-tab]')?.focus()
  }
  const keyboard = useKeyboard()
  useKeyboardTarget(keyboard, 'pane.fullscreen.toggle', () => {
    const button = modeButton.current
    if (button?.getClientRects().length && (focusedRightTab() || document.activeElement === button))
      return () => button.click()
  })
  useKeyboardTarget(keyboard, 'page.refresh', () => {
    if (readingWork || terminal || (!active && changingPlace)) return
    if (focusedRightTab()?.getAttribute('aria-selected') !== 'true') return
    const content = fileContent.current?.querySelector(
      active ? '[data-file-preview]' : '[data-files-body]',
    )
    const reload = content?.querySelector<HTMLButtonElement>(
      '[data-files-reload], [data-file-preview-reload]',
    )
    if (reload) return () => reload.click()
  })
  useKeyboardTarget(keyboard, 'page.close', () => {
    const button = focusedRightTab()?.parentElement?.querySelector<HTMLButtonElement>(
      ':scope > [data-right-tab-close]',
    )
    if (button) return () => button.click()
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
        const focused = focusedRightTab()
        if (
          focused?.getAttribute('aria-selected') === 'true' &&
          focused.nextElementSibling?.getAttribute('data-right-tab-close') === tab.id
        )
          focusFileTree()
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
      display: { viewer: null, wrap: true },
      scroll: { current: 0 },
    }
    const key = fileKey(tab)
    setTabs((before) => {
      const prior = before.find((t) => fileKey(t) === key)
      if (!prior) return [...before, tab]
      if (prior.exactPath === tab.exactPath) return before
      return before.map((t) => (t === prior ? tab : t))
    })
    setActiveKey(key)
  }
  function open(entry: DirectoryEntry) {
    if (chosen && !changingPlace)
      selectFile(
        { environment: chosen.id, path: entry.path, title: entry.name },
        chosen.profile?.name ?? chosen.id,
      )
  }
  useEffect(() => {
    if (!requestedFile) return
    const origin = place.environments.find((e) => e.id === requestedFile.environment)
    selectFile(requestedFile, origin?.profile?.name ?? requestedFile.environment, true)
    setReplyFileOpenCount((count) => count + 1)
    fileOpened()
  }, [requestedFile])
  if (!visible) return null
  const sizing = width ? { flexBasis: width } : undefined
  return [
    <aside
      key="surface"
      ref={sidebar}
      className={css.panel}
      aria-label={t('workingFile.panel')}
      data-environment-files
      data-file-panel-fullscreen={fullscreen || undefined}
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
      <div className={css.strip}>
        <div
          className={css.tabs}
          ref={tabList}
          role="tablist"
          aria-label={t('workingFile.panel')}
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            const buttons = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]'),
            )
            const current = buttons.indexOf(event.target as HTMLButtonElement)
            if (current < 0) return
            event.preventDefault()
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? buttons.length - 1
                  : (current + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) %
                    buttons.length
            buttons[next]?.focus()
            buttons[next]?.click()
          }}
        >
          <button
            ref={fileTreeRef}
            type="button"
            role="tab"
            data-file-tree-tab
            tabIndex={readingWork || active || terminal ? -1 : 0}
            aria-selected={!readingWork && !active && !terminal}
            onClick={() => {
              showFiles()
              setActiveKey(null)
              setTerminal(null)
            }}
          >
            <Files size={15} />
            {t('workingFile.tree')}
          </button>
          {overviewTab && (
            <button
              type="button"
              role="tab"
              aria-selected={overviewActive}
              tabIndex={overviewActive ? 0 : -1}
              onClick={showOverview}
            >
              <ListTree size={15} />
              {t('overview.title')}
            </button>
          )}
          {taskTab && (
            <ConversationObjectTab
              initialTitle={t('sidebarRight.tab.task')}
              title={task.view?.task.title}
              active={taskActive}
              open={() => showTask(taskTab)}
              close={() => {
                focusAfterChange.current = 'return'
                closeTask()
              }}
            />
          )}
          {employeeTab && (
            <ConversationObjectTab
              initialTitle={t('sidebarRight.tab.role')}
              title={employeeTab.name}
              active={employeeActive}
              open={() => showEmployee(employeeTab.id)}
              close={closeEmployee}
            />
          )}
          {businessTab && (
            <ConversationObjectTab
              initialTitle={t('sidebarRight.tab.business')}
              title={businessTitle}
              active={businessActive}
              open={() => showBusiness(businessTab.location)}
              close={closeBusiness}
            />
          )}
          {tabs.map((tab) => (
            <span key={fileKey(tab)} className={css.tab}>
              <button
                type="button"
                role="tab"
                tabIndex={!readingWork && active === tab ? 0 : -1}
                aria-selected={!readingWork && active === tab}
                title={tab.name + ' · ' + tab.path}
                onClick={() => {
                  showFiles()
                  setActiveKey(fileKey(tab))
                  setTerminal(null)
                }}
              >
                <FileText size={14} />
                {tab.title}
              </button>
              <button
                type="button"
                data-right-tab-close
                aria-label={t('workingFile.closeTab', { name: tab.title })}
                onClick={() => {
                  setTabs((all) => all.filter((f) => f !== tab))
                  if (active === tab) {
                    if (!readingWork) focusFileTree()
                    setActiveKey(null)
                  }
                }}
              >
                <X size={12} />
              </button>
            </span>
          ))}
          {list.data?.terminals.map((tab, index) => {
            const title = tab.title ?? t('pty.title') + ' ' + (index + 1)
            return (
              <span key={tab.id} className={css.tab}>
                <TerminalTitle
                  title={title}
                  active={!readingWork && terminal?.id === tab.id}
                  open={() => selectTerminal(tab)}
                  rename={(next) => void editTerminal(tab, next)}
                />
                <button
                  type="button"
                  data-right-tab-close={tab.id}
                  aria-label={t('workingFile.closeTab', { name: title })}
                  onClick={() => void editTerminal(tab)}
                >
                  <X size={12} />
                </button>
              </span>
            )
          })}
        </div>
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
      {overviewTab && (
        <div
          role="tabpanel"
          aria-label={t('overview.title')}
          className={css.body}
          hidden={!overviewActive}
        >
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
      )}
      {taskActive && taskTab && (
        <div
          role="tabpanel"
          aria-label={task.view?.task.title ?? t('sidebarRight.tab.task')}
          className={css.body}
          data-conversation-task-tab={taskTab.id}
        >
          <Suspense fallback={null}>
            <TaskInspection key={taskTab.id} read={task} session={session} />
          </Suspense>
        </div>
      )}
      {employeeTab && (
        <div
          role="tabpanel"
          className={css.body}
          hidden={!employeeActive}
          aria-label={employeeTab.name}
          data-conversation-employee-tab={employeeTab.id}
        >
          <Suspense fallback={null}>
            <EmployeeInspection
              key={employeeTab.id}
              employee={employeeTab}
              session={session}
              revision={workRevision}
            />
          </Suspense>
        </div>
      )}
      {businessActive && businessTab && (
        <div
          role="tabpanel"
          className={css.body}
          aria-label={businessTitle ?? t('sidebarRight.tab.business')}
          data-conversation-business-tab={businessTab.team}
        >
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
      )}
      {renderFiles && (
        <div ref={fileContent} role="tabpanel" className={css.body} hidden={readingWork}>
          {(error || launcher.error || list.error) && (
            <p role="alert">
              {t('pty.unavailable')}{' '}
              <button
                type="button"
                onClick={() => {
                  setError(false)
                  refresh((n) => n + 1)
                }}
              >
                {t('common.retry')}
              </button>
            </p>
          )}
          {chosen?.available && chosen.online && place.directory && (
            <div hidden={!!active || !!terminal || changingPlace} className={css.tree}>
              <FilesBody
                key={chosen.id + ':' + place.directory}
                environment={chosen.id}
                directory={place.directory}
                visible={!readingWork && !active && !terminal && !changingPlace}
                onOpen={open}
              />
            </div>
          )}
          {!active && !terminal && changingPlace ? (
            <p role="status">{t('workingFile.loading')}</p>
          ) : !origin || !origin.available ? (
            <p role="status">{t(active || origin ? 'place.revoked' : 'place.noTarget')}</p>
          ) : !origin.online ? (
            <p role="status">{t('place.offline')}</p>
          ) : terminal ? (
            <Suspense fallback={<p role="status">{t('pty.connecting')}</p>}>
              <TerminalBody
                key={terminal.id}
                tab={terminal}
                name={origin.profile?.name ?? origin.id}
              />
            </Suspense>
          ) : active ? (
            <WorkingFilePreview
              key={fileKey(active) + (active.exactPath ? ':exact:' + replyFileOpenCount : ':tree')}
              file={active}
              changeDisplay={changeDisplay}
            />
          ) : !place.directory ? (
            <p role="status">{t('place.profilePending')}</p>
          ) : null}
        </div>
      )}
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
