import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createSessionBrowserStopReader,
  readSessionBrowserStopState,
} from '../../../packages/teloa/workbench/src/client/conversation/inspection/session-browser-stop.ts'

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

test('等待绑定时的旧响应和切换会话的旧响应都不能恢复警告', async () => {
  let eligible = true,
    event = () => {}
  const pending: Array<(value: unknown) => void> = []
  const reader = createSessionBrowserStopReader(
    () => new Promise((resolve) => pending.push(resolve)),
    (listener) => {
      event = listener
      return () => {}
    },
    () => eligible,
  )
  const off = reader.attach()
  eligible = false
  event()
  assert.equal(reader.getSnapshot().checking, false)
  eligible = true
  event()
  assert.equal(pending.length, 2)
  pending.shift()!({ state: 'isolated' })
  await tick()
  assert.equal(reader.getSnapshot().status, 'loading')
  pending.shift()!({ state: 'unconfirmed' })
  await tick()
  assert.equal(reader.getSnapshot().status, 'unconfirmed')
  eligible = false
  event()
  assert.equal(reader.getSnapshot().status, 'loading')
  eligible = true
  event()
  eligible = false
  event()
  pending.shift()!({ state: 'isolated' })
  await tick()
  assert.equal(reader.getSnapshot().status, 'loading')
  off()
})
test('关闭状态严格读取当前状态，畸形响应不能当作已关闭', () => {
  for (const state of ['ready', 'unconfirmed', 'isolated'])
    assert.equal(readSessionBrowserStopState({ state }), state)
  for (const value of [null, {}, [], { state: 'closed' }, { state: 'ready', notice: 'old' }])
    assert.throws(() => readSessionBrowserStopState(value))
})

test('初次读取、原生变化与手动重查；请求失败保留可重试状态', async () => {
  let event = () => {},
    reads = 0,
    reply: unknown = { state: 'unconfirmed' },
    fail = false
  const reader = createSessionBrowserStopReader(
    async () => {
      reads++
      if (fail) throw Error('offline')
      return reply
    },
    (listener) => {
      event = listener
      return () => {
        event = () => {}
      }
    },
    () => true,
  )
  const off = reader.attach()
  await tick()
  assert.equal(reader.getSnapshot().status, 'unconfirmed')
  assert.equal(reads, 1)
  reply = { state: 'isolated' }
  event()
  await tick()
  assert.equal(reader.getSnapshot().status, 'isolated')
  fail = true
  await reader.check()
  assert.equal(reader.getSnapshot().status, 'failed')
  fail = false
  reply = { state: 'ready' }
  await reader.check()
  assert.equal(reader.getSnapshot().status, 'ready')
  off()
  event()
  await tick()
  assert.equal(reads, 4)
})

test('事件突发合并到一次后续读取，卸载后旧请求不污染重新挂载', async () => {
  let event = () => {},
    reads = 0
  const pending: Array<(value: unknown) => void> = []
  const reader = createSessionBrowserStopReader(
    () => {
      reads++
      return new Promise((resolve) => pending.push(resolve))
    },
    (listener) => {
      event = listener
      return () => {
        event = () => {}
      }
    },
    () => true,
  )
  const off = reader.attach()
  event()
  event()
  event()
  assert.equal(reads, 1)
  pending.shift()!({ state: 'unconfirmed' })
  await tick()
  assert.equal(reads, 2)
  off()
  const offNext = reader.attach()
  assert.equal(reads, 3)
  pending.shift()!({ state: 'isolated' })
  await tick()
  assert.equal(reader.getSnapshot().status, 'loading')
  pending.shift()!({ state: 'ready' })
  await tick()
  assert.equal(reader.getSnapshot().status, 'ready')
  offNext()
})

test('挂起读取失败时丢弃已合并的旧活动，保留失败提示供下一次明确重查', async () => {
  let event = () => {},
    reads = 0,
    reject!: (error: Error) => void
  const reader = createSessionBrowserStopReader(
    () => {
      reads++
      return reads === 1
        ? new Promise((_resolve, fail) => {
            reject = fail
          })
        : Promise.resolve({ state: 'ready' })
    },
    (listener) => {
      event = listener
      return () => {
        event = () => {}
      }
    },
    () => true,
  )
  const off = reader.attach()
  event()
  event()
  assert.equal(reads, 1)
  reject(new TypeError('Load failed'))
  await tick()
  assert.equal(reads, 1, '失败不得直接重放挂起期间已经合并的旧活动')
  assert.deepEqual(reader.getSnapshot(), { status: 'failed', checking: false })
  await reader.check()
  assert.equal(reads, 2)
  assert.equal(reader.getSnapshot().status, 'ready')
  event()
  await tick()
  assert.equal(reads, 3, '新的活动仍可以触发正常读取')
  off()
})
