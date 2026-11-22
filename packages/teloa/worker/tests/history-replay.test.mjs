import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Worker } from '@temporalio/worker'

test('approved background work replays the recorded approval, worker restart and result', async () => {
  const file = new URL(
    '../../../../tests/community/background/fixtures/approval-history.json',
    import.meta.url,
  )
  const history = JSON.parse(await readFile(file, 'utf8'))
  const events = history.events.map((event) => event.eventType)
  assert.ok(events.includes('EVENT_TYPE_TIMER_STARTED'))
  assert.ok(events.includes('EVENT_TYPE_WORKFLOW_EXECUTION_SIGNALED'))
  assert.equal(events.at(-1), 'EVENT_TYPE_WORKFLOW_EXECUTION_COMPLETED')
  await Worker.runReplayHistory(
    {
      workflowBundle: {
        codePath: fileURLToPath(new URL('../lib/workflow-bundle.cjs', import.meta.url)),
      },
    },
    history,
  )
})
