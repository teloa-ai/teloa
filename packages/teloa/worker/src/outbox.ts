import {
  WorkflowClient,
  WorkflowExecutionAlreadyStartedError,
  WorkflowNotFoundError,
} from '@temporalio/client'
import { setTimeout as delay } from 'node:timers/promises'
import type { BackgroundRuntime, WorkflowNotice } from '@teloa/platform/orchestration'

export const taskQueue = 'teloa-executions'
async function deliver(client: WorkflowClient, runtime: BackgroundRuntime, notice: WorkflowNotice) {
  if (notice.kind === 'start') {
    if (notice.runId || notice.terminal) {
      try {
        await client.getHandle(notice.workflowId, notice.runId ?? undefined).describe()
      } catch (error) {
        if (!(error instanceof WorkflowNotFoundError)) throw error
        if (!notice.terminal) {
          await runtime.missingWorkflow(notice)
          return
        }
      }
      await runtime.delivered(notice)
      return
    }
    try {
      await client.start('approvedBackgroundExecution', {
        taskQueue,
        workflowId: notice.workflowId,
        args: [notice.executionId],
        workflowIdReusePolicy: 'REJECT_DUPLICATE',
      })
    } catch (error) {
      if (!(error instanceof WorkflowExecutionAlreadyStartedError)) throw error
    }
  } else {
    try {
      await client.getHandle(notice.workflowId, notice.runId ?? undefined).signal('factsChanged')
    } catch (error) {
      if (!(error instanceof WorkflowNotFoundError)) throw error
      if (!notice.terminal) {
        await runtime.missingWorkflow(notice)
        return
      }
    }
  }
  await runtime.delivered(notice)
}
export async function pumpNotifications(
  client: WorkflowClient,
  runtime: BackgroundRuntime,
  signal: AbortSignal,
) {
  while (!signal.aborted) {
    let wait = 250
    try {
      const notice = await runtime.claim()
      if (notice) {
        await deliver(client, runtime, notice)
        continue
      }
    } catch {
      // Unconfirmed deliveries retain their lease and the original workflow ID.
      wait = 1000
      console.error('Workflow notification delivery unavailable. The business record is retained.')
    }
    await delay(wait, undefined, { signal }).catch(() => {})
  }
}
