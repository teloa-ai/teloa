import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Client, Connection } from '@temporalio/client'
import { NativeConnection, Worker } from '@temporalio/worker'
import { openBackgroundRuntime } from '@teloa/platform/orchestration'
import { pumpNotifications, taskQueue } from './outbox.ts'
import { publishSourceSchedules } from './source-schedules.ts'
import { acceptPlanTick, observePlanSchedules, publishPlanSchedules } from './plan-schedules.ts'
import { publishDailyMemorySchedules } from './daily-memory-schedule.ts'

const address = process.env.TELOA_TEMPORAL_ADDRESS ?? '127.0.0.1:7233'
const namespace = process.env.TELOA_TEMPORAL_NAMESPACE ?? 'teloa'
const secretFile = process.env.TELOA_DATABASE_URL_FILE
const url =
  process.env.TELOA_DATABASE_URL ??
  (secretFile ? (await readFile(secretFile, 'utf8')).trim() : undefined)
if (!url) throw new Error('Configure the business database for the trusted Worker')
const business = await openBackgroundRuntime(url)
const stop = new AbortController()
let native: NativeConnection | undefined,
  connection: Connection | undefined,
  pumps: Promise<unknown> | undefined
try {
  native = await NativeConnection.connect({ address })
  connection = await Connection.connect({ address })
  const client = new Client({ connection, namespace })
  const worker = await Worker.create({
    namespace,
    connection: native,
    taskQueue,
    workflowBundle: { codePath: fileURLToPath(new URL('./workflow-bundle.cjs', import.meta.url)) },
    activities: {
      acceptPrivateMemoryTick: (
        workspace: string,
        revision: number,
        workflow: string,
        run: string,
        at: string,
      ) => business.dailyMemory.fire(workspace, revision, workflow, run, at),
      advanceExecution: (executionId: string, runId: string) =>
        business.runtime.advance(executionId, runId),
      advanceTeamTurn: (executionId: string, runId: string) =>
        business.turns.advance(executionId, runId),
      acceptPlanTick: (plan: string, revision: number, workflow: string, run: string, at: string) =>
        acceptPlanTick(client, business.planSchedules, plan, revision, workflow, run, at),
      acceptSourceCollectionTick: async (
        ruleId: string,
        revision: number,
        workflowId: string,
        runId: string,
      ) => {
        await business.sourceSchedules.fire(ruleId, revision, workflowId, runId)
      },
    },
    maxCachedWorkflows: 10,
    maxConcurrentWorkflowTaskExecutions: 2,
    maxConcurrentActivityTaskExecutions: 4,
  })
  pumps = Promise.all([
    pumpNotifications(client.workflow, business.runtime, stop.signal),
    publishSourceSchedules(client, business.sourceSchedules, stop.signal),
    publishDailyMemorySchedules(client, business.dailyMemory, stop.signal),
    publishPlanSchedules(client, business.planSchedules, stop.signal),
    observePlanSchedules(client, business.planSchedules, stop.signal),
  ])
  // Worker.run handles its own shutdown signals and drains activities before returning.
  await worker.run()
} finally {
  stop.abort()
  await pumps
  await connection?.close()
  await native?.close()
  await business.close()
}
