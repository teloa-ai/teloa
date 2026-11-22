import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import { sessionRoutes, type WorkbenchNotice, type WorkbenchSubscription } from '@teloa/protocol'
import { saveExecutionMessage } from '../src/domains/conversations/index.ts'
import { launch, cookieFrom } from './platform-fixture.ts'

async function* events(response: Response) {
  assert.equal(response.status, 200)
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      buffer += value
      let end
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        const json = block.split('\n').find((s) => s.startsWith('data: '))
        if (json)
          yield {
            notice: JSON.parse(json.slice(6)) as WorkbenchNotice,
            id: block
              .split('\n')
              .find((s) => s.startsWith('id: '))
              ?.slice(4),
          }
      }
    }
  } finally {
    await reader.cancel()
  }
}

test(
  'workbench multiplexes temporary text, replays committed changes and stops a revoked session',
  { timeout: 60_000 },
  async (t) => {
    const pg = await new PostgreSqlContainer('postgres:16.15-alpine').start()
    let platform = await launch(pg.getConnectionUri())
    const kill = new AbortController()
    t.after(async () => {
      kill.abort()
      try {
        await platform.stop()
      } finally {
        await pg.stop()
      }
    })
    const password = 'synthetic feed account'
    const setup = await platform.request(sessionRoutes.initialize, 'POST', {
      password,
      setupCode: await platform.ctx.identity.createSetupCode(),
    })
    const cookie = cookieFrom(setup)
    const owner = await setup.json()
    const conversation = (
      await (await platform.request('/conversations', 'POST', {}, cookie)).json()
    ).id
    const other = (await (await platform.request('/conversations', 'POST', {}, cookie)).json()).id
    const register = (conversations: string[]) =>
      platform.request('/workbench/subscriptions', 'POST', { conversations }, cookie)
    assert.equal((await register([randomUUID()])).status, 404)
    const snapshot: WorkbenchSubscription = await (
      await register([conversation, randomUUID()])
    ).json()
    assert.deepEqual(
      snapshot.conversations.map((c) => c.conversationId),
      [conversation],
    )
    assert.equal(snapshot.attention.pending, 0)
    const path =
      '/workbench/events?subscription=' + snapshot.subscriptionId + '&cursor=' + snapshot.cursor
    const secondLogin = cookieFrom(
      await platform.request(sessionRoutes.login, 'POST', { password }),
    )
    assert.equal((await platform.request(path, 'GET', undefined, secondLogin)).status, 404)
    const open = async (headers: Record<string, string> = {}) =>
      events(
        await fetch(platform.base + path, { headers: { cookie, ...headers }, signal: kill.signal }),
      )
    const stream = await open()
    const executionId = randomUUID(),
      messageId = randomUUID()
    platform.ctx.executions.updates.emit('update', {
      workspaceId: owner.workspace.id,
      userId: owner.userId,
      conversationId: conversation,
      executionId,
      update: { type: 'messageDelta', executionId, messageId, text: 'partial' },
    })
    const first = (await stream.next()).value!
    assert.equal(first.notice.type, 'text')
    assert.equal(first.id, undefined)
    async function commit(topic: string, body: string) {
      const id = randomUUID()
      await platform.ctx.database.transaction((client) =>
        saveExecutionMessage(client, {
          id,
          workspaceId: owner.workspace.id,
          conversationId: topic,
          executionId,
          role: 'assistant',
          text: body,
        }),
      )
      return id
    }
    await commit(other, 'another topic')
    const expected = await commit(conversation, 'confirmed content')
    const second = (await stream.next()).value!
    assert.ok(second.notice.type === 'change' && second.notice.change.kind === 'messageChanged')
    assert.equal(second.notice.previousCursor, snapshot.cursor)
    assert.equal(second.notice.change.messageId, expected)
    assert.equal(second.id, second.notice.cursor)
    await stream.return()
    await platform.stop()
    platform = await launch(pg.getConnectionUri())
    const last = await commit(conversation, 'committed while disconnected')
    const resumed = await open({ 'last-event-id': second.id! })
    const third = (await resumed.next()).value!
    assert.ok(third.notice.type === 'change' && third.notice.change.kind === 'messageChanged')
    assert.equal(third.notice.previousCursor, second.id)
    assert.equal(third.notice.change.messageId, last)
    const current: WorkbenchSubscription = await (await register([conversation])).json()
    assert.equal(current.conversations[0]!.lastMessageId, last)
    assert.equal(
      (await platform.request(path, 'GET', undefined, cookie, { 'last-event-id': current.cursor }))
        .status,
      400,
    )
    await platform.request(sessionRoutes.logout, 'POST', {}, cookie)
    await commit(conversation, 'must not reach revoked reader')
    assert.equal((await resumed.next()).value?.notice.type, 'reset')
    assert.equal((await resumed.next()).done, true)
    assert.equal((await platform.request(path, 'GET', undefined, cookie)).status, 401)
  },
)
