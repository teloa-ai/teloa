import { useEffect, useState } from 'react'
import type { PlanDirectoryRow, PlanScheduleSummary } from '@teloa/protocol'
import { useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'

export const planScheduleStateLabels = {
  'team-archived': 'teamWork.archived.detail',
  'background-paused': 'background.paused',
  paused: 'plan.schedule.pausedNoNext',
  pending: 'work.cadence.pending',
  invalid: 'work.cadence.invalid',
  unverified: 'work.cadence.unverified',
  'no-next': 'plan.schedule.activeNoNext',
} as const

/** The platform owns the forecast. Refresh when the confirmed slot has passed. */
export function usePlanSchedule(
  plan: Pick<PlanDirectoryRow, 'id' | 'teamId'> | null,
  revision: number,
) {
  const { t } = useI18n()
  const [attempt, setAttempt] = useState(0)
  const path = plan ? '/api/teams/' + plan.teamId + '/plans/' + plan.id + '/schedule' : null
  const requested = revision + attempt
  const read = useBusinessRead<PlanScheduleSummary>(path, requested, true)
  const matches = plan && read.data?.planId === plan.id && read.data.teamId === plan.teamId
  const current = 'revision' in read && read.revision === requested
  // Keep the same plan's retry available during a refresh. Only a current response supplies dates.
  const data = current && matches ? read.data : undefined
  const error =
    read.error ??
    (read.data !== undefined && !matches ? t('task.directory.responseMismatch') : undefined)
  useEffect(() => {
    if (!data || !['scheduled', 'pending', 'unverified', 'no-next'].includes(data.state)) return
    const interval = data.nextAt
      ? Date.parse(data.nextAt) - Date.parse(data.asOf) + 100
      : data.state === 'pending'
        ? 3000
        : 30000
    const timer = window.setTimeout(
      () => setAttempt((n) => n + 1),
      Math.max(1000, Math.min(300000, interval)),
    )
    return () => window.clearTimeout(timer)
  }, [data])
  return { data, error, retry: () => setAttempt((n) => n + 1) }
}
