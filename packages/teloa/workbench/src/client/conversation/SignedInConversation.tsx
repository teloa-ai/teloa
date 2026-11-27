import { PrivateConversationModeLabel } from '../models/presets/PrivateConversationMode.tsx'
import { ConversationPlanClock, useConversationPlans } from './ConversationPlanCard.tsx'
import { ExecutionTeamEntry } from './agent-team/ExecutionTeamEntry.tsx'
import { lazy, Suspense, useEffect, useReducer, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ConversationOptions } from '../diagnostics/ConversationOptions.tsx'
import type { TeloaFeedbackModel } from '../about/TeloaFeedbackClient.ts'
import { useConversationFeedback } from './use-conversation-feedback.tsx'
import type { ConversationOverviewTask, DeploymentSession, DialogueEmployee } from '@teloa/protocol'
import { directoryVisit } from './directory/type-navigation.ts'
import { ConversationDirectory } from './directory/ConversationDirectory.tsx'
import { OverviewEntry, useOverviewRoom } from './overview/OverviewEntry.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { ConversationPane } from './ConversationPane.tsx'
import type { WorkingFileLocation } from '../artifacts/ReplyWorkingFiles.tsx'
import { useWorkbenchChat } from './chat-client.ts'
import css from '../WorkbenchFrame.module.css'
import { ConversationUsage } from '../models/ConversationUsage.tsx'
import { WorkHome } from '../work/WorkHome.tsx'
import { SideConversations } from '../side-chats/SideConversations.tsx'
import { SideLauncher } from '../side-chats/selection.tsx'
import { useTerminalLauncher } from '../terminals/use-terminal-launcher.ts'
import { useKeyboard, useKeyboardTarget } from '../shortcuts/use-shortcuts.ts'

function messageSearchTerm() {
  return location.hash.startsWith('#conversations?')
    ? new URLSearchParams(location.hash.split('?')[1]).get('query')
    : null
}
const FilePanels = lazy(() => import('../files/FilePanels.tsx'))
export default function SignedInConversation({
  headerActions,
  feedbackDrafts,
  employeeChanged,
  topicChanged,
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
  employeeChanged: (employee: DialogueEmployee | undefined) => void
  topicChanged: (topic: string | undefined) => void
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
  const [overview, setOverview] = useState<{
    conversation: string
    selected: 'overview' | 'task' | 'files'
    task?: Pick<ConversationOverviewTask, 'id' | 'teamId'>
  } | null>(null)
  const [requestedFile, setRequestedFile] = useState<
    (WorkingFileLocation & { conversation: string }) | null
  >(null)
  useEffect(() => setRequestedFile(null), [chat.id])
  const overviewTab = !home && !!overview && overview.conversation === chat.id
  const workPanel = filesOpen && overviewTab ? overview : null
  const overviewActive = workPanel?.selected === 'overview'
  function chooseFiles() {
    setOverview((current) =>
      current && current.selected !== 'files' ? { ...current, selected: 'files' } : current,
    )
  }
  function openOverview() {
    if (!chat.id || !room) return
    const conversation = chat.id
    setOverview((current) => ({
      ...(current?.conversation === conversation ? current : {}),
      conversation,
      selected: 'overview',
    }))
    openFiles()
  }
  function openTaskTab({ id, teamId }: Pick<ConversationOverviewTask, 'id' | 'teamId'>) {
    if (chat.id && room)
      setOverview({ conversation: chat.id, selected: 'task', task: { id, teamId } })
  }
  function closeTaskTab() {
    setOverview(
      (current) =>
        current && {
          conversation: current.conversation,
          selected: current.selected === 'task' ? 'overview' : current.selected,
        },
    )
  }
  useEffect(() => {
    if (!filesOpen || home || (overview && overview.conversation !== chat.id)) setOverview(null)
  }, [filesOpen, home, chat.id, overview])
  useEffect(() => {
    if ((overviewActive || workPanel?.selected === 'task') && !room) {
      setOverview(null)
      closeFiles()
      document.querySelector<HTMLButtonElement>('[data-environment-panel-toggle]')?.focus()
    }
  }, [overviewActive, workPanel?.selected, room, closeFiles])
  const relatedPlans = useConversationPlans(
    home ? undefined : chat.id,
    owner.sessionId,
    chat.workRevision,
  )
  const actor = chat.place.data?.employee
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
  useEffect(() => {
    employeeChanged(actor)
    return () => employeeChanged(undefined)
  }, [actor?.id, actor?.name, actor?.projectTitle, employeeChanged])
  const launcher = useTerminalLauncher(
    owner.sessionId,
    chat.id,
    chat.changingPlace ? undefined : chat.place.data,
  )
  useKeyboardTarget(useKeyboard(), 'terminal.new', () =>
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
  return (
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
      <div className={css.columns} ref={columns} data-authenticated-conversation>
        {!home &&
          chat.id &&
          headerActions &&
          createPortal(
            <>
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
          </aside>
        )}
        <div className={css.main} data-conversation-main>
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
                  <WorkHome
                    owner={owner}
                    current={chat.id}
                    attentionCount={attentionCount}
                    onSessionRefresh={onSessionLost}
                    openConversation={openConversation}
                  />
                )
              }
            />
          </div>
        </div>
        {filesOpen && chat.id && chat.place.data && (
          <Suspense fallback={null}>
            <FilePanels
              key={chat.id}
              conversation={chat.id}
              place={chat.place.data}
              changingPlace={chat.changingPlace}
              launcher={launcher}
              requestedFile={requestedFile?.conversation === chat.id ? requestedFile : null}
              fileOpened={() => setRequestedFile(null)}
              overviewTab={overviewTab && room}
              overviewActive={overviewActive}
              showOverview={openOverview}
              taskTab={room ? workPanel?.task : undefined}
              taskActive={room && workPanel?.selected === 'task'}
              showTask={openTaskTab}
              closeTask={closeTaskTab}
              session={owner.sessionId}
              showFiles={chooseFiles}
              workRevision={chat.workRevision + chat.fileRevision}
              close={closeFiles}
            />
          </Suspense>
        )}
      </div>
      {feedback.dialog}
    </SideConversations>
  )
}
