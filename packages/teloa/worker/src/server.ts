import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Connection, WorkflowClient } from '@temporalio/client'
import { NativeConnection, Worker } from '@temporalio/worker'
import { openBackgroundRuntime } from '@teloa/platform/orchestration'
import { pumpNotifications, taskQueue } from './outbox.ts'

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
  pump: Promise<void> | undefined
try {
  native = await NativeConnection.connect({ address })
  connection = await Connection.connect({ address })
  const client = new WorkflowClient({ connection, namespace })
  const worker = await Worker.create({
    namespace,
    connection: native,
    taskQueue,
    workflowBundle: { codePath: fileURLToPath(new URL('./workflow-bundle.cjs', import.meta.url)) },
    activities: {
      advanceExecution: (executionId: string, runId: string) =>
        business.runtime.advance(executionId, runId),
    },
    maxCachedWorkflows: 10,
    maxConcurrentWorkflowTaskExecutions: 2,
    maxConcurrentActivityTaskExecutions: 4,
  })
  pump = pumpNotifications(client, business.runtime, stop.signal)
  // Worker.run handles its own shutdown signals and drains activities before returning.
  await worker.run()
} finally {
  stop.abort()
  await pump
  await connection?.close()
  await native?.close()
  await business.close()
}
