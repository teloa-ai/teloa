import { PrivateConversationModeLabel } from '../models/presets/PrivateConversationMode.tsx'
import { ConversationPlanClock, useConversationPlans } from './ConversationPlanCard.tsx'
import { ExecutionTeamEntry } from './agent-team/ExecutionTeamEntry.tsx'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { ConversationOptions } from '../diagnostics/ConversationOptions.tsx'
import type { TeloaFeedbackModel } from '../about/TeloaFeedbackClient.ts'
import { useConversationFeedback } from './use-conversation-feedback.tsx'
import type { DeploymentSession } from '@teloa/protocol'
import { EmployeeAvatar } from '../EmployeeAvatar.tsx'
import { EmployeeConversationHeader } from '../EmployeeConversationHeader.tsx'
import { useConversationPanels } from './inspection/use-conversation-panels.ts'
import { BusinessNavigationContext, businessLink } from '../business/route.ts'
import { ChevronRight } from 'lucide-react'
import { directoryVisit } from './directory/type-navigation.ts'
import { loadWorkbenchPage } from '../load-workbench-page.tsx'
import { OverviewEntry, useOverviewRoom } from './overview/OverviewEntry.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { ConversationPane } from './ConversationPane.tsx'
import type { WorkingFileLocation } from '../artifacts/ReplyWorkingFiles.tsx'
import { useWorkbenchChat } from './chat-client.ts'
import css from '../WorkbenchFrame.module.css'
import { ConversationUsage } from '../models/ConversationUsage.tsx'
import { SideConversations } from '../side-chats/SideConversations.tsx'
import { SideLauncher } from '../side-chats/selection.tsx'
import { useTerminalLauncher } from '../terminals/use-terminal-launcher.ts'
import { useKeyboard, useKeyboardTarget } from '../shortcuts/use-shortcuts.ts'

function messageSearchTerm() {
  return location.hash.startsWith('#conversations?')
    ? new URLSearchParams(location.hash.split('?')[1]).get('query')
    : null
}
const ConversationDirectory = loadWorkbenchPage(async () => ({
  default: (await import('./directory/ConversationDirectory.tsx')).ConversationDirectory,
}))
const WorkHome = loadWorkbenchPage(async () => ({
  default: (await import('../work/WorkHome.tsx')).WorkHome,
}))
const FilePanels = lazy(() => import('../files/FilePanels.tsx'))
const DesktopOpenAction = lazy(async () => ({
  default: (await import('../files/open-in-app/DesktopOpenAction.tsx')).DesktopOpenAction,
}))
export default function SignedInConversation({
  headerActions,
  feedbackDrafts,
  headerTitle,
  filesOpen,
  focusDirectory,
  directoryFocused,
  closeDirectory,
  openFiles,
  closeFiles,
  newConversation,
  owner,
  home,
  onEngaged,
  onSessionLost,
  initialDraft,
  attentionCount,
}: {
  headerActions: HTMLElement | null
  feedbackDrafts: Map<string, TeloaFeedbackModel>
  headerTitle: HTMLElement | null
  filesOpen: boolean
  focusDirectory: boolean
  directoryFocused: () => void
  closeDirectory: () => void
  openFiles: () => void
  closeFiles: () => void
  newConversation: () => void
  owner: Extract<DeploymentSession, { status: 'signed-in' }>
  home: boolean
  onEngaged: () => void
  onSessionLost: () => void
  initialDraft: string
  attentionCount: number | undefined
}) {
  const { t } = useI18n()
  const [query, setQuery] = useState(() => messageSearchTerm() ?? '')
  const [locationRevision, locationChanged] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    const restore = () => {
      const term = messageSearchTerm()
      if (term !== null) setQuery(term)
      locationChanged()
    }
    window.addEventListener('hashchange', restore)
    return () => window.removeEventListener('hashchange', restore)
  }, [])
  const chat = useWorkbenchChat(owner, onSessionLost, home)
  const feedback = useConversationFeedback(feedbackDrafts, chat.id)
  const columns = useRef<HTMLDivElement>(null)
  const room = useOverviewRoom(columns, filesOpen, chat.id)
  const panels = useConversationPanels(chat.id, filesOpen && !home, room, openFiles, closeFiles)
  const [openedFilesFor, setOpenedFilesFor] = useState<string>()
  useEffect(() => {
    if (filesOpen && !panels.leavingObject && chat.place.data) setOpenedFilesFor(chat.id)
  }, [filesOpen, panels.leavingObject, chat.id, Boolean(chat.place.data)])
  const panePlace =
    !panels.leavingObject && (filesOpen || openedFilesFor === chat.id) ? chat.place.data : undefined
  const currentPlace = chat.changingPlace ? undefined : chat.place.data
  const desktopEnvironment = currentPlace?.environments.find(
    (environment) =>
      environment.id === currentPlace.environmentId &&
      environment.online &&
      environment.available &&
      environment.profile?.kind === 'computer',
  )
  const workPanel = panels.current
  const chooseFiles = panels.showFiles
  const openOverview = panels.showOverview
  const overviewActive = workPanel?.selected === 'overview'
  const [topic, topicChanged] = useState<string>()
  const employeeTrigger = useRef<HTMLButtonElement>(null)
  const returnToEmployee = useRef(false)
  const [requestedFile, setRequestedFile] = useState<
    (WorkingFileLocation & { conversation: string }) | null
  >(null)
  useEffect(() => setRequestedFile(null), [chat.id])
  const relatedPlans = useConversationPlans(
    home ? undefined : chat.id,
    owner.sessionId,
    chat.planRevision,
  )
  const actor = chat.place.data?.employee
  const employeeTab = actor && workPanel?.employee === actor.id ? actor : undefined
  const employeeActive = !!employeeTab && workPanel?.selected === 'employee'
  const businessActive = workPanel?.selected === 'business'
  const businessOpener = useRef<HTMLElement | null>(null)
  const returnToBusiness = useRef(false)
  const visibleTarget = {
    conversation: home ? undefined : chat.id,
    business: businessActive ? workPanel.business?.location : undefined,
  }
  const displayedTarget = useRef(visibleTarget)
  displayedTarget.current = visibleTarget
  const sourceTeam = actor && chat.place.data?.teams.find((team) => team.id === actor.teamId)
  function openBusiness(href: string, trigger?: HTMLElement) {
    if (
      !chat.id ||
      chat.id !== displayedTarget.current.conversation ||
      (businessActive && displayedTarget.current.business !== visibleTarget.business)
    )
      return
    const team = new URLSearchParams(href.replace(/^#business\?/, '')).get('team')
    if (!team) {
      location.hash = href
      return
    }
    if (!businessActive)
      businessOpener.current =
        trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    panels.showBusiness({ team, location: href })
  }
  function closeBusiness() {
    returnToBusiness.current = businessActive
    panels.closeBusiness()
  }
  function restoreBusinessFocus() {
    if (!returnToBusiness.current || businessActive) return
    const opener = businessOpener.current
    // The selected tab's body becomes interactive on the next dock layout commit.
    const inert = opener?.isConnected && opener.closest('[inert]')
    if (filesOpen && inert) return
    returnToBusiness.current = false
    if (opener?.isConnected && !inert) opener.focus()
    else employeeTrigger.current?.focus()
  }
  useLayoutEffect(restoreBusinessFocus, [businessActive, filesOpen])
  function closeEmployee() {
    returnToEmployee.current = employeeActive
    panels.closeEmployee()
  }
  useLayoutEffect(() => {
    if (returnToEmployee.current && !employeeActive) {
      returnToEmployee.current = false
      employeeTrigger.current?.focus()
    }
  }, [employeeActive])
  const [kind, setKind] = useState<'assistant' | 'employee'>(() =>
    directoryVisit(owner.sessionId)?.type === 'employee' ? 'employee' : 'assistant',
  )
  useEffect(() => {
    if (!chat.place.data) return
    const visit = directoryVisit(owner.sessionId)
    setKind(
      visit && visit.conversation === chat.id && visit.type !== 'group'
        ? visit.type
        : actor
          ? 'employee'
          : 'assistant',
    )
  }, [chat.id, owner.sessionId, actor?.id, Boolean(chat.place.data)])
  const launcher = useTerminalLauncher(
    owner.sessionId,
    chat.id,
    chat.changingPlace ? undefined : chat.place.data,
  )
  const keyboard = useKeyboard()
  const fileTreeButton = useRef<HTMLElement | null>(null)
  const focusTreeFor = useRef<string>()
  const attachFileTree = useCallback(
    (button: HTMLElement | null) => {
      fileTreeButton.current = button
      if (button && chat.id && focusTreeFor.current === chat.id) {
        focusTreeFor.current = undefined
        button.click()
        button.focus()
      }
    },
    [chat.id],
  )
  useKeyboardTarget(keyboard, 'workspace.files', () =>
    !home && chat.id && chat.place.data
      ? () => {
          const button = fileTreeButton.current
          if (button) {
            button.click()
            button.focus()
          } else {
            focusTreeFor.current = chat.id
            openFiles()
          }
        }
      : undefined,
  )
  useKeyboardTarget(keyboard, 'terminal.new', () =>
    !home && launcher.available && !launcher.busy
      ? () => {
          chooseFiles()
          openFiles()
          void launcher.launch()
        }
      : undefined,
  )
  const seed = useRef(initialDraft)
  useEffect(() => {
    if (!chat.id || !seed.current) return
    if (!chat.draft) chat.setDraft(seed.current)
    seed.current = ''
  }, [chat.id])
  function openConversation(id: string, message?: string) {
    chat.select(id, false)
    onEngaged()
    const target = new URLSearchParams({ conversation: id })
    if (message) target.set('message', message)
    if (location.hash !== '#' + target) location.hash = target.toString()
    else if (message) locationChanged()
  }
  const main = (
    <SideConversations
      key={owner.sessionId + ':' + chat.generation}
      session={owner.sessionId}
      parent={chat.id}
      access={
        chat.place.data?.environments
          .filter((e) => e.available)
          .map((e) => e.id)
          .join(',') ?? ''
      }
    >
      <div
        className={css.columns}
        ref={columns}
        data-authenticated-conversation
        onClick={(event) => {
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            event.altKey
          )
            return
          const link =
            event.target instanceof Element
              ? event.target.closest<HTMLAnchorElement>('a[href^="#business?"]')
              : null
          if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self'))
            return
          if (
            !link.matches('[data-record-reference]') &&
            !link.closest(
              '[data-conversation-business-tab],[data-conversation-employee-tab],[data-conversation-task-tab]',
            )
          )
            return
          event.preventDefault()
          openBusiness(link.hash, link)
        }}
      >
        {!home &&
          headerTitle &&
          createPortal(
            <EmployeeConversationHeader
              name={actor?.name ?? 'Teloa'}
              avatar={
                <EmployeeAvatar
                  assistant={!actor}
                  avatarKey={actor?.avatarKey ?? undefined}
                  size="md"
                />
              }
              topic={
                actor?.projectTitle ??
                topic ??
                (actor ? t('conversationDirectory.employeeTitle', { name: actor.name }) : undefined)
              }
              {...(actor && {
                profileRef: employeeTrigger,
                profileOpen: employeeActive,
                viewProfile: () =>
                  employeeActive ? closeEmployee() : panels.showEmployee(actor.id),
              })}
            />,
            headerTitle,
          )}
        {!home &&
          chat.id &&
          headerActions &&
          createPortal(
            <>
              {desktopEnvironment && currentPlace?.directory && (
                <Suspense fallback={null}>
                  <DesktopOpenAction
                    environment={desktopEnvironment.id}
                    session={owner.sessionId}
                    path={currentPlace.directory}
                    kind="directory"
                  />
                </Suspense>
              )}
              {chat.modeState &&
                (chat.modeState.locked || chat.messages.length > 0) &&
                (chat.modeState.mode === 'creator' ||
                  chat.place.data?.environments.some(
                    (env) => env.id === chat.place.data?.environmentId && env.supportsCreator,
                  )) && <PrivateConversationModeLabel mode={chat.modeState.mode} />}
              <ConversationPlanClock key={'plans:' + chat.id} plans={relatedPlans.plans} />
              <ExecutionTeamEntry
                key={'team:' + chat.id}
                conversation={chat.id}
                execution={chat.latestExecution}
                leadName={actor?.name ?? t('workspaceModel.assistant')}
                revision={chat.teamRevision}
                focusMain={
                  chat.archived
                    ? undefined
                    : () =>
                        columns.current
                          ?.querySelector<HTMLElement>(
                            '[data-conversation-region="composer"] [data-composer-input]',
                          )
                          ?.focus()
                }
              />
              <OverviewEntry room={room} active={overviewActive} open={openOverview} />
              <ConversationOptions
                key={chat.id}
                id={chat.id}
                revision={chat.fileRevision}
                openFeedback={feedback.open}
                {...(chat.place.data && !actor ? { create: newConversation } : {})}
              />
            </>,
            headerActions,
          )}
        {!home && (
          <aside
            className={css.directory}
            data-conversation-directory
            aria-label={t('frame.directoryAria')}
          >
            <Suspense fallback={<span role="status">{t('navigation.reading')}</span>}>
              <ConversationDirectory
                close={closeDirectory}
                kind={kind}
                setKind={setKind}
                actor={actor}
                topicChanged={topicChanged}
                session={owner.sessionId}
                query={query}
                search={setQuery}
                selected={chat.id}
                open={openConversation}
                create={newConversation}
                revision={chat.directoryRevision}
                focus={focusDirectory}
                onFocus={directoryFocused}
              >
                {chat.id && (
                  <ConversationUsage
                    key={chat.id}
                    id={chat.id}
                    owner={owner}
                    onSessionRefresh={onSessionLost}
                  />
                )}
                <SideLauncher />
              </ConversationDirectory>
            </Suspense>
          </aside>
        )}
        <div className={css.main} data-conversation-main>
          {!home && sourceTeam && (
            <div className={css.objectContext}>
              <button
                type="button"
                className={css.contextSource}
                title={t('frame.context.sourceAria')}
                onClick={(event) =>
                  openBusiness(
                    businessLink(new URLSearchParams(), { team: sourceTeam.id }),
                    event.currentTarget,
                  )
                }
              >
                {sourceTeam.name} <ChevronRight size={12} aria-hidden />
              </button>
            </div>
          )}
          <div className={css.nativeConversation}>
            <ConversationPane
              chat={chat}
              openWorkingFile={(file) => {
                if (!chat.id) return
                setRequestedFile({ ...file, conversation: chat.id })
                chooseFiles()
                openFiles()
              }}
              planCards={relatedPlans}
              openFeedback={feedback.open}
              locationRevision={locationRevision}
              home={home}
              openConversation={openConversation}
              briefing={
                home && (
                  <Suspense fallback={<span role="status">{t('navigation.reading')}</span>}>
                    <WorkHome
                      owner={owner}
                      current={chat.id}
                      attentionCount={attentionCount}
                      onSessionRefresh={onSessionLost}
                      openConversation={openConversation}
                    />
                  </Suspense>
                )
              }
            />
          </div>
        </div>
        {chat.id && panePlace && (
          <Suspense fallback={null}>
            <FilePanels
              key={chat.id}
              visible={filesOpen}
              fileTreeRef={attachFileTree}
              conversation={chat.id}
              place={panePlace}
              changingPlace={chat.changingPlace}
              launcher={launcher}
              requestedFile={requestedFile?.conversation === chat.id ? requestedFile : null}
              fileOpened={() => setRequestedFile(null)}
              overviewTab={!!workPanel?.overview && room}
              overviewActive={overviewActive}
              showOverview={openOverview}
              taskTab={room ? workPanel?.task : undefined}
              taskActive={room && workPanel?.selected === 'task'}
              showTask={panels.showTask}
              closeTask={panels.closeTask}
              employeeTab={employeeTab}
              employeeActive={employeeActive}
              showEmployee={panels.showEmployee}
              closeEmployee={closeEmployee}
              owner={owner}
              onSessionRefresh={onSessionLost}
              businessTab={workPanel?.business}
              businessActive={businessActive}
              showBusiness={openBusiness}
              closeBusiness={closeBusiness}
              restoreBusinessFocus={restoreBusinessFocus}
              showFiles={chooseFiles}
              workRevision={chat.workRevision + chat.fileRevision}
              close={() => {
                returnToEmployee.current = employeeActive
                returnToBusiness.current = businessActive
                closeFiles()
                document
                  .querySelector<HTMLButtonElement>('[data-environment-panel-toggle]')
                  ?.focus()
              }}
            />
          </Suspense>
        )}
      </div>
      {feedback.dialog}
    </SideConversations>
  )
  return (
    <BusinessNavigationContext.Provider value={{ follow: openBusiness }}>
      {main}
    </BusinessNavigationContext.Provider>
  )
}
