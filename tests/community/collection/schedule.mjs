import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { firefox } from 'playwright'
import { until } from '../compose-project.mjs'

async function sourcePage(base, cookie, teamId, act) {
  const browser = await firefox.launch()
  try {
    const context = await browser.newContext({ locale: 'zh-CN' })
    const equal = cookie.indexOf('=')
    await context.addCookies([
      { url: base, name: cookie.slice(0, equal), value: cookie.slice(equal + 1) },
    ])
    const page = await context.newPage()
    await page.goto(base)
    await page.locator('aside').getByRole('button', { name: '业务', exact: true }).click()
    await page.getByLabel('业务团队', { exact: true }).selectOption(teamId)
    await page.getByRole('button', { name: '数据来源概览', exact: true }).click()
    await page.getByRole('button', { name: /Private feed/ }).click()
    const response = page.waitForResponse(
      (r) => r.request().method() === 'PUT' && r.url().endsWith('/schedule'),
    )
    await act(page)
    assert.equal((await response).status(), 200)
  } finally {
    await browser.close()
  }
}

export async function verifySchedule({
  compose,
  docker,
  base,
  cookie,
  teamId,
  rulePath,
  container,
  requests,
  json,
  historyPath,
}) {
  const progress = () => json('GET', rulePath + '/progress')
  const taskCount = async () =>
    Number(
      await compose([
        'exec',
        '-T',
        'database',
        'psql',
        '-XAt',
        '-U',
        'postgres',
        '-d',
        'teloa',
        '-c',
        'SELECT count(*) FROM work_tasks',
      ]),
    )
  await compose(['stop', '-t', '10', 'worker'])
  await sourcePage(base, cookie, teamId, async (page) => {
    await page.getByLabel('同步间隔（秒）').fill('3')
    await page.getByRole('button', { name: '启用周期', exact: true }).click()
  })
  assert.equal((await progress()).schedule.appliedRevision, 0)
  const before = await requests()
  const initialTasks = await taskCount()
  await compose(['start', 'worker'])
  const first = await until(
    progress,
    (p) => p.rule.cursor === 'after-schedule' && p.lastTick?.state === 'complete',
    'background collection with browser closed',
    90000,
  )
  assert.equal(first.schedule.revision, first.schedule.appliedRevision)
  assert.equal(first.lastTick.receipt.cursor, 'after-schedule')
  assert.equal((await requests())[before.length].cursor, 'after-update')
  const history = JSON.parse(
    await compose([
      'run',
      '--rm',
      '--no-deps',
      '-T',
      '--entrypoint',
      'temporal',
      'temporal-namespace',
      'workflow',
      'show',
      '--workflow-id',
      first.lastTick.workflowId,
      '--run-id',
      first.lastTick.runId,
      '--address',
      'temporal:7233',
      '--namespace',
      'teloa',
      '-o',
      'json',
    ]),
  )
  assert.ok(
    history.events.some(
      (e) =>
        e.activityTaskScheduledEventAttributes?.activityType?.name === 'acceptSourceCollectionTick',
    ),
  )
  assert.equal(history.events.at(-1)?.eventType, 'EVENT_TYPE_WORKFLOW_EXECUTION_COMPLETED')
  if (historyPath)
    await writeFile(
      historyPath,
      JSON.stringify(history, (k, v) => (k === 'identity' ? 'teloa-verification-worker' : v), 2) +
        '\n',
    )
  await docker(['stop', container])
  await until(
    progress,
    (p) => p.latestJob?.state === 'waiting' && p.latestJob.fromCursor === 'after-schedule',
    'queued offline scheduled read',
    60000,
  )
  await sourcePage(base, cookie, teamId, (page) =>
    page.getByRole('button', { name: '暂停周期', exact: true }).click(),
  )
  await until(
    progress,
    (p) =>
      p.schedule.appliedRevision === 2 &&
      !p.schedule.enabled &&
      p.latestJob?.failure === 'schedule_changed',
    'paused before an offline Node received its input',
  )
  const paused = await requests()
  await docker(['start', container])
  await compose(['restart', 'worker'])
  await until(
    () => json('GET', '/api/nodes'),
    (r) => r.nodes.some((n) => n.teamId === teamId && n.online),
    'reconnected paused collector',
  )
  await delay(6600)
  assert.deepEqual(await requests(), paused)
  assert.equal((await progress()).rule.cursor, 'after-schedule')
  await docker(['stop', container])
  await json('PUT', rulePath + '/schedule', { enabled: true, everySeconds: 3, expectedRevision: 2 })
  const waiting = await until(
    progress,
    (p) => p.schedule.appliedRevision === 3 && p.latestJob?.state === 'waiting',
    'second offline scheduled read',
  )
  const manual = await json('POST', rulePath + '/sync')
  assert.equal(manual.jobId, waiting.latestJob.id)
  await json('PUT', rulePath + '/schedule', {
    enabled: false,
    everySeconds: 3,
    expectedRevision: 3,
  })
  await until(
    progress,
    (p) => p.schedule.appliedRevision === 4 && p.latestJob.state === 'waiting',
    'explicit manual read survives a schedule pause',
  )
  await docker(['start', container])
  await until(
    progress,
    (p) => p.latestJob.id === manual.jobId && p.latestJob.state === 'complete',
    'single manually requested read',
  )
  assert.equal((await requests()).length, paused.length + 1)
  assert.equal(await taskCount(), initialTasks)
  return {
    configuredFromWorkbench: true,
    browserClosedBeforeWorkerStarted: true,
    seconds: 3,
    scheduledReadFrom: 'after-update',
    committedCursor: 'after-schedule',
    workflow: first.lastTick.workflowId,
    run: first.lastTick.runId,
    historyEvents: history.events.length,
    pausedRevision: 2,
    extraReadsAfterReconnect: 0,
    readsAfterExplicitManualRequest: 1,
    businessTasksCreated: 0,
  }
}
