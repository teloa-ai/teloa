import { privateToolDetailName } from '@teloa/protocol'
import { ShellToolDetail } from './ShellToolDetail.tsx'
import { EmployeeMaterialEditCard } from '../../library/DialogueMaterialEdits.tsx'
import { Fragment, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import type {
  ConversationToolCall,
  DialogueMaterialEditCard,
  DialogueProjectReceiptCard,
  ToolActivity,
} from '@teloa/protocol'
import { CapabilityReceiptCard, RecordedCapabilityOutput } from './CapabilityReceiptCard.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { DialogueProjectCard } from '../DialogueProjectCards.tsx'
import { StateDot } from '../primitives/StateDot.tsx'
import { TextShimmer } from '../primitives/TextShimmer.tsx'
import {
  IconAgentPresetOutlineRegular,
  IconApiOutlineRegular,
  IconBrowseOutlineRegular,
  IconChevronDownOutlineRegular,
  IconChevronUpOutlineRegular,
  IconCodeOutlineRegular,
  IconEditOutlineRegular,
  IconGlobeOutlineRegular,
  IconInspectOutlineRegular,
  IconPlanOutlineRegular,
  IconQuestionOutlineRegular,
  IconSearchOutlineRegular,
  IconSparkleRegular,
} from '../primitives/icons/index.tsx'
import { activityLabels } from './labels.ts'
import { useProcessScroll } from './use-process-scroll.ts'
import css from './ChatGroupSeat.module.css'
import outputCss from './ToolOutput.module.css'

type Category = ToolActivity['category']
const icons = {
  read: IconBrowseOutlineRegular,
  readImage: IconBrowseOutlineRegular,
  search: IconSearchOutlineRegular,
  write: IconEditOutlineRegular,
  edit: IconEditOutlineRegular,
  commands: IconApiOutlineRegular,
  code: IconCodeOutlineRegular,
  webSearch: IconGlobeOutlineRegular,
  webFetch: IconBrowseOutlineRegular,
  subagents: IconAgentPresetOutlineRegular,
  plan: IconPlanOutlineRegular,
  questions: IconQuestionOutlineRegular,
  tools: IconSparkleRegular,
} satisfies Record<Category, typeof IconSparkleRegular>

/** Same rank and closed-title rule as the original header. Every child needs its own successful result. */
function categories(calls: readonly ToolActivity[]): Category[] {
  if (calls.some((call) => call.state !== 'succeeded')) return ['tools']
  const counts = new Map<Category, number>()
  for (const call of calls) counts.set(call.category, (counts.get(call.category) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1]).map(([category]) => category)
}
const states = {
  started: 'status.running',
  succeeded: 'status.completed',
  failed: 'status.failed',
  unconfirmed: 'status.unknown',
} as const
const dots = {
  started: 'ongoing',
  succeeded: 'done',
  failed: 'error',
  unconfirmed: 'warning',
} as const

function ToolReceipt({
  call,
  kind,
  children,
}: {
  call: number
  kind: 'material' | 'project'
  children: ReactNode
}) {
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const receipt = root.current
    return () => {
      // A refresh can hide the card while leaving its original tool row available.
      if (!receipt?.contains(receipt.ownerDocument.activeElement)) return
      const row = receipt.previousElementSibling
      if (row instanceof HTMLElement && row.dataset.toolCall === String(call))
        row.focus({ preventScroll: true })
    }
  }, [call])
  return (
    <div
      ref={root}
      data-tool-material-edit={kind === 'material' ? call : undefined}
      data-tool-project-receipt={kind === 'project' ? call : undefined}
    >
      {children}
    </div>
  )
}

export function ChatToolGroup({
  calls,
  privateAssistant,
  materialEdits,
  materialEditsCurrent,
  projectCards,
  projectReceiptsCurrent,
  retryProjectReceipt,
  revision,
  active,
  current,
  execution,
  message,
  conversation,
}: {
  calls: readonly ConversationToolCall['call'][]
  privateAssistant: boolean
  materialEdits: ReadonlyMap<number, DialogueMaterialEditCard> | undefined
  materialEditsCurrent: boolean
  projectCards: ReadonlyMap<number, DialogueProjectReceiptCard> | undefined
  projectReceiptsCurrent: boolean
  retryProjectReceipt: () => void
  revision: number
  active: boolean
  current: boolean
  execution: string
  message: string
  conversation: string
}) {
  const { t, locale, list } = useI18n()
  const labels = activityLabels(locale)
  const [open, setOpen] = useState(false)
  const [inspectedCall, setInspectedCall] = useState<number | null>(null)
  const bodyId = useId()
  const bodyRef = useRef<HTMLDivElement>(null),
    contentRef = useRef<HTMLDivElement>(null)
  const { edges, events, initialize } = useProcessScroll(bodyRef, contentRef, open, true)
  const pending =
    active && current ? calls.filter((call) => call.state === 'started').at(-1) : undefined
  const ranked: Category[] = current ? categories(calls) : ['tools']
  const category = pending?.category ?? ranked[0]!
  const Icon = icons[category]
  const words = ranked.slice(0, 3).map((item) => labels[item][1])
  let title = words[0]!
  if (pending) title = labels[category][0]
  else if (words.length > 1) {
    if (locale.startsWith('zh')) {
      if (words.length === 2) {
        const second =
          words[0]!.startsWith('已') && words[1]!.startsWith('已') ? words[1]!.slice(1) : words[1]!
        title = words[0] + (locale === 'zh-CN' ? '并' : '並') + second
      } else title = words.join('，') + (ranked.length > 3 ? '等' : '')
    } else if (locale === 'en') {
      const [first, ...rest] = words
      const lower = rest.map((word) => word.charAt(0).toLowerCase() + word.slice(1))
      title =
        words.length === 2
          ? first + ' and ' + lower[0]
          : [first, ...lower].join(', ') + (ranked.length > 3 ? ', etc.' : '')
    } else title = list(words) + (ranked.length > 3 ? '…' : '')
  }
  return (
    <div
      className={css.root}
      data-chat-group-key={execution + ':' + calls[0]!.group}
      data-step-process
    >
      <button
        type="button"
        className={css.title}
        aria-expanded={open}
        aria-controls={bodyId}
        data-process-activity={category}
        onClick={(event) => {
          event.currentTarget.focus()
          if (!open) initialize(pending ? 'bottom' : 'top')
          setOpen(!open)
        }}
      >
        <span className={css.leading} aria-hidden="true">
          <span className={css.activityIcon} data-step-process-icon>
            <Icon size={14} />
          </span>
          <span className={css.chevron} data-step-process-chevron>
            {open ? <IconChevronUpOutlineRegular /> : <IconChevronDownOutlineRegular />}
          </span>
        </span>
        <TextShimmer active={!!pending}>
          <TextShimmer className={css.label}>{title}</TextShimmer>
        </TextShimmer>
      </button>
      <div
        ref={bodyRef}
        hidden={!open}
        id={bodyId}
        className={clsx(
          css.body,
          edges.canScrollUp && css.fadeTop,
          edges.canScrollDown && css.fadeBottom,
        )}
        data-step-process-body
        data-scroll-up={edges.canScrollUp || undefined}
        data-scroll-down={edges.canScrollDown || undefined}
        {...events}
      >
        <div ref={contentRef} className={css.content} data-step-process-content>
          {calls.map((call) => {
            const state = call.state === 'started' && !active ? 'unconfirmed' : call.state
            const saved =
              state === 'succeeded' &&
              call.name === 'teloa_material_revise' &&
              call.parent === undefined
                ? materialEdits?.get(call.id)
                : undefined
            const hasObservation = call.hasCapabilityObservation === true
            const projectCall = state === 'succeeded' && call.parent === undefined ? call : null
            const projectCard = projectCall && projectCards?.get(projectCall.id)
            const projectReceipt = projectCall?.projectReceipt
            const showing = hasObservation && open && inspectedCall === call.id
            const outputId = `${bodyId}-output-${call.id}`
            const identity = (
              <>
                <StateDot state={dots[state]} />
                <code>{call.name}</code>
                <span>{t(states[state])}</span>
              </>
            )
            const original =
              privateAssistant &&
              open &&
              call.parent === undefined &&
              (state === 'succeeded' || state === 'failed') &&
              privateToolDetailName.safeParse(call.name)
            if (original && original.success)
              return (
                <ShellToolDetail
                  key={execution + ':' + call.id}
                  current={current}
                  source={{
                    conversationId: conversation,
                    messageId: message,
                    executionId: execution,
                    position: call.id,
                    name: original.data,
                  }}
                >
                  {identity}
                </ShellToolDetail>
              )
            return (
              <Fragment key={call.id}>
                <div
                  className={css.receipt}
                  data-tool-call={call.id}
                  tabIndex={-1}
                  data-tool-parent={call.parent}
                >
                  {identity}
                  {hasObservation && (current || showing) && (
                    <button
                      type="button"
                      className={outputCss.inspectButton}
                      aria-expanded={showing}
                      aria-controls={showing ? outputId : undefined}
                      onClick={() => setInspectedCall(showing ? null : call.id)}
                    >
                      <IconInspectOutlineRegular size={14} aria-hidden />
                      {t('conversation.tool.inspect')}
                    </button>
                  )}
                </div>
                {open && saved && current && materialEditsCurrent && (
                  <ToolReceipt call={call.id} kind="material">
                    <EmployeeMaterialEditCard
                      card={saved}
                      current={current && materialEditsCurrent}
                      revision={revision}
                    />
                  </ToolReceipt>
                )}
                {open && current && projectReceiptsCurrent && (projectCard || projectReceipt) && (
                  <ToolReceipt call={call.id} kind="project">
                    {projectCard &&
                    projectReceipt?.id === projectCard.id &&
                    projectReceipt.kind === projectCard.kind ? (
                      <DialogueProjectCard card={projectCard} />
                    ) : (
                      <p className={outputCss.feedback} role="alert">
                        {t('navigation.projects')} · {t('business.records.readError')}{' '}
                        <button type="button" onClick={retryProjectReceipt}>
                          {t('common.retry')}
                        </button>
                      </p>
                    )}
                  </ToolReceipt>
                )}
                {showing && (
                  <RecordedCapabilityOutput
                    id={outputId}
                    source={{ conversation, message, execution, call }}
                    current={current}
                  />
                )}
              </Fragment>
            )
          })}
        </div>
      </div>
      {calls
        .filter((call) => call.hasCapabilityObservation !== undefined)
        .map((call) => (
          <CapabilityReceiptCard
            key={call.id}
            conversation={conversation}
            message={message}
            execution={execution}
            call={call}
            current={current}
            active={active}
            inspect={() => {
              if (!open) initialize('top')
              setOpen(true)
              if (call.hasCapabilityObservation) setInspectedCall(call.id)
              requestAnimationFrame(() => {
                const row = contentRef.current?.querySelector<HTMLElement>(
                  `[data-tool-call="${call.id}"]`,
                )
                row?.focus()
                row?.scrollIntoView({ block: 'nearest' })
              })
            }}
          />
        ))}
    </div>
  )
}
