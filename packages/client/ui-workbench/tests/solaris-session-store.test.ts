import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SolarisSessionStore,
  computeKvCacheHitRate,
  initialSolarisSessionState,
  reduceSolarisWatchEvent,
} from '../src/client/solaris/SolarisSessionStore.ts'
import { BindingClient } from '../src/client/binding-client.ts'
import type { SolarisApiClient, SolarisWatchEvent } from '../src/client/platform/rpc-client.ts'

test('Solaris WatchEvent 归约器完整覆盖 19 类事件、partialOutput、HITL 与 KV Cache 统计', () => {
  let state = initialSolarisSessionState('sess-1')

  const events: SolarisWatchEvent[] = [
    { type: 'turn_started', turnId: 't1', userText: '分析季度营收' },
    { type: 'assistant_reasoning_delta', turnId: 't1', delta: '先查业务表' },
    { type: 'tool_call_started', turnId: 't1', callId: 'c1', toolName: 'teloa_business_query', lane: 'read_parallel', args: { table: 'revenue' } },
    { type: 'tool_call_progress', turnId: 't1', callId: 'c1', progress: '已读取 120 行' },
    { type: 'tool_call_completed', turnId: 't1', callId: 'c1', output: { rows: 120 } },
    { type: 'interaction_requested', interactionId: 'i1', kind: 'tool_approval', payload: { toolName: 'write_file', summary: '写入周报.md' } },
    { type: 'interaction_resolved', interactionId: 'i1' },
    { type: 'task_board_updated', items: [{ id: 'tb1', title: '核对数据', status: 'done' }] },
    { type: 'conversation_spawned', childConversationId: 'sub-1', parentConversationId: 'main', profileKey: 'teloa-specialist', title: '数据分析子代理' },
    { type: 'compaction_started', turnId: 't1' },
    { type: 'compaction_completed', turnId: 't1' },
    { type: 'retry_scheduled', turnId: 't1', reason: 'rate-limit', attempt: 1 },
    { type: 'inbox_updated', count: 2 },
    { type: 'limits_updated', limits: { maxSteps: 40 } },
    { type: 'assistant_text_delta', turnId: 't1', delta: '本季度营收增长 18%' },
    { type: 'turn_completed', turnId: 't1', usage: { input: 2000, cacheRead: 8000, cacheWrite: 500, output: 300, reasoning: 150 } },
  ]

  for (const ev of events) {
    state = reduceSolarisWatchEvent(state, ev)
  }

  assert.equal(state.status, 'idle')
  assert.equal(state.turns.length, 1)
  assert.equal(state.turns[0]!.reasoningText, '先查业务表')
  assert.equal(state.turns[0]!.assistantText, '本季度营收增长 18%')
  assert.equal(state.turns[0]!.toolCalls[0]!.status, 'completed')
  assert.equal(state.turns[0]!.toolCalls[0]!.lane, 'read_parallel')
  assert.equal(state.interactions[0]!.status, 'resolved')
  assert.equal(state.taskBoard.length, 1)
  assert.equal(state.subagents.length, 2)
  assert.equal(state.compacting, false)
  assert.equal(state.inboxCount, 2)
  assert.equal(computeKvCacheHitRate(state.usage), 80)

  // Solaris v1.5.0: turn_cancelled preserves partialOutput
  state = reduceSolarisWatchEvent(state, { type: 'turn_started', turnId: 't2', userText: '继续写完' })
  state = reduceSolarisWatchEvent(state, { type: 'assistant_text_delta', turnId: 't2', delta: '第一段草稿…' })
  state = reduceSolarisWatchEvent(state, { type: 'turn_cancelled', turnId: 't2', partialOutput: '第一段草稿…（已截断保存）' })
  assert.equal(state.turns[1]!.status, 'cancelled')
  assert.equal(state.turns[1]!.partialOutput, '第一段草稿…（已截断保存）')

  // turn_failed + error
  state = reduceSolarisWatchEvent(state, { type: 'turn_started', turnId: 't3' })
  state = reduceSolarisWatchEvent(state, { type: 'turn_failed', turnId: 't3', code: 'model-error', message: '模型超时' })
  assert.equal(state.turns[2]!.status, 'failed')
  assert.equal(state.turns[2]!.errorCode, 'model-error')

  state = reduceSolarisWatchEvent(state, { type: 'error', message: '流中断' })
  assert.equal(state.error, '流中断')
})

test('SolarisSessionStore.toWorkPort 与 BindingClient 原生对接会话目录和创建流程', async () => {
  const created: string[] = []
  const mockApi: SolarisApiClient = {
    getModels: async () => ({ defaultModel: 'deepseek/deepseek-chat', defaultEffort: null, routableProviders: ['deepseek'], missingCredentialProviders: [], groups: [], hasRunnableModel: true }),
    updateDefaultModel: async () => ({ defaultModel: 'deepseek/deepseek-chat', defaultEffort: null, routableProviders: ['deepseek'], missingCredentialProviders: [], groups: [], hasRunnableModel: true }),
    upsertProvider: async () => ({ defaultModel: null, defaultEffort: null, routableProviders: [], missingCredentialProviders: [], groups: [], hasRunnableModel: false }),
    setCredential: async () => ({ ok: true }),
    deleteCredential: async () => ({ ok: true }),
    discoverOllama: async () => ({ endpoint: 'http://127.0.0.1:11434', reachable: false, models: [] }),
    listSessions: async () => ({ sessions: created.map(sessionId => ({ sessionId, title: '会话 ' + sessionId })) }),
    createSession: async () => {
      const id = 'sol-' + (created.length + 1)
      created.push(id)
      return { sessionId: id }
    },
    getMessages: async () => ({ items: [] }),
    getTurns: async () => ({ items: [] }),
    submitDirective: async () => ({ accepted: true }),
    resolveInteraction: async () => ({ settled: true }),
    getTaskBoard: async () => ({ items: [] }),
    getContext: async () => ({ schemaVersion: 8, context: null, budget: null, compaction: null, tools: [] }),
    getUsage: async () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 }),
    getSafePoints: async () => ({ items: [] }),
    rewindSession: async () => ({ ok: true }),
    forkSession: async () => ({ sessionId: 'sol-fork' }),
    compactSession: async () => ({ ok: true }),
    probeSession: async () => ({ output: {}, rawText: '{}' }),
    watchSession: () => () => {},
  }

  const store = new SolarisSessionStore(mockApi)
  const binding = new BindingClient(store.toWorkPort('owner-1'))
  const port = store.toWorkPort('owner-1')
  const conv = await port.create({ requestId: 'req-1', title: 'Solaris 测试' })
  assert.equal(conv.sessionId, 'sol-1')
  await binding.select(conv.sessionId)
  assert.equal(binding.getSnapshot().status, 'ready')
  assert.equal(binding.getSnapshot().sessionId, 'sol-1')
  store.dispose()
})
