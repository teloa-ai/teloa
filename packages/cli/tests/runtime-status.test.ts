import assert from 'node:assert/strict'
import test from 'node:test'
import { readRuntimeActivity, assertClientReady } from '../src/runtime-status.ts'

test('Solaris 运行检查统计活动轮次与后台任务，异常值拒绝报告空闲', async () => {
  assert.deepEqual(
    await readRuntimeActivity({ activeTurns: () => 2, activeBackgroundTasks: () => 1 }),
    { turns: 2, background: 1, active: 3 },
  )
  assert.deepEqual(await readRuntimeActivity({ activeTurns: async () => 0 }), {
    turns: 0,
    background: 0,
    active: 0,
  })
  await assert.rejects(
    async () => readRuntimeActivity({ activeTurns: () => -1 }),
    /无法确认完整运行状态/,
  )
})

test('工作台客户端产物未就绪时，不得报告完整就绪', () => {
  assert.throws(() => assertClientReady({ appEntryPresent: false }), /客户端/)
  assert.doesNotThrow(() => assertClientReady({ appEntryPresent: true }))
})
