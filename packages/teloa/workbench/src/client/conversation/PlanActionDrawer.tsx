import { useState } from 'react'
import type {
  ChangeDialoguePlan,
  DialoguePlanCard,
  DialoguePlanReceipt,
  DialoguePlanReview,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { planTriggerLabel } from './plan-trigger-label.ts'
import css from '../projects/ProjectWorkspace.module.css'

const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const
type Change = ChangeDialoguePlan extends infer T
  ? T extends ChangeDialoguePlan
    ? Omit<T, 'stateDigest' | 'requestId'>
    : never
  : never

export function PlanActionDrawer({
  conversation,
  plan,
  session,
  close,
}: {
  conversation: string
  plan: DialoguePlanCard
  session: string
  close: () => void
}) {
  const { t } = useI18n()
  const path =
    '/conversations/' + conversation + '/messages/' + plan.messageId + '/plans/' + plan.id
  const [revision, reload] = useState(0)
  const read = useBusinessRead<DialoguePlanReview>(path, revision)
  const write = useWorkbenchWrite(session, 'conversation-plan')
  const source = read.data
  const current =
    source?.conversationId === conversation &&
    source.messageId === plan.messageId &&
    source.planId === plan.id &&
    source.teamId === plan.teamId
      ? source
      : undefined
  async function apply(change: Change) {
    if (!current) return
    const command = { ...change, stateDigest: current.stateDigest }
    const result = await write.withRequest(path, command, async (requestId, retrying) => {
      let receipt: DialoguePlanReceipt | undefined
      if (retrying) {
        try {
          receipt = await teamRequest<DialoguePlanReceipt>(path + '/requests/' + requestId)
        } catch (error) {
          if (
            !(error instanceof TeamRequestError) ||
            error.status !== 404 ||
            error.message !== 'plan_action_receipt_not_found'
          )
            throw error
        }
      }
      receipt ??= await teamRequest<DialoguePlanReceipt>(path, 'POST', { ...command, requestId })
      if (
        receipt.requestId !== requestId ||
        receipt.conversationId !== conversation ||
        receipt.messageId !== plan.messageId ||
        receipt.teamId !== plan.teamId ||
        receipt.planId !== plan.id ||
        receipt.action !== change.action ||
        receipt.stateDigest !== current.stateDigest
      )
        throw Error(t('place.messageUnconfirmed'))
      return receipt
    })
    if (result) close()
  }
  function retry() {
    write.clearError()
    reload((n) => n + 1)
  }
  return (
    <ContextDrawer
      title={t('conversation.plans.manage')}
      close={close}
      canClose={!write.busy}
      className={css.dialog!}
      padded
    >
      {!current ? (
        <RequestStatus
          error={read.error ?? (source ? t('place.changed') : undefined)}
          retry={retry}
        />
      ) : (
        <>
          <h3>{current.title}</h3>
          <p>
            {current.teamName} ·{' '}
            {planTriggerLabel(
              {
                ...plan,
                schedule: current.expression,
                timezone: current.timezone,
              },
              t,
            )}
          </p>
          <Actions key={current.stateDigest} review={current} busy={write.busy} apply={apply} />
        </>
      )}
      {write.error && (
        <RequestStatus
          error={write.status === 409 ? t('place.changed') : write.error}
          {...(write.status === 409 && { retry })}
        />
      )}
    </ContextDrawer>
  )
}

function Actions({
  review,
  busy,
  apply,
}: {
  review: DialoguePlanReview
  busy: boolean
  apply: (change: Change) => void
}) {
  const { t } = useI18n()
  const parts = review.expression?.trim().split(/\s+/)
  const startsAtTime =
    parts &&
    [5, 6].includes(parts.length) &&
    /^\d{1,2}$/.test(parts[0]!) &&
    /^\d{1,2}$/.test(parts[1]!) &&
    Number(parts[0]) < 60 &&
    Number(parts[1]) < 24
  const [mode, setMode] = useState<'enable' | 'schedule'>()
  const [time, setTime] = useState(
    startsAtTime ? parts[1]!.padStart(2, '0') + ':' + parts[0]!.padStart(2, '0') : '',
  )
  const [timezone, setTimezone] = useState(
    review.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  )
  const [repeat, setRepeat] = useState('unchanged')
  const scheduled = review.trigger === 'schedule'
  const canAdjustTime = repeat !== 'unchanged' || !!startsAtTime

  return (
    <>
      {!mode && (
        <div>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (review.enabled) apply({ action: 'pause' })
              else setMode('enable')
            }}
          >
            {t(review.enabled ? 'continuous.detail.pause' : 'conversation.plans.enable')}
          </button>
          {scheduled && (
            <button type="button" disabled={busy} onClick={() => setMode('schedule')}>
              {t('conversation.plans.adjustSchedule')}
            </button>
          )}
        </div>
      )}
      {mode && (
        <form
          className={css.form}
          onSubmit={(event) => {
            event.preventDefault()
            if (mode === 'enable') apply({ action: 'enable', ...(scheduled ? { timezone } : {}) })
            else
              apply({
                action: 'schedule',
                timezone,
                repeat: repeat === 'unchanged' || repeat === 'daily' ? repeat : Number(repeat),
                ...(canAdjustTime && time ? { time } : {}),
              })
          }}
        >
          {scheduled && (
            <label>
              {t('continuous.form.timezone')}
              <input
                required
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                maxLength={100}
                disabled={busy}
              />
            </label>
          )}
          {mode === 'schedule' && (
            <>
              <label>
                {t('continuous.form.schedule')}
                <select value={repeat} disabled={busy} onChange={(e) => setRepeat(e.target.value)}>
                  <option value="unchanged">{t('conversation.plans.keepRepeat')}</option>
                  <option value="daily">{t('continuous.form.daily')}</option>
                  {days.map((day, index) => (
                    <option value={index} key={day}>
                      {t('continuous.form.weekly')} · {t('continuous.form.weekday.' + day)}
                    </option>
                  ))}
                </select>
              </label>
              {canAdjustTime && (
                <label>
                  {t('continuous.form.time')}
                  <input
                    type="time"
                    required
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                    disabled={busy}
                  />
                </label>
              )}
            </>
          )}
          <footer>
            <button type="button" disabled={busy} onClick={() => setMode(undefined)}>
              {t('common.cancel')}
            </button>
            <button type="submit" disabled={busy}>
              {t(
                mode === 'enable'
                  ? 'conversation.plans.confirmEnable'
                  : 'conversation.plans.confirmSchedule',
              )}
            </button>
          </footer>
        </form>
      )}
    </>
  )
}
