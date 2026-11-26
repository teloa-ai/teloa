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
  advanceTeamTurn(executionId: string, runId: string): Promise<Progress>
  acceptPlanTick(
    planId: string,
    revision: number,
    workflowId: string,
    runId: string,
    scheduledAt: string,
  ): Promise<void>
  acceptPrivateMemoryTick(
    workspace: string,
    revision: number,
    workflowId: string,
    runId: string,
    scheduledAt: string,
  ): Promise<void>
  acceptSourceCollectionTick(
    ruleId: string,
    revision: number,
    workflowId: string,
    runId: string,
  ): Promise<void>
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

/** A scheduled check ends once its read has been recorded; the Node may reconnect later. */
export async function sourceCollectionDue(ruleId: string, revision: number): Promise<void> {
  const { workflowId, runId } = workflowInfo()
  await activities.acceptSourceCollectionTick(ruleId, revision, workflowId, runId)
}

function nominalStart(info: ReturnType<typeof workflowInfo>) {
  const time = info.searchAttributes.TemporalScheduledStartTime?.[0]
  // Use the scheduled instant from server history. A delayed Worker can start at a different wall time.
  const scheduledAt =
    time instanceof Date ? time.toISOString() : typeof time === 'string' ? time : null
  if (!scheduledAt) throw new Error('Missing scheduled start time')
  return scheduledAt
}
export async function scheduledTeamWork(planId: string, revision: number): Promise<void> {
  const info = workflowInfo()
  await activities.acceptPlanTick(planId, revision, info.workflowId, info.runId, nominalStart(info))
}
export async function dailyPrivateMemory(workspace: string, revision: number): Promise<void> {
  const info = workflowInfo()
  await activities.acceptPrivateMemoryTick(
    workspace,
    revision,
    info.workflowId,
    info.runId,
    nominalStart(info),
  )
}

export async function assignedTeamExecution(executionId: string): Promise<void> {
  let revision = 0
  setHandler(factsChanged, () => {
    revision++
  })
  for (;;) {
    const observed = revision
    const next = await activities.advanceTeamTurn(executionId, workflowInfo().runId)
    if (next.state === 'finished') return
    if (next.wakeAt === undefined) await condition(() => revision !== observed)
    else await condition(() => revision !== observed, Math.max(1, next.wakeAt - Date.now()))
  }
}
