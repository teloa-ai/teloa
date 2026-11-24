import assert from 'node:assert/strict'
import { createInterface } from 'node:readline/promises'
import { test } from 'node:test'
import { dailyWorkFixture } from './fixture.mjs'

// Keep the isolated platform available while the tester operates the mobile screen reader.
test('verify the business receipts from the mobile screen-reader session', async (t) => {
  const f = await dailyWorkFixture(t)
  const port = new URL(f.base).port
  const chat = f.base + '/#conversation=' + f.chat.id + '&message=' + f.reply.id
  console.log('在专用 Android 测试设备开启 TalkBack。使用 USB 或模拟器转发本次本地测试端口。')
  console.log('adb reverse tcp:' + port + ' tcp:' + port)
  console.log('对话入口 ' + chat)
  console.log('测试登录密码为 synthetic owner')
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  const stop = new AbortController()
  terminal.once('SIGINT', () => stop.abort())
  try {
    await terminal.question('按验收说明办完五项操作后按 Enter 核对结果。\n', {
      signal: stop.signal,
    })
  } finally {
    terminal.close()
  }
  const created = await f.json('GET', f.messageTasks)
  assert.equal(created.total, 1)
  const task = await f.json('GET', '/api/work/tasks/' + created.items[0].id)
  assert.equal(task.sourceMessageId, f.reply.id)
  assert.equal(task.state, 'awaiting-review')
  assert.equal(f.target.calls(f.approval.operationId).filter((c) => c.method === 'POST').length, 1)
  const report = await f.json('GET', f.delivery + '/versions/1')
  assert.equal(report.id, f.report.reportId)
  assert.equal(report.version, 1)
  assert.equal(report.status, 'accepted')
  assert.ok(report.decisions[0]?.reason.trim())
  assert.equal(report.report.evidence[0].digest, f.file.digest)
  console.log('原消息派活一项，工单一次写入，验收已绑定第一版报告和签收证据。')
  console.log('移除本次测试转发')
  console.log('adb reverse --remove tcp:' + port)
})
