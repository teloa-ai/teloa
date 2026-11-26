import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Worker } from '@temporalio/worker'

async function replay(name, check) {
  const file = new URL('../../../../tests/community/background/fixtures/' + name, import.meta.url)
  const history = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(history.events.at(-1).eventType, 'EVENT_TYPE_WORKFLOW_EXECUTION_COMPLETED')
  check(history.events)
  await Worker.runReplayHistory(
    {
      workflowBundle: {
        codePath: fileURLToPath(new URL('../lib/workflow-bundle.cjs', import.meta.url)),
      },
    },
    history,
  )
}
test('approved background work replays the recorded approval, worker restart and result', () =>
  replay('approval-history.json', (events) => {
    assert.ok(events.some((e) => e.eventType === 'EVENT_TYPE_TIMER_STARTED'))
    assert.ok(events.some((e) => e.eventType === 'EVENT_TYPE_WORKFLOW_EXECUTION_SIGNALED'))
  }))
for (const [label, file, workflowType, activity, prefix] of [
  [
    'a scheduled team edition',
    'plan-schedule-history.json',
    'scheduledTeamWork',
    'acceptPlanTick',
    'plan',
  ],
  [
    'a daily private memory review',
    'private-memory-schedule-history.json',
    'dailyPrivateMemory',
    'acceptPrivateMemoryTick',
    'memory',
  ],
])
  test(label + ' replays the nominal time recorded by Temporal', () =>
    replay(file, (events) => {
      const started = events[0].workflowExecutionStartedEventAttributes
      assert.equal(started.workflowType.name, workflowType)
      const decode = (payload) => JSON.parse(Buffer.from(payload.data, 'base64').toString('utf8'))
      const nominal = decode(started.searchAttributes.indexedFields.TemporalScheduledStartTime)
      const activities = events.flatMap((e) => e.activityTaskScheduledEventAttributes ?? [])
      assert.equal(activities.length, 1)
      const [accept] = activities
      assert.equal(accept.activityType.name, activity)
      const [subject, rev, workflow, run, when] = accept.input.payloads.map(decode)
      assert.match(subject, /^[a-f0-9-]{36}$/)
      assert.equal(rev, 1)
      assert.ok(workflow.startsWith(prefix + '-' + subject + '-workflow-'))
      assert.match(run, /^[a-f0-9-]{36}$/)
      assert.equal(Date.parse(when), Date.parse(nominal))
    }),
  )
test('one recurring collection replays its short workflow with only the source identifiers', () =>
  replay('source-schedule-history.json', (events) => {
    const activity = events
      .filter((e) => e.activityTaskScheduledEventAttributes)
      .map((e) => e.activityTaskScheduledEventAttributes)
    assert.deepEqual(
      activity.map((a) => a.activityType.name),
      ['acceptSourceCollectionTick'],
    )
    const args = activity[0].input.payloads.map((p) =>
      JSON.parse(Buffer.from(p.data, 'base64').toString('utf8')),
    )
    assert.equal(args.length, 4)
    assert.match(args[0], /^[a-f0-9-]{36}$/)
    assert.equal(typeof args[1], 'number')
    assert.ok(args[2].startsWith('source-' + args[0]))
    assert.match(args[3], /^[a-f0-9-]{36}$/)
  }))

test('employee execution replays the same admitted turn across quota changes and a Worker restart', () =>
  replay('team-turn-history.json', (events) => {
    const activities = events.flatMap((e) => e.activityTaskScheduledEventAttributes ?? [])
    assert.ok(activities.length >= 2)
    assert.ok(events.some((e) => e.eventType === 'EVENT_TYPE_WORKFLOW_EXECUTION_SIGNALED'))
    const argumentsFor = (a) =>
      a.input.payloads.map((p) => JSON.parse(Buffer.from(p.data, 'base64').toString('utf8')))
    const args = argumentsFor(activities[0])
    assert.equal(args.length, 2)
    for (const id of args) assert.match(id, /^[a-f0-9-]{36}$/)
    for (const a of activities) {
      assert.equal(a.activityType.name, 'advanceTeamTurn')
      assert.deepEqual(argumentsFor(a), args)
    }
  }))
