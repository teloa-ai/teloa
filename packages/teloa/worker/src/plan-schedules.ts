import { setTimeout as delay } from 'node:timers/promises'
import { ScheduleAlreadyRunning, ScheduleNotFoundError, type Client } from '@temporalio/client'
import type { openBackgroundRuntime, PlanCadence, ClockWindow } from '@teloa/platform/orchestration'
import { taskQueue } from './outbox.ts'
import { missedCalendarSlots } from './clock-gaps.ts'

type Schedules = Awaited<ReturnType<typeof openBackgroundRuntime>>['planSchedules']
function latestOccurrence(actions: { scheduledAt: Date }[]) {
  return actions.reduce((latest, entry) => Math.max(latest, entry.scheduledAt.getTime()), 0)
}
async function inspectClock(client: Client, window: ClockWindow) {
  const description = await client.connection.withDeadline(Date.now() + 8000, () =>
    client.schedule.getHandle('plan-' + window.planId).describe(),
  )
  if (
    description.action.type !== 'startWorkflow' ||
    description.action.args?.[1] !== window.revision
  )
    throw new Error('Schedule revision differs from the stored rule')
  const latest = latestOccurrence(description.info.recentActions)
  return {
    missed: missedCalendarSlots(description.spec, window.startsAt, window.endsAt),
    latestAt: latest ? new Date(latest).toISOString() : null,
  }
}
async function publish(client: Client, rule: PlanCadence): Promise<'accepted' | 'invalid'> {
  const scheduleId = 'plan-' + rule.planId
  const options = {
    spec: { cronExpressions: [rule.expression], timezone: rule.timezone },
    action: {
      type: 'startWorkflow' as const,
      workflowType: 'scheduledTeamWork',
      args: [rule.planId, rule.revision],
      taskQueue,
    },
    // Tick workflows only record due times. The business database serializes employee work across those short workflows.
    policies: { overlap: 'ALLOW_ALL' as const },
    state: { paused: !rule.enabled },
  }
  try {
    try {
      await client.schedule.create({ scheduleId, ...options })
    } catch (error) {
      if (!(error instanceof ScheduleAlreadyRunning)) throw error
      await client.schedule.getHandle(scheduleId).update(() => options)
    }
  } catch (error) {
    if (error instanceof TypeError) return 'invalid'
    throw error
  }
  return 'accepted'
}
export async function publishPlanSchedules(
  client: Client,
  schedules: Schedules,
  signal: AbortSignal,
) {
  let nextClockCheck = 0
  while (!signal.aborted) {
    try {
      const claim = await schedules.claimUpdate()
      if (claim) {
        await schedules.reconcile(claim, (value) =>
          client.connection.withDeadline(Date.now() + 8000, () => publish(client, value)),
        )
        continue
      }
      if (Date.now() >= nextClockCheck) {
        nextClockCheck = Date.now() + 5000
        const progressed = await schedules.checkClock((window) => inspectClock(client, window))
        if (progressed) {
          nextClockCheck = 0
          continue
        }
      }
    } catch {
      console.error('Plan schedule publication unavailable. The stored revision will be retried.')
    }
    await delay(500, undefined, { signal }).catch(() => {})
  }
}
/** Preview reads have their own loop so an unavailable calendar cannot delay applying a pause. */
export async function observePlanSchedules(
  client: Client,
  schedules: Schedules,
  signal: AbortSignal,
) {
  while (!signal.aborted) {
    try {
      const checked = await schedules.observe(async (rule) => {
        const schedule = await client.connection.withDeadline(Date.now() + 5000, () =>
          client.schedule.getHandle('plan-' + rule.planId).describe(),
        )
        if (
          schedule.state.paused ||
          schedule.action.type !== 'startWorkflow' ||
          schedule.action.workflowType !== 'scheduledTeamWork' ||
          schedule.action.args?.[0] !== rule.planId ||
          schedule.action.args[1] !== rule.revision ||
          (schedule.spec.timezone || 'UTC') !== rule.timezone
        )
          throw new Error('The active schedule differs from the applied rule')
        return schedule.info.nextActionTimes
      })
      if (checked) continue
    } catch {
      console.error('Plan schedule preview unavailable. The Worker will check again.')
    }
    await delay(3000, undefined, { signal }).catch(() => {})
  }
}
export async function acceptPlanTick(
  client: Client,
  schedules: Schedules,
  planId: string,
  revision: number,
  workflowId: string,
  runId: string,
  scheduledAt: string,
) {
  let latest = scheduledAt
  try {
    const result = await client.connection.withDeadline(Date.now() + 8000, () =>
      client.schedule.getHandle('plan-' + planId).describe(),
    )
    const recent = latestOccurrence(result.info.recentActions)
    if (recent > Date.parse(latest)) latest = new Date(recent).toISOString()
  } catch (error) {
    if (!(error instanceof ScheduleNotFoundError)) throw error
    return
  }
  await schedules.fire(planId, revision, workflowId, runId, scheduledAt, latest)
}
