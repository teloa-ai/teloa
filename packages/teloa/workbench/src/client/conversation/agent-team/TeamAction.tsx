import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  IconChevronDownOutlineRegular,
  IconUserOutlineRegular,
  IconUsersOutlineRegular,
} from '../primitives/icons/index.tsx'
import { StateDot, type StateDotState } from '../primitives/StateDot.tsx'
import { Tag } from '../primitives/Tag.tsx'
import { Tooltip } from '../primitives/Tooltip.tsx'
import { useAnchoredPosition } from '../primitives/useAnchoredPosition.ts'
import { useDismissOnOutsidePointer } from '../primitives/useDismissOnOutsidePointer.ts'
import { useMousePress } from '../../use-mouse-press.ts'
import type { TeamKey, TeamTranslate } from './locales.ts'
import type { TeamMember, TeamTask, ExecutionTeamView } from './team-view.ts'
import css from './TeamAction.module.css'

export interface TeamActionProps {
  executionId: string
  currentMemberId?: string | undefined
  team?: ExecutionTeamView | undefined
  loading: boolean
  retryRead?: { label: string; pending: boolean; run: () => void } | undefined
  onInspect?: ((open: boolean) => void) | undefined
  returnToMain?: { label: string; focus: () => void } | undefined
  onOpenMember?: ((detailId: string) => void) | undefined
  t: TeamTranslate
}

type MemberStatus = TeamMember['status']

function statusKey(status: TeamTask['status']): TeamKey {
  switch (status) {
    case 'pending':
      return 'status.pending'
    case 'in_progress':
      return 'status.in_progress'
    case 'completed':
      return 'status.completed'
    /* v8 ignore next -- Team views omit deleted task tombstones. */
    case 'deleted':
      return 'status.completed'
  }
}

function memberStatusKey(status: MemberStatus): TeamKey {
  switch (status) {
    case 'running':
      return 'memberStatus.running'
    case 'inactive':
      return 'memberStatus.inactive'
    case 'provisioning':
      return 'memberStatus.provisioning'
    case 'failed':
      return 'memberStatus.failed'
  }
}

function memberDotState(status: Exclude<MemberStatus, 'inactive'>): StateDotState {
  switch (status) {
    case 'running':
    case 'provisioning':
      return 'ongoing'
    case 'failed':
      return 'error'
  }
}

function taskDotState(task: TeamTask): StateDotState {
  switch (task.status) {
    case 'pending':
      return task.ready ? 'idle' : 'warning'
    case 'in_progress':
      return 'ongoing'
    case 'completed':
      return 'done'
    /* v8 ignore next -- Team views omit deleted task tombstones. */
    case 'deleted':
      return 'idle'
  }
}

type TeamMemberRowProps = Pick<TeamActionProps, 'currentMemberId' | 'onOpenMember' | 't'> & {
  member: TeamMember
  memberCount: number
  failedToOpen: (detailId?: string) => void
}

function TeamMemberRow({
  member,
  memberCount,
  currentMemberId,
  onOpenMember,
  failedToOpen,
  t,
}: TeamMemberRowProps) {
  const { model, status } = member
  const isCurrent = member.id === currentMemberId
  const highlightCurrent = isCurrent && memberCount > 1
  const inert =
    !member.detailId ||
    !onOpenMember ||
    isCurrent ||
    status === 'failed' ||
    status === 'provisioning'

  return (
    <Tooltip label={t('open')} side="bottom" gap={4} disabled={inert}>
      <button
        type="button"
        className={highlightCurrent ? `${css.member} ${css.memberCurrent}` : css.member}
        disabled={inert}
        onClick={() => {
          if (!member.detailId || !onOpenMember) return
          try {
            onOpenMember(member.detailId)
            failedToOpen()
          } catch {
            failedToOpen(member.detailId)
          }
        }}
      >
        <span className={css.memberDot}>
          {status === 'inactive' ? (
            <IconUserOutlineRegular size={14} className={css.inactiveIcon} />
          ) : (
            <StateDot state={memberDotState(status)} />
          )}
        </span>
        <span className={css.memberText}>
          <span className={css.memberName}>
            <span className={css.memberNameText}>{member.name}</span>
            {isCurrent && (
              <Tag tone="info" className={css.currentTag}>
                {t('current')}
              </Tag>
            )}
          </span>
          <small>
            {t(memberStatusKey(status))}
            {model !== undefined && (
              <span className={css.memberModel}>{` · ${t('model')}: ${model}`}</span>
            )}
          </small>
          {member.error !== undefined && <small className={css.diagnostic}>{member.error}</small>}
        </span>
      </button>
    </Tooltip>
  )
}

/** Task card with a two-line description clamp expanded from a toggle in the meta row. */
function TaskCard({
  task,
  tasks,
  t,
}: {
  task: TeamTask
  tasks: readonly TeamTask[]
  t: TeamTranslate
}) {
  const [expanded, setExpanded] = useState(false)
  const [clamped, setClamped] = useState(false)
  const textRef = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    if (expanded) return
    const paragraph = textRef.current
    /* v8 ignore next -- the paragraph mounts in the same commit as the effect. */
    if (paragraph === null) return
    const measure = (): void => {
      setClamped(paragraph.scrollHeight > paragraph.clientHeight + 1)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(paragraph)
    return () => {
      observer.disconnect()
    }
  }, [task.description, expanded])
  return (
    <article className={css.task}>
      <div className={css.taskTitle}>
        <strong>{task.subject}</strong>
        <span className={css.taskState}>
          <StateDot state={taskDotState(task)} />
          <span>{t(statusKey(task.status))}</span>
        </span>
      </div>
      <p ref={textRef} className={expanded ? undefined : css.clampedDescription}>
        {task.description}
      </p>
      <div className={css.meta}>
        {(clamped || expanded) && (
          <button
            type="button"
            className={css.expandToggle}
            aria-expanded={expanded}
            onClick={() => {
              setExpanded((current) => !current)
            }}
          >
            {t(expanded ? 'task.collapse' : 'task.expand')}
            <IconChevronDownOutlineRegular
              size={12}
              className={expanded ? css.expandToggleOpen : undefined}
            />
          </button>
        )}
        <span>
          {t('owner')}: {task.ownerName ?? t('unowned')}
        </span>
        {task.status === 'pending' && <span>{task.ready ? t('ready') : t('blocked')}</span>}
        {task.blockedBy.length > 0 && (
          <span>
            {t('blockedBy')}:{' '}
            {task.blockedBy
              .map((id) => tasks.find((other) => other.id === id)?.subject ?? t('tasks'))
              .join(', ')}
          </span>
        )}
        {task.writeScopes.length > 0 && (
          <span>
            {t('writeScopes')}: {task.writeScopes.join(', ')}
          </span>
        )}
        {task.writeScopeWarnings.map((warning) => (
          <span key={warning} className={css.warning}>
            {warning}
          </span>
        ))}
      </div>
    </article>
  )
}

/** Render the Team roster and read-only task board. */
export function TeamAction(props: TeamActionProps) {
  return <ExecutionTeamAction key={props.executionId} {...props} />
}
function ExecutionTeamAction({
  currentMemberId,
  team,
  loading,
  retryRead,
  onInspect,
  returnToMain,
  onOpenMember,
  t,
}: TeamActionProps) {
  const [open, setOpen] = useState(false)
  const press = useMousePress()
  useEffect(() => {
    onInspect?.(open)
  }, [open, onInspect])
  const [failedDetail, setFailedDetail] = useState<string>()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const triggerLabelRef = useRef<HTMLSpanElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const position = useAnchoredPosition({
    open,
    anchorRef: triggerRef,
    panelRef,
    gap: 5,
    margin: 16,
  })
  const positioned = position !== null
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pinnedRef = useRef(false)

  const cancelHoverChange = (): void => {
    clearTimeout(hoverTimer.current)
    hoverTimer.current = undefined
  }

  useEffect(() => cancelHoverChange, [])

  useLayoutEffect(() => {
    if (open && positioned && pinnedRef.current) panelRef.current?.focus()
  }, [open, positioned])

  const changeOpen = (next: boolean): void => {
    cancelHoverChange()
    if (!next) pinnedRef.current = false
    setOpen(next)
  }

  const scheduleHoverOpen = (): void => {
    if (open || hoverTimer.current !== undefined) return
    const label = triggerLabelRef.current
    /* v8 ignore next -- the label mounts with the trigger that received the hover. */
    if (label === null) return
    // Icon-only trigger (label collapsed by the header container query):
    // hover-open would surprise on such a small target, so only click opens.
    if (getComputedStyle(label).display === 'none') return
    hoverTimer.current = setTimeout(() => {
      hoverTimer.current = undefined
      changeOpen(true)
    }, 150)
  }

  const scheduleHoverClose = (): void => {
    cancelHoverChange()
    if (!open || pinnedRef.current) return
    hoverTimer.current = setTimeout(() => {
      hoverTimer.current = undefined
      changeOpen(false)
    }, 120)
  }

  useDismissOnOutsidePointer(rootRef, open, changeOpen, panelRef)

  useEffect(() => {
    if (!open) return
    const dismiss = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      cancelHoverChange()
      pinnedRef.current = false
      setOpen(false)
      if (panelRef.current?.contains(document.activeElement)) triggerRef.current?.focus()
    }
    document.addEventListener('keydown', dismiss)
    return () => {
      document.removeEventListener('keydown', dismiss)
    }
  }, [open])

  const compact = team !== undefined && team.members.length === 1 && team.tasks.length === 0

  return (
    <div ref={rootRef} className={css.root} data-team-action onMouseLeave={scheduleHoverClose}>
      <button
        type="button"
        ref={triggerRef}
        {...press}
        onMouseEnter={() => {
          if (open) cancelHoverChange()
        }}
        onPointerMove={(event) => {
          press.onPointerMove(event)
          // Opening the file rail can move this button under a stationary pointer.
          if (event.pointerType === 'mouse' && event.buttons === 0) scheduleHoverOpen()
        }}
        className={css.trigger}
        aria-label={t('trigger')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          cancelHoverChange()
          pinnedRef.current = true
          if (!open) changeOpen(true)
          else panelRef.current?.focus()
        }}
      >
        <IconUsersOutlineRegular size={14} />
        <span ref={triggerLabelRef} className={css.triggerLabel}>
          {t('trigger')}
        </span>
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            className={compact ? `${css.panel} ${css.panelCompact}` : css.panel}
            style={position ?? { visibility: 'hidden', left: 0, top: 0 }}
            role="dialog"
            tabIndex={-1}
            aria-label={t('trigger')}
            data-team-panel
            onMouseEnter={cancelHoverChange}
            onMouseLeave={scheduleHoverClose}
          >
            <div className={css.body}>
              {failedDetail &&
                onOpenMember &&
                team?.members.some((member) => member.detailId === failedDetail) && (
                  <div className={css.error} role="alert">
                    <StateDot state="error" />
                    {t('openFailed')}
                  </div>
                )}
              {team === undefined && (
                <div className={css.notice} role={retryRead ? 'alert' : 'status'}>
                  <StateDot state={loading ? 'ongoing' : 'warning'} />
                  {t(loading ? 'loading' : 'unavailable')}
                  {retryRead && (
                    <button
                      type="button"
                      className={css.returnToMain}
                      disabled={retryRead.pending}
                      onClick={() => {
                        panelRef.current?.focus()
                        retryRead.run()
                      }}
                    >
                      {retryRead.label}
                    </button>
                  )}
                </div>
              )}
              {team !== undefined && (
                <>
                  {team.failure !== undefined && (
                    <div className={css.error} role="alert">
                      <StateDot state="error" />
                      {t('failure', { message: team.failure })}
                    </div>
                  )}
                  <section>
                    <h3>
                      {t('roster')}
                      {team.members.length > 1 && (
                        <span className={css.count}>{team.members.length}</span>
                      )}
                    </h3>
                    <div className={css.roster}>
                      {team.members.map((member) => (
                        <TeamMemberRow
                          key={member.id}
                          member={member}
                          memberCount={team.members.length}
                          currentMemberId={currentMemberId}
                          onOpenMember={onOpenMember}
                          failedToOpen={setFailedDetail}
                          t={t}
                        />
                      ))}
                    </div>
                  </section>
                  <section>
                    {team.tasks.length === 0 ? (
                      <p className={css.emptyNotice}>{t('empty')}</p>
                    ) : (
                      <>
                        <h3>
                          {t('tasks')}
                          <span className={css.count}>{team.tasks.length}</span>
                        </h3>
                        <div className={css.tasks}>
                          {team.tasks.map((task) => (
                            <TaskCard key={task.id} task={task} tasks={team.tasks} t={t} />
                          ))}
                        </div>
                      </>
                    )}
                  </section>
                </>
              )}
              {returnToMain && (
                <button
                  type="button"
                  className={css.returnToMain}
                  onClick={() => {
                    changeOpen(false)
                    returnToMain.focus()
                  }}
                >
                  {returnToMain.label}
                </button>
              )}
            </div>
          </div>,
          rootRef.current?.closest('[data-guest-workbench]') ?? document.body,
        )}
    </div>
  )
}
