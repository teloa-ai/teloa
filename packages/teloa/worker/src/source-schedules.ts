import { setTimeout as delay } from 'node:timers/promises'
import { ScheduleAlreadyRunning, type Client } from '@temporalio/client'
import type { openBackgroundRuntime, SourceCadence } from '@teloa/platform/orchestration'
import { taskQueue } from './outbox.ts'

type Schedules = Awaited<ReturnType<typeof openBackgroundRuntime>>['sourceSchedules']

async function publish(client: Client, cadence: SourceCadence) {
  const scheduleId = 'source-' + cadence.ruleId
  const options = {
    spec: { intervals: [{ every: cadence.everySeconds * 1000 }] },
    action: {
      type: 'startWorkflow' as const,
      workflowType: 'sourceCollectionDue',
      args: [cadence.ruleId, cadence.revision],
      taskQueue,
    },
    policies: { overlap: 'SKIP' as const, catchupWindow: '1 minute' as const },
    state: { paused: !cadence.enabled },
  }
  try {
    await client.schedule.create({ scheduleId, ...options })
  } catch (error) {
    if (!(error instanceof ScheduleAlreadyRunning)) throw error
    await client.schedule.getHandle(scheduleId).update(() => options)
  }
}
export async function publishSourceSchedules(
  client: Client,
  schedules: Schedules,
  signal: AbortSignal,
) {
  while (!signal.aborted) {
    try {
      const update = await schedules.claimUpdate()
      if (update) {
        await schedules.reconcile(update, (cadence) =>
          client.connection.withDeadline(Date.now() + 8000, () => publish(client, cadence)),
        )
        continue
      }
    } catch {
      console.error('Source schedule update unavailable. The saved settings will be retried.')
    }
    await delay(500, undefined, { signal }).catch(() => {})
  }
}
