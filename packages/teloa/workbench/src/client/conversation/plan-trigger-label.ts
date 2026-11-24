import type { DialoguePlanCard } from '@teloa/protocol'
import type { TeloaTranslate } from '../i18n/index.ts'

const weekdays = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const

/** Use the original daily and weekly labels only when the confirmed rule has that exact meaning. */
export function planTriggerLabel(plan: DialoguePlanCard, t: TeloaTranslate) {
  if (!plan.schedule) return t('planWork.businessObject')
  const timezone = plan.timezone ?? t('conversation.plans.zoneUnset')
  const simple = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-7])(?: \*)?$/.exec(plan.schedule.trim())
  if (!simple || Number(simple[1]) > 59 || Number(simple[2]) > 23)
    return plan.schedule + ' · ' + timezone
  const time = simple[2]!.padStart(2, '0') + ':' + simple[1]!.padStart(2, '0')
  if (simple[3] === '*') return t('continuous.trigger.daily', { time, timezone })
  return t('continuous.trigger.weekly', {
    weekday: t('continuous.form.weekday.' + weekdays[Number(simple[3]) % 7]),
    time,
    timezone,
  })
}
