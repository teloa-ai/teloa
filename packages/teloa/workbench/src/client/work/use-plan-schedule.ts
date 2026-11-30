import { useEffect, useState } from 'react'
import type { PlanScheduleSummary } from '@teloa/protocol'
import { useBusinessRead } from '../business/read.tsx'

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
export function usePlanSchedule(path: string | null, revision: number) {
  const [attempt, setAttempt] = useState(0)
  const { data, error } = useBusinessRead<PlanScheduleSummary>(path, revision + attempt)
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
