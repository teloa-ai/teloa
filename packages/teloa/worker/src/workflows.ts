import {
  condition,
  defineSignal,
  proxyActivities,
  setHandler,
  workflowInfo,
} from '@temporalio/workflow'
import type { Progress } from '@teloa/platform/orchestration'

export const factsChanged = defineSignal('factsChanged')
const activities = proxyActivities<{
  advanceExecution(executionId: string, runId: string): Promise<Progress>
}>({
  startToCloseTimeout: '30 seconds',
  retry: { initialInterval: '1 second', maximumInterval: '1 minute' },
})

/** Only identifiers go into history. Activities inspect durable authorization and results on each wake-up. */
export async function approvedBackgroundExecution(executionId: string): Promise<void> {
  let revision = 0
  setHandler(factsChanged, () => {
    revision++
  })
  for (;;) {
    const observed = revision
    const next = await activities.advanceExecution(executionId, workflowInfo().runId)
    if (next.state === 'finished') return
    if (next.wakeAt === undefined) await condition(() => revision !== observed)
    else await condition(() => revision !== observed, Math.max(1, next.wakeAt - Date.now()))
  }
}
