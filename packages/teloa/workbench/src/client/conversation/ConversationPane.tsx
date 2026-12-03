import { conversationMentions } from '@teloa/protocol'
import {
  Compass,
  Download,
  History,
  ListChecks,
  Minimize2,
  Share2,
  ShieldCheck,
} from 'lucide-react'
import type { MenuRow } from './commands/use-reference-rows.ts'
import { PrivateCommandDialog, type PrivateSheet } from './commands/PrivateCommandDialog.tsx'
import { ReferenceChip } from './references/ReferenceChip.tsx'
import { ConversationRail } from './insights/ConversationRail.tsx'
import insightCss from './insights/insights.module.css'
import { PrivateConversationMode } from '../models/presets/PrivateConversationMode.tsx'
import { presetCopy } from '../models/presets/private-presets.ts'
import { recordReferenceParts } from '@teloa/protocol'
import { RecordChip } from './references/RecordChip.tsx'
import { RecordPreparation, selectedRecord } from './references/RecordPreparation.tsx'
import { ConversationPlanCard, type useConversationPlans } from './ConversationPlanCard.tsx'
import { ConversationResourceRecovery } from './recovery/ConversationResourceRecovery.tsx'
import { useDialogueTaskCards, DialogueTaskCardView } from './DialogueTaskCards.tsx'
import { DialogueProjectCard, useDialogueProjectCards } from './DialogueProjectCards.tsx'
import { TurnOutcome, useTurnOutcomes } from './TurnOutcome.tsx'
import { ListPlus, UserRoundPlus } from 'lucide-react'
import { ContinueFromMessage } from './continuation/ContinueFromMessage.tsx'
import { ChatToolGroup } from './tool-activity/ChatToolGroup.tsx'
import { useConversationTools } from './tool-activity/use-conversation-tools.ts'
import { HomeWorkRequestsDock } from './HomeWorkRequestsDock.tsx'
import { useDialogueMaterialSources } from './DialogueMaterialSources.tsx'
import { useMessageMaterial } from '../library/MessageMaterial.tsx'
import { KnowledgeSaveReceiptCard } from '../library/KnowledgeSaveReceiptCard.tsx'
import { useSavedMessageMaterials } from '../library/saved-message-materials.ts'
import { useProjectCreation } from './ProjectCreation.tsx'
import { EmployeeGrantProposal } from './EmployeeGrantProposal.tsx'
import { DialogueConnections } from './DialogueConnections.tsx'
import { EmployeeForward } from './EmployeeForward.tsx'
import { useBusinessRead } from '../business/read.tsx'
import { Fragment, Suspense, lazy, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import type { ConversationPlace, ProjectMember, VisibleMessage } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { DialogueAssignment } from './DialogueAssignment.tsx'
import { ConversationWelcome } from '../ConversationWelcome.tsx'
import { PromptRejectionToast } from './PromptRejectionToast.tsx'
import { HomeSubmissionNotice } from './HomeSubmissionNotice.tsx'
import { BindingStatus } from './BindingStatus.tsx'
import { useComposerInspection } from './inspection/ComposerInspection.tsx'
import { Composer } from './Composer.tsx'
import { AssistantVoiceMessage } from '../voice/AssistantVoiceMessage.tsx'
import { QuoteRegion } from '../side-chats/selection.tsx'
import { WorkApproval } from './approval/WorkApproval.tsx'
import { ApprovalParameters } from './approval/ApprovalParameters.tsx'
import { OperationOutcome } from './approval/OperationOutcome.tsx'
import { ConversationFiles } from '../artifacts/ConversationFiles.tsx'
import { ReplyFiles, useReplyFiles } from '../artifacts/ReplyFiles.tsx'
import { useTurnReviews } from '../files/change-review/use-turn-reviews.ts'
import { ReplyWorkingFiles, type WorkingFileLocation } from '../artifacts/ReplyWorkingFiles.tsx'
import { ExecutionTeamEntry } from './agent-team/ExecutionTeamEntry.tsx'
import { ReplyDraft } from '../resource-drafts/ReplyDraft.tsx'
import { mayContainDefinition } from '../resource-drafts/excerpt.ts'
import { SavedReplyDraftCard, useReplyDraftCards } from '../resource-drafts/ReplyDraftCards.tsx'
import {
  EmployeeMaterialEditCard,
  useDialogueMaterialEdits,
} from '../library/DialogueMaterialEdits.tsx'
import { HomeComposerContext } from './HomeComposerContext.tsx'
import { Button } from './primitives/Button.tsx'
import {
  AttachmentPicker,
  DraftAttachments,
  MessageAttachments,
} from './attachments/AttachmentViews.tsx'
import { MessageIconActions } from './MessageIconActions.tsx'
import { MessageFeedbackActions } from './MessageFeedbackActions.tsx'
import { ReplyUsage } from './ReplyUsage.tsx'
import { useConversationCopy } from './use-conversation-copy.ts'
import { Tooltip } from './primitives/Tooltip.tsx'
import { formatMessageClock } from './message-clock.ts'
import { useCalendarDay } from './use-calendar-day.ts'
import { useStopShortcut } from './use-stop-shortcut.ts'
import { loadWorkbenchPage } from '../load-workbench-page.tsx'
import { markdownLabels } from './markdown-labels.ts'
import type { useWorkbenchChat } from './chat-client.ts'
import shell from '../HomeNativeConversation.module.css'
import css from './ConversationRoot.module.css'
import flow from './ChatView.module.css'
import message from './MessageItem.module.css'
import assistant from './AssistantMarkdown.module.css'
import './design-platform.css'

const MarkdownText = loadWorkbenchPage(async () => ({
  default: (await import('./primitives/markdown/MarkdownText.tsx')).MarkdownText,
}))

function renderMentions(text: string) {
  const nodes: ReactNode[] = []
  let start = 0
  for (const item of conversationMentions(text)) {
    nodes.push(
      text.slice(start, item.start),
      <ReferenceChip key={item.start} label={item.title} appearance="session" invalid={false} />,
    )
    start = item.start + item.text.length
  }
  nodes.push(text.slice(start))
  return nodes
}

function Row({
  id,
  role,
  text,
  streaming = false,
  time,
  actions,
  usage,
  children,
  attachments,
}: {
  id: string
  role: VisibleMessage['role']
  text: string
  streaming?: boolean
  time?: { label: string; dateTime: string }
  actions?: ReactNode
  usage?: VisibleMessage['turnUsage']
  children?: ReactNode
  attachments?: VisibleMessage['attachments']
}) {
  const { locale } = useI18n()
  return (
    <div
      className={flow.flowItem}
      data-message-id={id}
      tabIndex={-1}
      data-chat-group-part={role === 'user' ? 'trigger' : 'response'}
    >
      {role === 'user' ? (
        <div className={message.userRow}>
          <div className={message.userStack}>
            {attachments?.length ? <MessageAttachments files={attachments} /> : null}
            <div className={message.bubble} data-message-body>
              {recordReferenceParts(text).map((part, index) =>
                part.reference ? (
                  <RecordChip key={index} reference={part.reference} open />
                ) : (
                  renderMentions(part.text)
                ),
              )}
            </div>
            {time !== undefined && (
              <MessageIconActions extraActions={actions} text={text} time={time} />
            )}
          </div>
        </div>
      ) : (
        <div className={assistant.root} data-streaming={streaming || undefined}>
          <div className={assistant.body} data-message-body>
            <Suspense fallback={text}>
              <MarkdownText
                text={text}
                streaming={streaming}
                labels={markdownLabels[locale.startsWith('zh') ? 'zh' : 'en']}
              />
            </Suspense>
          </div>
          {children}
          {time !== undefined && (
            <MessageIconActions
              extraActions={actions}
              info={usage && <ReplyUsage usage={usage} />}
              text={text}
              time={time}
              className={assistant.actions}
            />
          )}
        </div>
      )}
    </div>
  )
}
const ConversationInsights = lazy(() => import('./insights/ConversationInsights.tsx'))
const conversationViews = ['chat', 'trajectory', 'stats'] as const
type ConversationView = (typeof conversationViews)[number]
const TurnReview = lazy(() => import('../files/change-review/TurnReview.tsx'))

export function ConversationPane({
  chat,
  planCards,
  locationRevision,
  home,
  briefing,
  openConversation,
  openFeedback,
  openWorkingFile,
}: {
  locationRevision: number
  planCards: ReturnType<typeof useConversationPlans>
  chat: ReturnType<typeof useWorkbenchChat>
  home: boolean
  briefing: ReactNode
  openConversation: (id: string) => void
  openFeedback?: ((trigger: HTMLElement) => void) | undefined
  openWorkingFile: (file: WorkingFileLocation) => void
}) {
  const { locale, t } = useI18n()
  const record = !home && chat.id ? selectedRecord(chat.id) : undefined
  const day = useCalendarDay()
  const latestUserMessage = home
    ? chat.homeHistory?.failedInput
    : chat.messages.filter((item) => item.role === 'user').at(-1)
  const previews = chat.preview.filter((item) => !chat.messages.some((m) => m.id === item.id))
  const messageMaterial = useMessageMaterial('conversation', chat.id ?? null, chat.owner.sessionId)
  const sources = useDialogueMaterialSources(
    !home && chat.place.data?.employee ? chat.id : undefined,
    chat.messages,
    chat.historyReady,
    chat.owner.sessionId,
    chat.workRevision,
  )
  const assistantConversation = chat.place.data?.fixed === false
  const ownerScope = chat.owner.sessionId + ':' + chat.owner.workspace.id
  const branch = useConversationCopy(ownerScope)
  const [branchMessage, setBranchMessage] = useState<string>()
  async function branchFrom(conversation: string, messageId: string) {
    const originalRoute = location.hash
    setBranchMessage(messageId)
    const copy = await branch.copy(conversation, messageId)
    if (copy && location.hash === originalRoute) openConversation(copy.conversationId)
  }
  const inspection = useComposerInspection(
    assistantConversation ? chat.id : undefined,
    chat.workRevision,
    !home && chat.historyReady
      ? [
          chat.latestExecution,
          chat.state,
          chat.messages.at(-1)?.id,
          chat.state === 'running' ? chat.turnOutcomeRevision : '',
        ].join('/')
      : undefined,
    ownerScope,
  )
  const [commandSheet, setCommandSheet] = useState<{ scope: string; kind: PrivateSheet }>()
  const commandScope = ownerScope + '/' + chat.id + '/' + (chat.place.data?.revision ?? '')
  const commandsAvailable = chat.place.data?.environments.find(
    (e) => e.id === chat.place.data?.environmentId,
  )?.composerCommands
  const commandRows: MenuRow[] | undefined = assistantConversation
    ? (
        [
          ['goal', Compass, 'composerCommands.add'],
          ['plan', ListChecks, 'composerCommands.add'],
          ['compact', Minimize2, 'composerCommands.commands'],
          ['permission', ShieldCheck, 'composerCommands.commands'],
          ['export', Download, 'composerCommands.commands'],
          ['rewind', History, 'composerCommands.commands'],
        ] as const
      ).map(([name, icon, group]) => ({
        name,
        alias: name,
        group: t(group),
        label: t(`trigger.${name}`),
        icon,
        description: t(`trigger.${name}Hint`),
        disabled: (name === 'goal' || name === 'plan' || name === 'compact') && !commandsAvailable,
        run: () => {
          if (name === 'compact') {
            void submit('/compact')
            return
          }
          if (name === 'goal' || name === 'plan') {
            const draft = chat.draft.startsWith('/') ? '' : chat.draft
            chat.setDraft('/' + name + ' ' + draft)
          } else setCommandSheet({ scope: commandScope, kind: name })
        },
      }))
    : undefined
  const showViews = !home && assistantConversation && !!chat.id
  const [selection, setSelection] = useState<{ key: string; view: ConversationView }>()
  const viewKey = ownerScope + '/' + chat.id
  const view = showViews && selection?.key === viewKey ? selection.view : 'chat'
  const [mobileRailHost, setMobileRailHost] = useState<HTMLDivElement | null>(null)
  const savedScroll = useRef<{ key: string; top: number; following: boolean }>()
  const turnReviews = useTurnReviews(
    !home && assistantConversation ? chat.id : undefined,
    ownerScope,
    chat.place.data?.environments
      .filter((env) => env.online)
      .map((env) => env.nodeId)
      .sort()
      .join('/') ?? '',
    chat.messages,
    chat.latestExecution,
    chat.state === 'completed',
    chat.workRevision + chat.turnOutcomeRevision,
  )
  const employees = useBusinessRead<{ employees: ProjectMember[] }>(
    assistantConversation ? '/api/projects/participants' : null,
    chat.workRevision,
    true,
  )
  const [forwarding, setForwarding] = useState<{ conversation: string; message: VisibleMessage }>()
  const [saveAttempt, retrySaves] = useState(0)
  const savedMaterials = useSavedMessageMaterials(
    !home && assistantConversation ? chat.id : undefined,
    chat.messages,
    chat.owner.sessionId,
    chat.workRevision + saveAttempt,
  )
  const projectCreation = useProjectCreation(
    !home && assistantConversation ? chat.id : undefined,
    chat.messages,
    chat.owner.sessionId,
    chat.workRevision,
    !chat.archived,
  )
  const materialEdits = useDialogueMaterialEdits(
    home ? undefined : chat.id,
    chat.place.data?.employee,
    chat.messages,
    chat.owner.sessionId,
    chat.workRevision,
  )
  const draftCards = useReplyDraftCards(
    !home && assistantConversation ? chat.id : undefined,
    chat.messages,
    chat.owner.sessionId,
    chat.workRevision,
  )
  const projectReceipts = useDialogueProjectCards(
    home ? undefined : chat.id,
    chat.place.data?.employee,
    chat.messages,
    chat.owner.sessionId,
    chat.workRevision,
  )
  const toolCalls = useConversationTools(
    home ? undefined : chat.id,
    chat.messages,
    chat.owner.sessionId,
    chat.latestExecution,
    chat.toolRevision,
    !!chat.place.data?.employee?.projectId,
  )
  const turnOutcomes = useTurnOutcomes(
    home ? undefined : chat.id,
    chat.messages,
    chat.latestExecution,
    chat.owner.sessionId,
    chat.turnOutcomeRevision,
  )
  const taskCards = useDialogueTaskCards(
    assistantConversation || (!home && (chat.place.data || chat.place.failure === 'temporary'))
      ? chat.id
      : undefined,
    chat.messages,
    chat.owner.sessionId,
    chat.workRevision,
    assistantConversation,
  )
  const replyFiles = useReplyFiles(
    !home ? chat.id : undefined,
    chat.messages,
    chat.owner.sessionId,
    chat.fileRevision,
  )
  const [assigning, setAssigning] = useState<{
    conversation: string
    message: VisibleMessage
    place: ConversationPlace
  }>()
  const hasStoredMessages = home ? chat.homeHistory?.hasMessages : chat.messages.length > 0
  const hasMessages = hasStoredMessages || chat.preview.length > 0
  const hero = view === 'chat' && (home || (chat.historyReady && !hasMessages))
  const phase = hero
    ? 'hero'
    : hasMessages || chat.historyReady || chat.error || chat.draft
      ? 'active'
      : 'settling'
  const homeVisit = useRef(0)
  useLayoutEffect(() => {
    return () => {
      homeVisit.current++
    }
  }, [home])
  async function submit(text: string, grantId?: string) {
    const id = chat.id
    const local = /^\/(permission|export|rewind)$/u.exec(text.trim())?.[1]
    if (!grantId && assistantConversation && local) {
      chat.setDraft('')
      setCommandSheet({ scope: commandScope, kind: local as PrivateSheet })
      return
    }
    if (
      !grantId &&
      assistantConversation &&
      (text.trim() === '/model' || text.trim() === '/context')
    ) {
      chat.setDraft('')
      if (text.trim() === '/model') inspection.openModel?.()
      else inspection.openContext?.()
      return
    }
    if (!grantId && text.trim() === '/file') {
      if (filePicker.current && chat.fileDraft.ready && !chat.sending) {
        chat.setDraft('')
        filePicker.current.click()
      }
      return
    }
    if (!grantId && text.trim() === '/feedback') {
      const editor = homeRoot.current?.querySelector<HTMLElement>('[data-composer-input]')
      if (openFeedback && editor) {
        openFeedback(editor)
        chat.setDraft('')
      }
      return
    }
    if (
      !grantId &&
      assistantConversation &&
      !home &&
      chat.historyReady &&
      messageMaterial.fromCommand(text, chat.messages, previews.length === 0)
    ) {
      chat.setDraft('')
      return
    }
    const visit = homeVisit.current
    if ((await chat.send(text, grantId)) && id && home && visit === homeVisit.current)
      openConversation(id)
  }
  const [preferredGrant, setPreferredGrant] = useState('')
  const grants = chat.grants.filter((g) => g.environmentId === chat.place.data?.environmentId)
  const grant = grants.find((g) => g.id === preferredGrant) ?? grants[0]
  const approval = chat.work.find(
    (work) =>
      work.approval === 'pending' &&
      work.state === 'waiting-approval' &&
      Date.parse(work.expiresAt) > Date.now(),
  )
  const scroller = useRef<HTMLDivElement>(null)
  const homeRoot = useRef<HTMLElement>(null)
  const filePicker = useRef<HTMLInputElement>(null)
  const shortcutTarget =
    (home || !approval) &&
    !chat.archived &&
    !chat.stopTarget?.requested &&
    chat.stopping !== chat.stopTarget?.executionId
      ? chat.stopTarget?.executionId
      : undefined
  useStopShortcut(homeRoot, chat.id, shortcutTarget, (id) => void chat.stop(id))
  useLayoutEffect(() => {
    const root = homeRoot.current
    const region = root?.querySelector<HTMLElement>('[data-teloa-home-input]')
    const stack = root?.querySelector<HTMLElement>('[data-composer-stack]')
    if (!home || !root || !region || !stack) return
    // The original home leaves a 40 px gap after the last usable input control at every font size.
    const measure = () =>
      root.style.setProperty(
        '--teloa-home-hero-trim',
        Math.max(
          0,
          region.getBoundingClientRect().bottom -
            stack.getBoundingClientRect().bottom +
            parseFloat(getComputedStyle(stack).paddingBottom) -
            40,
        ) + 'px',
      )
    const observer = new ResizeObserver(measure)
    observer.observe(region)
    observer.observe(stack)
    measure()
    return () => observer.disconnect()
  }, [home])
  const nearEnd = useRef(true)
  const selectView = (next: ConversationView) => {
    if (next === view) return
    if (view === 'chat' && scroller.current)
      savedScroll.current = {
        key: viewKey,
        top: scroller.current.scrollTop,
        following: nearEnd.current,
      }
    setSelection({ key: viewKey, view: next })
  }
  useLayoutEffect(() => {
    if (view !== 'chat' || !scroller.current || savedScroll.current?.key !== viewKey) return
    const saved = savedScroll.current
    scroller.current.scrollTop = saved.following ? scroller.current.scrollHeight : saved.top
    nearEnd.current = saved.following
    savedScroll.current = undefined
  }, [viewKey, view])
  useLayoutEffect(() => {
    const el = scroller.current
    const messages = el?.querySelector('[role="log"]')
    const seat = el?.querySelector('[data-composer-seat]')
    if (!el || !messages || !seat) return
    // Drafts, wrapped action rows and the viewport can resize without a new message.
    let frame = 0
    const observer = new ResizeObserver(() => {
      if (!nearEnd.current || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (nearEnd.current && el.scrollHeight - el.clientHeight - el.scrollTop > 1) {
          el.scrollTop = el.scrollHeight
        }
      })
    })
    observer.observe(el)
    observer.observe(messages)
    observer.observe(seat)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [viewKey, view, hero])
  const located = useRef<{ message: string; revision: number }>()
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || home) return
    const route = new URLSearchParams(location.hash.slice(1)),
      match = route.get('message')
    if (
      match &&
      route.get('conversation') === chat.id &&
      /^[a-f0-9-]{36}$/i.test(match) &&
      (located.current?.message !== match || located.current.revision !== locationRevision)
    ) {
      if (view !== 'chat') {
        if (chat.messages.some((message) => message.id === match))
          setSelection({ key: viewKey, view: 'chat' })
        return
      }
      const row = el.querySelector<HTMLElement>('[data-message-id="' + match + '"]')
      if (row) {
        located.current = { message: match, revision: locationRevision }
        nearEnd.current = false
        row.focus({ preventScroll: true })
        row.scrollIntoView({ block: 'center' })
        return
      }
    }
    if (view === 'chat' && nearEnd.current) el.scrollTop = el.scrollHeight
  }, [home, chat.id, chat.messages, chat.preview, locationRevision, view, viewKey])
  const unavailableEmployee = chat.place.data?.employee?.available === false
  const presetText = presetCopy(locale)
  const rejection = chat.promptRejection
  const problems: Record<string, string> = {
    assistant_mode_changed: presetText('modeChanged'),
    assistant_mode_locked: presetText('modeLocked'),
    node_creator_capability_required: t('place.upgrade'),
    node_attachment_capability_required: t('place.upgrade'),
    node_turn_review_capability_required: t('place.upgrade'),
    application_connection_not_authorized: t('error.conflict'),
    turn_review_context_unavailable: t('place.upgrade'),
    record_conversation_team_changed: t('place.changed'),
    record_version_missing: t('business.records.reference.unavailable'),
    node_composer_commands_required: t('place.upgrade'),
    composer_command_attachments: t('trigger.separateFiles'),
    private_reference_unavailable: t('trigger.sessionsUnavailable'),
    too_many_conversation_references: t('trigger.sessionLimit'),
    too_many_record_references: t('business.records.reference.limit'),
    invalid_assistant_message: t('place.messageRejected'),
    task_draft_source_changed: t('task.draft.sourceChanged'),
    message_receipt_unconfirmed: t('place.messageUnconfirmed'),
    conversation_not_found: t('conversationManagement.unavailable'),
    employee_unavailable: t('employeeDialogue.unavailable'),
    employee_not_project_member: t('employeeDialogue.unavailable'),
    project_required_context_too_large: t('project.rules.tooLarge'),
    project_archived: t('employeeDialogue.unavailable'),
    node_employee_dialogue_capability_required: t('place.upgrade'),
    context_revision_changed: t('place.changed'),
    node_workspace_capability_required: t('place.upgrade'),
    environment_profile_pending: t('place.profilePending'),
    directory_unavailable: t('place.unavailable'),
    continuation_source_changed: t('conversationContinuation.sourceChanged'),
    node_continuation_capability_required: t('conversationContinuation.updateNode'),
    message_attachments_unavailable: t('conversationStatus.attachmentDeliveryFailed'),
    node_model_capability_required: t('workspaceModel.upgradeNode'),
    team_mcp_action_node_required: t('mcp.action.updateNode'),
    model_credential_unavailable: t('workspaceModel.checkDeviceKey'),
    model_configuration_error: t('workspaceModel.configurationError'),
    model_auth_rejected: t('workspaceModel.authRejected'),
    model_endpoint_not_found: t('workspaceModel.endpointNotFound'),
    model_request_rejected: t('workspaceModel.requestRejected'),
    model_rate_limited: t('workspaceModel.rateLimited'),
    model_output_limit: t('conversationStatus.outputLimit'),
    model_service_unavailable: t('workspaceModel.retryable'),
    model_result_unconfirmed: t('workspaceModel.unconfirmed'),
    execution_model_unavailable: t('workspaceModel.checkPrimary'),
    environment_unavailable: t('conversationStatus.environmentUnavailable'),
    node_offline: t('conversationStatus.environmentOffline'),
    failed: t('conversationStatus.executionFailed'),
    cancelled: t('conversationStatus.executionCancelled'),
    'needs-review': t('conversationStatus.executionNeedsReview'),
  }
  const requestError = chat.error || (unavailableEmployee ? 'employee_unavailable' : '')
  const requestNotice = requestError
    ? (problems[requestError] ?? t('conversationStatus.checkRequest'))
    : undefined
  const executionNotice =
    chat.state === 'needs-review'
      ? problems['needs-review']
      : (problems[chat.executionReason ?? ''] ?? problems[chat.state])
  const notices = [
    ...new Set([executionNotice, requestNotice].filter((notice) => notice !== undefined)),
  ]
  return (
    <section
      ref={homeRoot}
      className={hero && home ? shell.home : shell.conversation}
      data-teloa-home={home || undefined}
    >
      <div
        className={hero && home ? shell.homeConversation : shell.body}
        data-teloa-home-input={(hero && home) || undefined}
      >
        <div className={css.root} data-phase={phase}>
          {showViews && (
            <div className={insightCss.tabBar}>
              <div role="tablist" aria-label={t('insights.views')} className={insightCss.tabs}>
                {conversationViews.map((tab, index) => (
                  <button
                    type="button"
                    key={tab}
                    role="tab"
                    id={'tab-' + chat.id + '-' + tab}
                    aria-selected={view === tab}
                    tabIndex={view === tab ? 0 : -1}
                    aria-controls={'conversation-panel-' + chat.id}
                    onClick={() => selectView(tab)}
                    onKeyDown={(event) => {
                      const offset =
                        event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
                      if (!offset && event.key !== 'Home' && event.key !== 'End') return
                      event.preventDefault()
                      const next =
                        conversationViews[
                          event.key === 'Home'
                            ? 0
                            : event.key === 'End'
                              ? 2
                              : (index + offset + 3) % 3
                        ]!
                      selectView(next)
                      document.getElementById('tab-' + chat.id + '-' + next)?.focus()
                    }}
                  >
                    {t(
                      tab === 'chat'
                        ? 'insights.chat'
                        : tab === 'stats'
                          ? 'insights.statistics'
                          : 'insights.trajectory',
                    )}
                  </button>
                ))}
              </div>
              <div ref={setMobileRailHost} />
            </div>
          )}
          <div
            className={css.body}
            role={showViews ? 'tabpanel' : undefined}
            id={showViews ? 'conversation-panel-' + chat.id : undefined}
            aria-labelledby={showViews ? 'tab-' + chat.id + '-' + view : undefined}
            data-conversation-content=""
            data-conversation-session={chat.id}
            data-conversation-region="chat"
            data-content-phase={phase}
          >
            <div
              className={clsx(css.scrollBody, view !== 'chat' && insightCss.inspectionScroll)}
              data-conversation-scroll=""
              ref={scroller}
              onScroll={(e) => {
                const el = e.currentTarget
                if (view === 'chat')
                  nearEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
              }}
            >
              {view !== 'chat' && chat.id && (
                <div className={insightCss.content} data-view={view}>
                  <Suspense fallback={<p role="status">{t('navigation.reading')}</p>}>
                    <ConversationInsights
                      key={viewKey}
                      conversation={chat.id}
                      view={view}
                      revision={
                        chat.turnOutcomeRevision +
                        chat.messages.length +
                        chat.toolRevision.history +
                        chat.toolRevision.latest
                      }
                      messages={chat.messages}
                    />
                  </Suspense>
                </div>
              )}
              {!home && !hero && view === 'chat' && (
                <ConversationRail
                  key={viewKey}
                  messages={chat.messages}
                  scroll={scroller}
                  mobileHost={showViews ? mobileRailHost : null}
                />
              )}
              {!hero && view === 'chat' && (
                <div className={css.viewArea}>
                  <div className={flow.root}>
                    <div className={flow.column} role="log" aria-live="off">
                      {chat.messages.map((item) => {
                        const turnReview = turnReviews.get(item.id)
                        const outcome = turnOutcomes.byMessage.get(item.id)
                        const continued = outcome?.continuation
                        const toolRange = toolCalls.forMessage(item)
                        const work =
                          item.role === 'user'
                            ? chat.work.find((w) => w.executionId === item.executionId)
                            : undefined
                        return (
                          <Fragment key={item.id}>
                            <QuoteRegion
                              compact
                              origin={{ kind: 'message', messageId: item.id }}
                              text={item.body}
                              actions={
                                <>
                                  {messageMaterial.action(item.id, item.body, undefined, true)}
                                  {assistantConversation &&
                                  chat.id &&
                                  (item.body.trim() || item.attachments?.length) ? (
                                    <button
                                      type="button"
                                      title={t('employeeForward.open')}
                                      onClick={() =>
                                        setForwarding({ conversation: chat.id!, message: item })
                                      }
                                    >
                                      <UserRoundPlus size={15} aria-hidden="true" />
                                      <span>{t('employeeForward.open')}</span>
                                    </button>
                                  ) : null}
                                  {!chat.archived &&
                                    chat.place.data &&
                                    (chat.place.data.canAssignFromMessage ??
                                      !!chat.place.data.employee) &&
                                    chat.id && (
                                      <button
                                        type="button"
                                        title={t('home.action.newTask')}
                                        onClick={() =>
                                          setAssigning({
                                            conversation: chat.id!,
                                            message: item,
                                            place: chat.place.data!,
                                          })
                                        }
                                      >
                                        <ListPlus size={15} aria-hidden="true" />
                                        <span>{t('home.action.newTask')}</span>
                                      </button>
                                    )}
                                </>
                              }
                            >
                              {(actions) => (
                                <Row
                                  actions={
                                    <>
                                      {item.role === 'assistant' && openFeedback && (
                                        <MessageFeedbackActions open={openFeedback} />
                                      )}
                                      {item.role === 'assistant' &&
                                        assistantConversation &&
                                        chat.id && (
                                          <Tooltip label={t('reply.branch')} side="bottom" portal>
                                            <button
                                              type="button"
                                              aria-label={t('reply.branch')}
                                              disabled={branch.busy}
                                              onClick={() => void branchFrom(chat.id!, item.id)}
                                            >
                                              <Share2 aria-hidden="true" />
                                            </button>
                                          </Tooltip>
                                        )}
                                      {actions}
                                    </>
                                  }
                                  usage={item.turnUsage}
                                  attachments={item.attachments}
                                  id={item.id}
                                  role={item.role}
                                  text={item.body}
                                  time={{
                                    label: formatMessageClock(item.createdAt, day, locale),
                                    dateTime: item.createdAt,
                                  }}
                                >
                                  {branch.error && branchMessage === item.id && (
                                    <p role="alert">{t('reply.branchFailed')}</p>
                                  )}
                                  {turnReview && (
                                    <Suspense>
                                      <TurnReview
                                        source={turnReview}
                                        environment={item.workingFiles?.environmentId}
                                        openWorkingFile={openWorkingFile}
                                      />
                                    </Suspense>
                                  )}
                                </Row>
                              )}
                            </QuoteRegion>
                            {savedMaterials.byMessage?.get(item.id)?.map((edition) => (
                              <KnowledgeSaveReceiptCard
                                key={edition.documentId}
                                edition={edition}
                              />
                            ))}
                            {projectCreation.card(item)}
                            {assistantConversation && chat.id && (
                              <EmployeeGrantProposal
                                conversation={chat.id}
                                message={item}
                                session={chat.owner.sessionId}
                                writable={!chat.archived}
                              />
                            )}
                            {chat.id &&
                              item.executionId &&
                              [...(toolRange.groups?.get(item.id)?.values() ?? [])].map(
                                (calls, index, groups) => (
                                  <ChatToolGroup
                                    key={calls[0]!.group}
                                    calls={calls}
                                    conversation={chat.id!}
                                    message={item.id}
                                    execution={item.executionId!}
                                    privateAssistant={assistantConversation}
                                    materialEdits={materialEdits.byExecution?.get(
                                      item.executionId!,
                                    )}
                                    materialEditsCurrent={materialEdits.current}
                                    projectCards={projectReceipts.byExecution?.get(
                                      item.executionId!,
                                    )}
                                    projectReceiptsCurrent={projectReceipts.current}
                                    retryProjectReceipt={() => {
                                      projectReceipts.retry()
                                      toolRange.retry()
                                    }}
                                    revision={chat.workRevision}
                                    current={toolRange.current}
                                    active={
                                      index === groups.length - 1 &&
                                      item.executionId === chat.latestExecution &&
                                      ['queued', 'accepted', 'running'].includes(chat.state)
                                    }
                                  />
                                ),
                              )}
                            {!home &&
                              outcome &&
                              outcome.executionId === item.executionId &&
                              outcome.executionId !== chat.latestExecution && (
                                <TurnOutcome outcome={outcome} labels={problems} />
                              )}
                            {continued && (
                              <div role="status" data-continued-execution={continued.executionId}>
                                {t('conversationContinuation.record')} ·{' '}
                                {problems[continued.state] ??
                                  t(
                                    continued.state === 'completed'
                                      ? 'status.completed'
                                      : 'status.running',
                                  )}
                                {continued.reason ? ' · ' + problems[continued.reason] : ''}
                                {continued.state === 'completed' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      scroller.current
                                        ?.querySelector<HTMLElement>(
                                          '[data-message-id="' + continued.replyMessageId + '"]',
                                        )
                                        ?.focus()
                                    }
                                  >
                                    {t('conversationContinuation.result')}
                                  </button>
                                )}
                              </div>
                            )}
                            {item.hasExecutionTeam &&
                              chat.id &&
                              item.executionId &&
                              item.executionId !== chat.latestExecution && (
                                <ExecutionTeamEntry
                                  historical
                                  conversation={chat.id}
                                  execution={item.executionId}
                                  revision={chat.teamRevision}
                                  leadName={
                                    chat.place.data?.employee?.name ?? t('workspaceModel.assistant')
                                  }
                                  focusMain={
                                    chat.archived
                                      ? undefined
                                      : () =>
                                          homeRoot.current
                                            ?.querySelector<HTMLElement>('[data-composer-input]')
                                            ?.focus()
                                  }
                                />
                              )}
                            {item.workingFiles && (
                              <ReplyWorkingFiles message={item} open={openWorkingFile} />
                            )}
                            {replyFiles.byMessage.has(item.id) && (
                              <ReplyFiles
                                message={item}
                                files={replyFiles.byMessage.get(item.id)!}
                              />
                            )}
                            {item.role === 'assistant' &&
                              draftCards.byMessage
                                ?.get(item.id)
                                ?.map((card) => (
                                  <SavedReplyDraftCard
                                    key={card.id + ':' + card.revision}
                                    card={card}
                                    message={item}
                                  />
                                ))}
                            {item.role === 'assistant' &&
                              materialEdits.byMessage
                                ?.get(item.id)
                                ?.map((card) => (
                                  <EmployeeMaterialEditCard
                                    key={card.documentId + ':' + card.version}
                                    card={card}
                                    current={materialEdits.current}
                                    revision={chat.workRevision}
                                  />
                                ))}
                            {planCards.byMessage.get(item.id)?.map((plan) => (
                              <ConversationPlanCard
                                key={plan.id}
                                plan={plan}
                                revision={chat.workRevision}
                                conversation={chat.id}
                                session={chat.owner.sessionId}
                                manageable={
                                  !chat.archived && chat.place.data?.teamId === plan.teamId
                                }
                              />
                            ))}
                            {taskCards.byMessage.get(item.id)?.map((card) => (
                              <DialogueTaskCardView key={card.id} card={card} />
                            ))}
                            {[...(projectReceipts.byMessage?.get(item.id)?.values() ?? [])].map(
                              (card) => (
                                <DialogueProjectCard key={card.kind + ':' + card.id} card={card} />
                              ),
                            )}
                            {item.role === 'assistant' && sources.links(item.id)}
                            {item.role === 'assistant' &&
                              chat.id &&
                              !chat.place.data?.fixed &&
                              mayContainDefinition(item.body) && (
                                <ReplyDraft
                                  conversation={chat.id}
                                  message={item.id}
                                  text={item.body}
                                  scope={chat.owner.sessionId + ':' + chat.owner.workspace.id}
                                  team={chat.place.data?.teamId ?? null}
                                />
                              )}
                            {work && (
                              <details data-work-operation={work.operationId}>
                                <summary>
                                  {t('delegate.history')} · {work.title}
                                </summary>
                                <p>
                                  {work.tool.action} · {work.tool.target} · {work.tool.account}
                                </p>
                                <OperationOutcome record={work} />
                                <ApprovalParameters record={work} />
                              </details>
                            )}
                          </Fragment>
                        )
                      })}
                      {previews.map((item) => (
                        <Row
                          key={item.id}
                          id={item.id}
                          role="assistant"
                          text={item.text}
                          streaming
                        />
                      ))}
                      {chat.id && (
                        <ConversationFiles
                          key={chat.id}
                          conversation={chat.id}
                          revision={chat.fileRevision + chat.messages.length}
                        />
                      )}
                      {sources.listFailed && (
                        <p role="alert">
                          {t('retrieval.citation.sources')} · {t('business.records.readError')}{' '}
                          <button type="button" onClick={sources.retry}>
                            {t('common.retry')}
                          </button>
                        </p>
                      )}
                      {materialEdits.failed && (
                        <p role="alert">
                          {t('material.teamEdition')} · {t('business.records.readError')}{' '}
                          <button type="button" onClick={materialEdits.retry}>
                            {t('common.retry')}
                          </button>
                        </p>
                      )}
                      {savedMaterials.failed && (
                        <p role="alert">
                          {t('material.message.receipt')} · {t('business.records.readError')}{' '}
                          <button type="button" onClick={() => retrySaves((n) => n + 1)}>
                            {t('common.retry')}
                          </button>
                        </p>
                      )}
                      {projectCreation.failed && (
                        <p role="alert">
                          {t('project.create')} · {t('business.records.readError')}{' '}
                          <button type="button" onClick={projectCreation.retry}>
                            {t('common.retry')}
                          </button>
                        </p>
                      )}
                      {draftCards.failed && (
                        <p role="alert">
                          {t('resourceDraft.reviewedVersion')} · {t('business.records.readError')}{' '}
                          <button type="button" onClick={draftCards.retry}>
                            {t('common.retry')}
                          </button>
                        </p>
                      )}
                      {projectReceipts.failed && (
                        <p role="alert">
                          {t('navigation.projects')} · {t('business.records.readError')}{' '}
                          <button type="button" onClick={projectReceipts.retry}>
                            {t('common.retry')}
                          </button>
                        </p>
                      )}
                      {planCards.failed && (
                        <p role="alert" data-plan-cards-error>
                          {t('attention.source.plan')} · {t('business.records.readError')}{' '}
                          <button type="button" onClick={planCards.retry}>
                            {t('common.retry')}
                          </button>
                        </p>
                      )}
                      {chat.place.data?.fixed === true && taskCards.failed && (
                        <p role="alert" data-employee-task-cards-error>
                          {t('conversationStatus.workReadError')}{' '}
                          <button type="button" onClick={taskCards.refresh}>
                            {t('common.retry')}
                          </button>
                        </p>
                      )}
                      {turnOutcomes.failed && (
                        <p role="alert" data-turn-outcomes-error>
                          {t('business.section.execution')} · {t('business.records.readError')}{' '}
                          <button type="button" onClick={turnOutcomes.retry}>
                            {t('common.retry')}
                          </button>
                        </p>
                      )}
                      {toolCalls.failed && (
                        <p role="alert" data-tool-activity-error>
                          {t('business.section.execution')} · {t('business.records.readError')}{' '}
                          <button type="button" onClick={toolCalls.retry}>
                            {t('common.retry')}
                          </button>
                        </p>
                      )}
                      {replyFiles.failed && (
                        <p role="alert" data-reply-files-error>
                          {t('producedFiles.aria')} · {t('business.records.readError')}{' '}
                          <button type="button" onClick={replyFiles.retry}>
                            {t('common.retry')}
                          </button>
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}
              <div
                className={css.composerSeat}
                data-composer-seat=""
                data-conversation-region="composer"
              >
                <div
                  className={clsx(css.composerStack, hero && css.composerHero)}
                  data-composer-stack=""
                >
                  {hero && <ConversationWelcome />}
                  {chat.id && assistantConversation && (
                    <HomeWorkRequestsDock
                      key={'work:' + chat.owner.sessionId + ':' + chat.id}
                      session={chat.owner.sessionId}
                      {...taskCards}
                    />
                  )}
                  <HomeSubmissionNotice chat={chat} />
                  {chat.id &&
                    chat.historyReady &&
                    hasStoredMessages &&
                    (!home || assistantConversation) && (
                      <ConversationResourceRecovery
                        key={'resources:' + chat.owner.sessionId + ':' + chat.id}
                        chat={chat}
                        conversation={chat.id}
                      />
                    )}
                  {rejection && (
                    <PromptRejectionToast
                      key={rejection.serial}
                      text={problems[rejection.reason] ?? t('place.messageRejected')}
                      anchor={homeRoot.current?.querySelector('[data-composer-card]') ?? null}
                      onDone={() => chat.dismissPromptRejection(rejection.serial)}
                    />
                  )}
                  {notices.length > 0 && (
                    <div role="status" className={shell.notice}>
                      {notices.map((notice) => (
                        <div key={notice}>{notice}</div>
                      ))}
                    </div>
                  )}
                  {record && (
                    <RecordPreparation
                      key={chat.id + ':' + record.factId}
                      chat={chat}
                      reference={record}
                    />
                  )}
                  {!openFeedback && chat.draft.trim() === '/feedback' && (
                    <p className={shell.notice} role="status">
                      {t('feedback.notEnabled')}
                    </p>
                  )}
                  {chat.id && !chat.place.data && !chat.archived && (home || !approval) && (
                    <BindingStatus failure={chat.bindingFailure} retry={chat.retryBinding} />
                  )}
                  {!home && chat.id && chat.place.data?.employee && !chat.archived && !approval && (
                    <DialogueConnections
                      key={'connections:' + chat.id}
                      conversation={chat.id}
                      revision={chat.workRevision}
                      selected={chat.applicationConnections}
                      change={chat.setApplicationConnections}
                      disabled={chat.sending || chat.hasPendingMessage()}
                    />
                  )}
                  {chat.archived ? (
                    <>
                      <p className={shell.notice} role="status">
                        {t('workDirectory.management.archived')}{' '}
                        {t('workDirectory.archive.noRestore')}
                      </p>
                      <div className={shell.notice}>{inspection.footer}</div>
                    </>
                  ) : !home && approval ? (
                    <WorkApproval
                      key={approval.approvalId}
                      record={approval}
                      decide={chat.decide}
                    />
                  ) : (
                    <Composer
                      key={chat.id}
                      enabled={
                        !!chat.id &&
                        chat.fileDraft.ready &&
                        !chat.sending &&
                        !chat.choosingMode &&
                        !chat.changingPlace &&
                        !!chat.place.data &&
                        (!chat.place.data.fixed || Boolean(chat.place.data.employee?.available))
                      }
                      hero={hero}
                      openFile={() => filePicker.current?.click()}
                      referenceScope={
                        assistantConversation && chat.id && chat.place.data
                          ? { conversation: chat.id, place: chat.place.data }
                          : undefined
                      }
                      privateCommands={commandRows}
                      openFeedback={openFeedback}
                      mentionEmployees={
                        assistantConversation ? employees.data?.employees : undefined
                      }
                      openMaterialCommand={
                        !home && assistantConversation && chat.messages.length
                          ? () => messageMaterial.fromCommand('/save-material', chat.messages)
                          : undefined
                      }
                      stopAction={
                        chat.stopTarget && {
                          executionId: chat.stopTarget.executionId,
                          requested: chat.stopTarget.requested,
                          busy: chat.stopping === chat.stopTarget.executionId,
                          invoke: () => void chat.stop(chat.stopTarget!.executionId),
                        }
                      }
                      continuation={
                        chat.id &&
                        assistantConversation &&
                        latestUserMessage?.executionId &&
                        latestUserMessage.executionId === chat.latestExecution &&
                        chat.state === 'failed' && (
                          <ContinueFromMessage
                            key={chat.id + ':' + chat.generation + ':' + latestUserMessage.id}
                            conversation={chat.id}
                            message={latestUserMessage.id}
                            execution={latestUserMessage.executionId}
                            revision={chat.place.data?.revision ?? 0}
                            facts={{
                              ready:
                                chat.historyReady &&
                                !!chat.place.data?.environments.some(
                                  (environment) =>
                                    environment.id === chat.place.data?.environmentId &&
                                    environment.online,
                                ),
                              running: chat.sending,
                              pending: chat.hasPendingMessage(),
                              blocked: chat.archived || chat.updatingPlace,
                            }}
                          />
                        )
                      }
                      hasFiles={!!chat.fileDraft.files.length}
                      onPasteFiles={(files) => {
                        void chat.addFiles(files)
                      }}
                      attachments={<DraftAttachments chat={chat} />}
                      suggestion={
                        !home && (chat.state === 'completed' || !chat.state)
                          ? chat.suggestion
                          : undefined
                      }
                      text={chat.draft}
                      change={chat.setDraft}
                      footer={inspection.footer}
                      openModel={inspection.openModel}
                      openContext={inspection.openContext}
                      trailing={
                        <>
                          {inspection.modelControl}
                          {chat.id &&
                            chat.place.data &&
                            !chat.place.data.fixed &&
                            !chat.changingPlace && (
                              <AssistantVoiceMessage
                                key={chat.id + ':' + chat.place.data.revision}
                                compact
                                scope={chat.owner.sessionId + ':' + chat.owner.workspace.id}
                                conversation={chat.id}
                              />
                            )}
                        </>
                      }
                      tools={
                        <>
                          <AttachmentPicker chat={chat} input={filePicker} />
                          {chat.id && chat.place.data && (
                            <HomeComposerContext
                              key={chat.id}
                              owner={chat.owner}
                              conversation={chat.id}
                              place={chat.place.data}
                              request={chat.placeRequest}
                              changing={chat.updatingPlace}
                            />
                          )}
                          {chat.id && !hasMessages && chat.modeState && chat.place.data && (
                            <PrivateConversationMode
                              key={'mode:' + chat.id}
                              state={chat.modeState}
                              available={chat.place.data.environments.some(
                                (env) =>
                                  env.id === chat.place.data?.environmentId && env.supportsCreator,
                              )}
                              busy={chat.choosingMode || chat.sending || chat.changingPlace}
                              select={chat.chooseMode}
                            />
                          )}
                          {grant && (
                            <>
                              {grants.length > 1 && (
                                <select
                                  data-teloa-select="inline"
                                  aria-label={t('conversationStatus.taskTarget')}
                                  value={grant.id}
                                  onChange={(event) => setPreferredGrant(event.target.value)}
                                >
                                  {grants.map((choice) => (
                                    <option key={choice.id} value={choice.id}>
                                      {choice.tool} · {choice.target} · {choice.account}
                                    </option>
                                  ))}
                                </select>
                              )}
                              <Button
                                variant="ghost"
                                disabled={
                                  !chat.draft.trim() ||
                                  chat.sending ||
                                  !!chat.fileDraft.files.length
                                }
                                onClick={() => void submit(chat.draft, grant.id)}
                              >
                                {t('home.action.newTask')}
                              </Button>
                            </>
                          )}
                        </>
                      }
                      submit={(text) => {
                        void submit(text)
                      }}
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      {inspection.dialog}
      {commandSheet?.scope === commandScope &&
        assistantConversation &&
        chat.place.data &&
        chat.id && (
          <PrivateCommandDialog
            key={commandScope + commandSheet.kind}
            kind={commandSheet.kind}
            conversation={chat.id}
            ownerScope={ownerScope}
            place={chat.place.data}
            request={chat.placeRequest}
            busy={chat.updatingPlace}
            messages={chat.messages}
            close={() => setCommandSheet(undefined)}
            openConversation={openConversation}
          />
        )}
      {messageMaterial.drawer}
      {projectCreation.drawer}
      {assistantConversation && forwarding && forwarding.conversation === chat.id && (
        <EmployeeForward
          key={chat.id + ':' + forwarding.message.id}
          conversation={chat.id}
          anchor={forwarding.message}
          messages={chat.messages}
          people={employees.data?.employees}
          session={chat.owner.sessionId}
          close={() => setForwarding(undefined)}
        />
      )}
      {sources.drawer}
      {assigning && assigning.conversation === chat.id && (
        <DialogueAssignment
          key={assigning.message.id}
          conversation={assigning.conversation}
          message={assigning.message}
          place={assigning.place}
          session={chat.owner.sessionId + ':' + chat.owner.workspace.id}
          revision={chat.workRevision}
          close={() => setAssigning(undefined)}
        />
      )}
      {briefing}
    </section>
  )
}
