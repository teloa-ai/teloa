import { setTimeout as delay } from 'node:timers/promises'
import { ScheduleAlreadyRunning, ScheduleNotFoundError, type Client } from '@temporalio/client'
import type { openBackgroundRuntime, PlanCadence } from '@teloa/platform/orchestration'
import { taskQueue } from './outbox.ts'

type Schedules = Awaited<ReturnType<typeof openBackgroundRuntime>>['planSchedules']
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
  while (!signal.aborted) {
    try {
      const claim = await schedules.claimUpdate()
      if (claim) {
        await schedules.reconcile(claim, (value) =>
          client.connection.withDeadline(Date.now() + 8000, () => publish(client, value)),
        )
        continue
      }
    } catch {
      console.error('Plan schedule publication unavailable. The stored revision will be retried.')
    }
    await delay(500, undefined, { signal }).catch(() => {})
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
    const mostRecent = result.info.recentActions.at(-1)
    if (mostRecent && mostRecent.scheduledAt.getTime() > Date.parse(latest))
      latest = mostRecent.scheduledAt.toISOString()
  } catch (error) {
    if (!(error instanceof ScheduleNotFoundError)) throw error
    return
  }
  await schedules.fire(planId, revision, workflowId, runId, scheduledAt, latest)
}
