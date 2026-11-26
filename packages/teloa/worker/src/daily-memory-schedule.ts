import { setTimeout as delay } from 'node:timers/promises'
import { ScheduleAlreadyRunning, type Client } from '@temporalio/client'
import type { DailyMemoryCadence, openBackgroundRuntime } from '@teloa/platform/orchestration'
import { taskQueue } from './outbox.ts'

type Schedules = Awaited<ReturnType<typeof openBackgroundRuntime>>['dailyMemory']

async function publish(client: Client, rule: DailyMemoryCadence) {
  const [hour, minute] = rule.localTime.split(':')
  const scheduleId = 'memory-' + rule.workspace
  const options = {
    spec: {
      cronExpressions: [Number(minute) + ' ' + Number(hour) + ' * * *'],
      timezone: rule.timezone,
    },
    action: {
      type: 'startWorkflow' as const,
      workflowType: 'dailyPrivateMemory',
      args: [rule.workspace, rule.revision],
      taskQueue,
    },
    policies: { overlap: 'SKIP' as const, catchupWindow: '1 minute' as const },
    state: { paused: !rule.enabled },
  }
  try {
    await client.schedule.create({ scheduleId, ...options })
  } catch (error) {
    if (!(error instanceof ScheduleAlreadyRunning)) throw error
    await client.schedule.getHandle(scheduleId).update(() => options)
  }
}
export async function publishDailyMemorySchedules(
  client: Client,
  schedules: Schedules,
  signal: AbortSignal,
) {
  while (!signal.aborted) {
    try {
      if (
        await schedules.publishNext((rule) =>
          client.connection.withDeadline(Date.now() + 8000, () => publish(client, rule)),
        )
      )
        continue
    } catch {
      console.error(
        'Daily memory schedule unavailable. The current selection will be checked before retrying.',
      )
    }
    await delay(1000, undefined, { signal }).catch(() => {})
  }
}
