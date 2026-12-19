import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  createBroadcastNotificationAdapter,
  createLocalNotificationAdapter,
} from '@teloa/harness-solaris/orchestration'
import { createImApproval } from '../src/core/approval.ts'
import type { ApprovalOutcome, ApprovalRequestEvent, AskUserQuestionAnswer } from '../src/core/runtime-types.ts'
import * as imGateway from '../src/index.ts'
import { agentWith, approvalHarness, click, recordingCardAdapter, until } from './approval-fakes.ts'
import { fakeCredentials, withTemp } from './im-fakes.ts'
import { createFakeWorkPort } from './work-fakes.ts'

const req = {
  agent: agentWith('{"command":"ls"}', 'call-1', 'sess-1'),
  callId: 'call-1',
  toolName: 'bash',
} as unknown as ApprovalRequestEvent

test('12. 审批旁路竞速：IM 先发卡，next() 到达工作台桩；工作台先拒则撤 IM 卡片', async () => {
  const order: string[] = []
  const { deps, tg } = approvalHarness()
  const im = createImApproval(deps)
  const outcome = await im.answerer(req, async () => {
    order.push(`workbench(cards=${tg.cards.length})`)
    return 'rejected'
  })
  assert.deepEqual(order, ['workbench(cards=1)'])
  assert.equal(outcome, 'rejected')
  assert.deepEqual(tg.edits.map(row => row.text), ['已在网页处理'])
})

async function mount(
  root: string,
  options: { webServer?: { port: number }; broadcast?: ReturnType<typeof createBroadcastNotificationAdapter> } = {},
) {
  const dir = join(root, 'im-gateway')
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 'channels.json'),
    JSON.stringify({
      channels: [
        { channelId: 'telegram', kind: 'telegram', enabled: true, createdAt: '2026-09-26T00:00:00.000Z' },
      ],
    }),
  )
  await writeFile(
    join(dir, 'im-bindings.json'),
    JSON.stringify({
      bindings: [
        {
          channelId: 'telegram',
          imUserId: 'u1',
          ownerId: 'local:teloa-owner',
          displayName: '张三',
          boundAt: '2026-09-26T00:00:00.000Z',
          target: { kind: 'assistant' },
          chatId: '100',
        },
      ],
    }),
  )
  const tg = recordingCardAdapter('telegram')
  const teloaWork = createFakeWorkPort({
    runtimeRoot: root,
    ...(options.broadcast ? { broadcast: options.broadcast } : {}),
  })
  const workbench = {
    approval: [] as ((o: ApprovalOutcome) => void)[],
    questions: [] as ((a: AskUserQuestionAnswer) => void)[],
  }
  const attached = imGateway.attachImGateway({
    work: teloaWork.work,
    credentials: fakeCredentials().credentials,
    ...(options.webServer ? { workbenchPort: () => options.webServer!.port } : {}),
    createAdapter: () => tg.adapter,
  })
  await until(() => tg.state.handler !== undefined, 'IM 渠道启动并挂上入站处理器')
  const askApproval = () =>
    attached.approvalAnswerer(req, () => new Promise<ApprovalOutcome>(resolve => { workbench.approval.push(resolve) }))
  const askQuestion = () =>
    attached.questionAnswerer(
      { questions: [{ id: 'q', question: '选哪个？', options: [{ label: '甲' }, { label: '乙' }] }] },
      () => new Promise<AskUserQuestionAnswer>(resolve => { workbench.questions.push(resolve) }),
    )
  return { tg, teloaWork, attached, workbench, askApproval, askQuestion }
}

test('12. 装载：IM 按钮经真实入站链裁决；非绑定者点击被拒，绑定者批准生效', () =>
  withTemp(async root => {
    const { tg, attached, workbench, askApproval } = await mount(root)
    const result = askApproval()
    await until(() => tg.cards.length > 0 && workbench.approval.length > 0, 'IM 发卡且 next() 到达工作台')
    assert.equal(tg.cards.length, 1)
    assert.equal(tg.cards[0]!.chatId, '100')
    await tg.state.handler!(click({ callbackId: tg.cards[0]!.card.callbackId, sender: { imUserId: 'u9', displayName: '李四' } }))
    assert.match(tg.acks[0]!.text!, /无权/)
    await tg.state.handler!(click({ callbackId: tg.cards[0]!.card.callbackId, value: 'approve' }))
    assert.equal(await result, 'allowed-once')
    assert.deepEqual(tg.edits.map(row => row.text), ['已批准（IM）'])
    await attached.dispose()
  }))

test('12. 装载：绑定者私聊回复编号即回答提问', () =>
  withTemp(async root => {
    const { tg, attached, workbench, askQuestion } = await mount(root)
    const result = askQuestion()
    await until(() => tg.sent.length > 0 && workbench.questions.length > 0, 'IM 发出提问且 next() 到达工作台')
    assert.match(tg.sent[0]!.text, /选哪个？/)
    await tg.state.handler!({
      channelId: 'telegram',
      chatId: '100',
      chatKind: 'direct',
      messageId: 'r1',
      sender: { imUserId: 'u1', displayName: '张三' },
      text: '1',
      mentions: [],
      media: [],
      at: '2026-09-26T00:00:00.000Z',
      raw: {},
    })
    assert.deepEqual(await result, { answers: [{ id: 'q', selected: ['甲'] }] })
    await attached.dispose()
  }))

test('停用渠道 → 停渠道前撤下待决审批卡（停用文案），不裁决；工作台仍可答', () =>
  withTemp(async root => {
    const { tg, teloaWork, attached, workbench, askApproval } = await mount(root)
    const result = askApproval()
    await until(() => tg.cards.length > 0 && workbench.approval.length > 0, 'IM 发卡且 next() 到达工作台')
    await teloaWork.dispatchExtension(
      'im/channels/disable',
      { requestId: '5f0c3a52-6b1e-4d8a-9f2b-1c3d4e5f6a7b', channelId: 'telegram' },
      new AbortController().signal,
    )
    assert.deepEqual(tg.edits.map(row => row.text), ['渠道已停用，请到工作台处理'])
    workbench.approval[0]!('rejected')
    assert.equal(await result, 'rejected')
    await attached.dispose()
  }))

test('L1 释放：先撤全部待决卡与提问（停止文案），再停渠道；不裁决、工作台仍可答', () =>
  withTemp(async root => {
    const { tg, attached, workbench, askApproval } = await mount(root)
    const order: string[] = []
    const stop = tg.adapter.stop.bind(tg.adapter)
    tg.adapter.stop = async () => {
      order.push('stop')
      await stop()
    }
    const edit = tg.adapter.editMessage!.bind(tg.adapter)
    tg.adapter.editMessage = async (chatId, messageId, text) => {
      order.push('edit:' + text)
      await edit(chatId, messageId, text)
    }
    const result = askApproval()
    await until(() => tg.cards.length > 0 && workbench.approval.length > 0, 'IM 发卡且 next() 到达工作台')
    await attached.dispose()
    assert.deepEqual(order, ['edit:IM 通道已停止，请到工作台处理', 'stop'])
    workbench.approval[0]!('rejected')
    assert.equal(await result, 'rejected')
  }))

test('L2 过期／高危命令文案附工作台链接', () =>
  withTemp(async root => {
    assert.equal(imGateway.workbenchUrlOf({ port: 3100 }), 'http://127.0.0.1:3100/')
    assert.equal(imGateway.workbenchUrlOf({ port: 0 }), undefined)
    assert.equal(imGateway.workbenchUrlOf(undefined), undefined)
    const withServer = await mount(root, { webServer: { port: 3100 } })
    await withServer.tg.state.handler!({
      channelId: 'telegram',
      chatId: '100',
      chatKind: 'direct',
      messageId: 'k1',
      sender: { imUserId: 'u1', displayName: '张三' },
      text: '/设置密钥 abc',
      mentions: [],
      media: [],
      at: '2026-09-26T00:00:00.000Z',
      raw: {},
    })
    assert.match(withServer.tg.sent.at(-1)!.text, /请到工作台完成[^\n]*\nhttp:\/\/127\.0\.0\.1:3100\/$/)
    await withServer.attached.dispose()
  }))

test('功能验证：IM 通知适配器挂到宿主广播上，释放后摘除', () =>
  withTemp(async root => {
    const warns: unknown[][] = []
    const broadcast = createBroadcastNotificationAdapter(
      createLocalNotificationAdapter({ info() {} }),
      { warn: (...values: unknown[]) => { warns.push(values) } },
    )
    const { tg, attached } = await mount(root, { broadcast, webServer: { port: 3100 } })
    const input = {
      idempotencyKey: 'notification:v1:' + 'b'.repeat(64),
      ownerId: 'local:teloa-owner',
      claimId: 'c',
      planId: 'p',
      taskId: 'task-1',
      runId: 'run-1',
      policy: 'failure' as const,
      conclusion: 'execution-failed' as const,
    }
    assert.equal(broadcast.channel, 'local-log')
    assert.deepEqual(await broadcast.deliver(input, new AbortController().signal), {
      receiptId: 'broadcast:' + input.idempotencyKey,
    })
    assert.deepEqual(tg.sent.map(row => [row.chatId, row.text]), [
      ['100', '任务运行失败\ntask task-1\nrun run-1\nhttp://127.0.0.1:3100/'],
    ])
    assert.equal(warns.length, 0)
    await attached.dispose()
    await broadcast.deliver(input, new AbortController().signal)
    assert.equal(tg.sent.length, 1, '释放后不再推送')
  }))
