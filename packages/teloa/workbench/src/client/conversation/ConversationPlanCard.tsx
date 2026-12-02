import { planTriggerLabel } from './plan-trigger-label.ts'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CalendarClock, ChevronRight, Clock } from 'lucide-react'
import type { DialoguePlanCard, DialoguePlanPage } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { directoryLink } from '../work/directory-route.ts'
import { planScheduleStateLabels, usePlanSchedule } from '../work/use-plan-schedule.ts'
import { useConversationPages } from './use-conversation-pages.ts'
import { PlanActionDrawer } from './PlanActionDrawer.tsx'
import css from './ConversationPlanCard.module.css'

export function useConversationPlans(
  conversation: string | undefined,
  session: string,
  revision: number,
) {
  const [attempt, setAttempt] = useState(0)
  const read = useConversationPages<DialoguePlanPage>(
    conversation,
    'plan-cards',
    session,
    revision + attempt,
  )
  const cards = useMemo(() => {
    const summaries = new Map<string, Map<string, DialoguePlanCard>>(),
      byPlan = new Map<string, DialoguePlanCard>()
    for (const page of read.pages ?? []) {
      for (const plan of page.items) {
        const summary = summaries.get(plan.messageId) ?? new Map<string, DialoguePlanCard>()
        summary.set(plan.id, plan)
        summaries.set(plan.messageId, summary)
        if (plan.teamArchived || plan.archivedAt) byPlan.delete(plan.id)
        else byPlan.set(plan.id, plan)
      }
    }
    const byMessage = new Map<string, DialoguePlanCard[]>()
    for (const [message, summary] of summaries) byMessage.set(message, [...summary.values()])
    return { byMessage, plans: [...byPlan.values()] }
  }, [read.pages])
  return { ...cards, failed: read.failed, retry: () => setAttempt((n) => n + 1) }
}

function openPlan(plan: DialoguePlanCard) {
  location.hash = directoryLink('plans', {
    team: plan.teamId,
    item: plan.id,
    archived: plan.archivedAt ? 'yes' : undefined,
  })
}

export function ConversationPlanClock({ plans }: { plans: DialoguePlanCard[] }) {
  const { t, number } = useI18n(),
    [open, setOpen] = useState(false),
    anchor = useRef<HTMLDivElement>(null),
    clock = useRef<HTMLButtonElement>(null),
    dialog = useRef<HTMLDivElement | null>(null)
  const hasChoices = plans.length > 1
  const menuRef = useCallback((menu: HTMLDivElement | null) => {
    const closing = dialog.current
    if (!menu && closing?.contains(closing.ownerDocument.activeElement))
      clock.current?.focus({ preventScroll: true })
    dialog.current = menu
  }, [])
  useLayoutEffect(() => {
    if (!hasChoices) setOpen(false)
  }, [hasChoices])
  const pressed = useRef<{ target: string; pointer: boolean }>()
  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])
  if (!plans.length) return null
  const direct = plans.length === 1 ? plans[0] : undefined
  const target = direct ? direct.teamId + '/' + direct.id : 'list'
  const describe = (plan: DialoguePlanCard) => {
    const active = plan.state === 'active'
    const details = [planTriggerLabel(plan, t), t(active ? 'status.enabled' : 'status.paused')]
    if (active && plan.backgroundPaused) details.push(t('background.paused'))
    return details.join(' · ')
  }
  const label = t('conversation.plans.openList', { count: number(plans.length) })
  return (
    <div
      ref={anchor}
      className={css.clockAnchor}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          setOpen(false)
          clock.current?.focus()
        }
      }}
    >
      <button
        ref={clock}
        type="button"
        className={css.clock}
        data-conversation-plan-clock
        data-active={plans.some((p) => p.state === 'active' && !p.backgroundPaused)}
        title={plans.map((p) => p.title + ' · ' + describe(p)).join('\n')}
        aria-label={label}
        {...(hasChoices ? { 'aria-expanded': open, 'aria-haspopup': 'dialog' as const } : {})}
        onPointerDown={(event) => {
          if (event.isPrimary && event.button === 0) pressed.current = { target, pointer: true }
        }}
        onPointerCancel={() => {
          pressed.current = undefined
        }}
        onKeyDown={(event) => {
          if (!event.repeat && (event.key === ' ' || event.key === 'Enter'))
            pressed.current = { target, pointer: false }
        }}
        onBlur={() => {
          if (pressed.current?.pointer === false) pressed.current = undefined
        }}
        onClick={(event) => {
          event.stopPropagation()
          const action = pressed.current
          const pointerClick = event.detail > 0
          pressed.current = undefined
          // A live list update must not turn a held press into navigation to an unchosen plan.
          if (action?.pointer === pointerClick && action.target !== target) return
          if (direct) openPlan(direct)
          else setOpen((v) => !v)
        }}
      >
        <Clock size={14} aria-hidden />
        {hasChoices && <small>{number(plans.length)}</small>}
      </button>
      {open && hasChoices && (
        <div ref={menuRef} className={css.planMenu} role="dialog" aria-label={label}>
          {plans.map((p) => (
            <button
              type="button"
              key={p.id}
              onClick={() => {
                setOpen(false)
                openPlan(p)
              }}
            >
              <strong>{p.title}</strong>
              <small>
                {p.teamName} · {describe(p)}
              </small>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function ConversationPlanCard({
  plan,
  revision,
  conversation,
  session,
  manageable,
}: {
  plan: DialoguePlanCard
  revision: number
  conversation?: string | undefined
  session: string
  manageable: boolean
}) {
  const { t, dateTime } = useI18n()
  const [managing, setManaging] = useState(false)
  const active = plan.state === 'active' && !plan.teamArchived && !plan.backgroundPaused
  const schedule = usePlanSchedule(active && plan.trigger === 'schedule' ? plan : null, revision)
  const next = schedule.data?.state === 'scheduled' ? schedule.data.nextAt : null
  let timing = t('conversation.plans.paused')
  if (plan.archivedAt) timing = t('status.archived')
  else if (plan.teamArchived) timing = t('teamWork.archived.detail')
  else if (plan.backgroundPaused && plan.state === 'active') timing = t('background.paused')
  else if (active && plan.trigger === 'record-changed') timing = t('conversation.plans.onMatch')
  else if (active && next)
    timing = t('plan.schedule.next', {
      time: dateTime(next, {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        ...(schedule.data?.timezone ? { timeZone: schedule.data.timezone } : {}),
      }),
    })
  else if (active && schedule.data && schedule.data.state !== 'scheduled')
    timing = t(planScheduleStateLabels[schedule.data.state])
  else if (active)
    timing = t(
      schedule.error || schedule.data ? 'work.cadence.unverified' : 'plan.schedule.loading',
    )
  return (
    <section
      className={css.card}
      data-plan-id={plan.id}
      aria-label={t('attention.source.plan') + ' · ' + plan.title}
    >
      <button
        type="button"
        className={css.open}
        onClick={() => openPlan(plan)}
        aria-label={t('conversation.plans.open', { name: plan.title })}
      >
        <span className={css.emblem}>
          <CalendarClock size={16} aria-hidden />
        </span>
        <span className={css.heading}>
          <strong>{plan.title}</strong>
          <small>{planTriggerLabel(plan, t)}</small>
        </span>
        <span className={css.state} data-active={active}>
          {t(
            plan.archivedAt
              ? 'status.archived'
              : plan.state === 'active'
                ? 'status.enabled'
                : 'status.paused',
          )}
        </span>
        <ChevronRight size={16} aria-hidden />
      </button>
      <footer>
        <span>
          {plan.employeeName && plan.employeeName + ' · '}
          {active && next ? <time dateTime={next}>{timing}</time> : timing}
        </span>
        <small>{t('conversation.plans.independent')}</small>
      </footer>
      {plan.latestAction && (
        <p role="status" data-plan-action={plan.latestAction.action}>
          {t(
            plan.latestAction.action === 'enable'
              ? 'status.enabled'
              : plan.latestAction.action === 'pause'
                ? 'status.paused'
                : 'conversation.plans.scheduleSaved',
          )}
        </p>
      )}
      {manageable && !plan.archivedAt && !plan.teamArchived && conversation && (
        <>
          <button
            className={css.manage}
            type="button"
            aria-label={t('conversation.plans.manage') + ' · ' + plan.title}
            onClick={() => setManaging(true)}
          >
            {t('conversation.plans.manage')}
          </button>
          {managing && (
            <PlanActionDrawer
              conversation={conversation}
              plan={plan}
              session={session}
              close={() => setManaging(false)}
            />
          )}
        </>
      )}
      {schedule.error && (
        <small className={css.error} role="alert">
          {t('plan.schedule.unavailable')}
          <button type="button" onClick={schedule.retry}>
            {t('plan.schedule.retry')}
          </button>
        </small>
      )}
    </section>
  )
}
