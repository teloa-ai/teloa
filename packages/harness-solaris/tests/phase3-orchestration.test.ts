import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { ModelEvent, ModelRequest, ProviderProtocol, UsageView } from 'solaris-agent'
import {
  SolarisGroupOrchestrator,
  SolarisHitlCoordinator,
  SolarisPlanScheduler,
  SolarisRuntime,
  SolarisTaskRunExecutor,
  SolarisTwinRuntime,
  TELOA_PROFILE_IDS,
  TeloaCredentialStore,
  TeloaModelCatalog,
  createTaskRunSettlePolicy,
  createTeloaResolveSpawn,
  extractProjectMemories,
  generateConversationTitle,
  suggestNextUserInput,
  type DeliveryReviewAuditRecord,
  type TaskRunExecutionOutcome,
} from '../src/index.ts'

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'teloa-solaris-p3-'))
  try {
    await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function replyResult(text: string): ModelEvent {
  return {
    type: 'result',
    text,
    stop: 'stop',
    usage: { input: 100, output: 30, cacheRead: 40 },
    finalFields: ['input', 'output', 'cacheRead'],
  }
}

async function createBaseEnv(
  dir: string,
  responder: (request: ModelRequest, index: number) => AsyncIterable<ModelEvent>,
  runtimeOverrides: Partial<ConstructorParameters<typeof SolarisRuntime>[0]> = {},
) {
  const credHome = join(dir, 'home')
  const keyDir = join(dir, 'keys')
  const workspace = join(dir, 'ws')
  await mkdir(workspace, { recursive: true })

  const credentials = new TeloaCredentialStore({
    credentialsHome: credHome,
    keyring: undefined,
    keyDir,
    env: {},
  })
  await credentials.open()
  await credentials.setSecret('DEEPSEEK_API_KEY', 'sk-deepseek-p3-test-123456')

  const catalog = new TeloaModelCatalog({ runtimeRoot: dir, credentials })
  await catalog.load()
  await catalog.setDefaultModel('deepseek/deepseek-chat')

  let idx = 0
  const requests: ModelRequest[] = []
  const protocol: ProviderProtocol = {
    async *stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
      const n = idx++
      requests.push(request)
      request.onTransportConfirmed?.()
      for await (const ev of responder(request, n)) {
        if (signal.aborted) return
        yield ev
      }
    },
  }

  const runtime = new SolarisRuntime({
    runtimeRoot: dir,
    workspaceRoot: workspace,
    credentials,
    modelCatalog: catalog,
    protocol,
    ...runtimeOverrides,
  })
  await runtime.start()

  return {
    credentials,
    catalog,
    runtime,
    requests,
    async dispose() {
      await runtime.close()
      await credentials.close()
    },
  }
}

test('Phase 3.1: SolarisTaskRunExecutor + Delivery Review onBeforeSettle bounces incomplete draft and publishes revised artifact', async () => {
  await withTempDir(async dir => {
    const audits: DeliveryReviewAuditRecord[] = []
    const published: TaskRunExecutionOutcome[] = []
    const usages: UsageView[] = []
    let draftRound = 0

    const settlePolicy = createTaskRunSettlePolicy({
      onAudit: record => {
        audits.push(record)
      },
    })

    const env = await createBaseEnv(
      dir,
      request =>
        (async function* () {
          // Identify sideband Delivery Review probe via responseFormat
          if (request.payload.responseFormat?.type === 'json_schema') {
            if (draftRound === 1) {
              yield replyResult(
                JSON.stringify({
                  pass: false,
                  summary: 'Draft missing Q4 numbers',
                  issues: ['Include verified Q4 revenue breakdown before settling.'],
                }),
              )
            } else {
              yield replyResult(
                JSON.stringify({
                  pass: true,
                  summary: 'All goal items verified.',
                  issues: [],
                }),
              )
            }
            return
          }
          draftRound++
          if (draftRound === 1) {
            yield replyResult('Initial draft without Q4 breakdown.')
          } else {
            yield replyResult('Revised final report with verified Q4 revenue breakdown: $1.2M.')
          }
        })(),
      { onBeforeTaskRunSettle: settlePolicy },
    )

    try {
      const executor = new SolarisTaskRunExecutor({
        runtime: env.runtime,
        publishDeliverable: outcome => {
          published.push(outcome)
        },
        recordUsage: (_runId, usage) => {
          usages.push(usage)
        },
      })

      const outcome = await executor.executeRun({
        runId: 'run-q4-01',
        taskId: 'task-q4-01',
        ownerId: 'owner-1',
        roleId: 'role-finance',
        goal: 'Produce Q4 revenue breakdown report',
        prompt: 'Write the Q4 revenue report.',
        maxSessionTokens: 50_000,
      })

      assert.equal(outcome.status, 'completed')
      assert.ok(outcome.outputText.includes('$1.2M'))
      assert.equal(draftRound, 2)
      assert.equal(audits.length, 2)
      assert.equal(audits[0]?.passed, false)
      assert.equal(audits[1]?.passed, true)
      assert.equal(published.length, 1)
      assert.equal(usages.length, 1)

      // Verify startup crash recovery reopens durable TaskRun session cleanly
      const recovery = await executor.recoverActiveRuns([
        { runId: 'run-q4-01', sessionId: outcome.sessionId },
      ])
      assert.equal(recovery[0]?.recovered, true)
    } finally {
      await env.dispose()
    }
  })
})

test('Phase 3.2: Multi-agent conversation_delegate governed by createTeloaResolveSpawn + TaskBoard tree visibility', async () => {
  await withTempDir(async dir => {
    const authorizedSpawns: Array<{ childId: string; metadata?: Record<string, unknown> | null | undefined }> = []

    const resolveSpawn = createTeloaResolveSpawn({
      maxChildrenPerSession: 4,
      onSpawnAuthorized: (ctx, res) => {
        authorizedSpawns.push({ childId: ctx.childConversationId, metadata: res.metadata })
      },
    })

    let parentCalls = 0
    const env = await createBaseEnv(
      dir,
      request =>
        (async function* () {
          const sys = request.payload.messages[0]?.content ?? ''
          if (sys.includes('focused specialist sub-conversation')) {
            yield replyResult('Specialist findings: latency dropped 42%.')
            return
          }
          parentCalls++
          if (parentCalls === 1) {
            yield {
              type: 'result',
              text: '',
              stop: 'tools',
              toolCalls: [
                {
                  id: 'tb1',
                  name: 'task_board',
                  arguments: JSON.stringify({
                    action: 'update',
                    items: [{ id: 'step-1', title: 'Audit latency', status: 'in_progress' }],
                  }),
                },
                {
                  id: 'del1',
                  name: 'conversation_spawn',
                  arguments: JSON.stringify({
                    profileId: TELOA_PROFILE_IDS.specialist,
                    prompt: 'Measure p99 latency after Solaris migration.',
                  }),
                },
              ],
            }
            return
          }
          if (parentCalls === 2) {
            yield {
              type: 'result',
              text: '',
              stop: 'tools',
              toolCalls: [
                {
                  id: 'tb2',
                  name: 'task_board',
                  arguments: JSON.stringify({
                    action: 'update',
                    items: [{ id: 'step-1', title: 'Audit latency', status: 'done' }],
                  }),
                },
              ],
            }
            return
          }
          yield replyResult('Parent summary: specialist confirmed 42% latency drop.')
        })(),
      { resolveSpawn },
    )

    try {
      const session = await env.runtime.createSession({
        sessionId: 'sess-p3-delegate',
        profileId: TELOA_PROFILE_IDS.assistant,
        metadata: { ownerId: 'owner-1', roleId: 'role-lead', runId: 'run-lead' },
      })
      const main = session.getConversation('main')!
      await main.submit('Investigate latency with a specialist')
      await main.whenIdle()

      assert.equal(authorizedSpawns.length, 1)
      assert.equal(authorizedSpawns[0]?.metadata?.isSubagent, true)
      assert.equal(authorizedSpawns[0]?.metadata?.ownerId, 'owner-1')
      assert.equal(authorizedSpawns[0]?.metadata?.roleId, 'role-lead')

      const board = session.taskBoard('main')
      assert.ok(board)
      assert.equal(board.items[0]?.status, 'done')
    } finally {
      await env.dispose()
    }
  })
})

test('Phase 3.3: SolarisGroupOrchestrator strict routing + postToInbox coalescing + PlanScheduler + TwinRuntime', async () => {
  await withTempDir(async dir => {
    const env = await createBaseEnv(
      dir,
      request =>
        (async function* () {
          const sys = request.payload.messages[0]?.content ?? ''
          if (sys.includes('semantic group message router')) {
            yield {
              type: 'result',
              text: '',
              stop: 'tools',
              toolCalls: [
                {
                  id: 'route-1',
                  name: 'submit_turn_output',
                  arguments: JSON.stringify({
                    action: 'assign_task',
                    targetEmployeeIds: ['emp-analyst', 'hallucinated-id'],
                    rationale: 'Analyst owns weekly revenue metrics.',
                    taskGoal: 'Compile weekly GMV summary for leadership group.',
                  }),
                },
              ],
            }
            return
          }
          yield replyResult('Weekly GMV summary compiled and ready.')
        })(),
    )

    try {
      const executor = new SolarisTaskRunExecutor({ runtime: env.runtime })
      const orchestrator = new SolarisGroupOrchestrator({
        runtime: env.runtime,
        taskExecutor: executor,
      })

      const routed = await orchestrator.handleMessage({
        ownerId: 'owner-1',
        groupId: 'grp-leadership',
        groupName: 'Leadership',
        messageId: 'msg-100',
        senderName: 'Alice',
        text: 'Can someone compile this week GMV summary?',
        candidates: [
          { id: 'emp-analyst', name: 'Data Analyst', responsibilities: 'GMV, KPIs, revenue dashboards' },
          { id: 'emp-writer', name: 'Copywriter', responsibilities: 'Marketing copy' },
        ],
      })

      assert.equal(routed.decision.action, 'assign_task')
      // Hallucinated employee ID must be stripped by whitelist guard
      assert.deepEqual(routed.decision.targetEmployeeIds, ['emp-analyst'])
      assert.equal(routed.taskRuns.length, 1)
      assert.equal(routed.taskRuns[0]?.status, 'completed')

      // Follow-up coalescing inbox event on the run session
      const runId = routed.taskRuns[0]!.runId
      const inbox1 = await orchestrator.postFollowupToRun({
        runId,
        source: 'teloa:group:grp-leadership',
        content: 'New addendum from Alice: include refund rate.',
        coalesceKey: 'group-followup',
        wake: 'never',
      })
      const inbox2 = await orchestrator.postFollowupToRun({
        runId,
        source: 'teloa:group:grp-leadership',
        content: 'Updated addendum from Alice: include refund rate + net margin.',
        coalesceKey: 'group-followup',
        wake: 'never',
      })
      assert.equal(inbox1.status, 'queued')
      assert.equal(inbox2.coalesced, true)

      // PlanScheduler tick triggers due occurrence once
      const settledPlans: string[] = []
      let claimed = false
      const scheduler = new SolarisPlanScheduler({
        executor,
        claimDueOccurrences: async () => {
          if (claimed) return []
          claimed = true
          return [
            {
              occurrenceId: 'occ-1',
              planId: 'plan-weekly',
              runInput: {
                runId: 'run-plan-1',
                taskId: 'task-plan-1',
                ownerId: 'owner-1',
                goal: 'Weekly digest',
                prompt: 'Generate weekly digest.',
              },
            },
          ]
        },
        onOccurrenceSettled: occ => {
          settledPlans.push(occ.occurrenceId)
        },
      })
      const fired = await scheduler.tick()
      assert.equal(fired, 1)
      assert.deepEqual(settledPlans, ['occ-1'])

      // TwinRuntime AutoDream inbox wakeup
      const twin = new SolarisTwinRuntime({ runtime: env.runtime, ownerId: 'owner-1' })
      const dream = await twin.enqueueAutoDreamConsolidation({
        dayKey: '2026-12-18',
        summary: 'Consolidate today’s 3 completed tasks into owner habits.',
        wake: 'always',
      })
      assert.equal(dream.woke, true)
      await twin.waitForIdle()
    } finally {
      await env.dispose()
    }
  })
})

test('Phase 3.4: sideband-services (probe suggestions & memory extraction, sideband title meta) and SolarisHitlCoordinator', async () => {
  await withTempDir(async dir => {
    let askStep = 0
    const env = await createBaseEnv(dir, request =>
      (async function* () {
        if (request.payload.responseFormat?.type === 'json_schema') {
          const schemaProps = Object.keys(
            (request.payload.responseFormat.schema.properties as Record<string, unknown>) ?? {},
          )
          if (schemaProps.includes('suggestions')) {
            yield replyResult(JSON.stringify({ suggestions: ['Export PDF', 'Share with team'] }))
            return
          }
          if (schemaProps.includes('memories')) {
            yield replyResult(
              JSON.stringify({
                memories: [
                  { topic: 'Architecture', fact: 'Teloa uses solaris-agent v1.5 natively', confidence: 'high' },
                ],
              }),
            )
            return
          }
        }
        const lastMsg = request.payload.messages.at(-1)?.content ?? ''
        if (lastMsg.includes('Generate a concise, descriptive title')) {
          yield replyResult('Solaris 核心迁移计划')
          return
        }
        if (lastMsg.includes('Ask me before proceeding')) {
          askStep++
          if (askStep === 1) {
            yield {
              type: 'result',
              text: '',
              stop: 'tools',
              toolCalls: [
                {
                  id: 'ask-hitl-1',
                  name: 'ask_user',
                  arguments: JSON.stringify({ question: 'Proceed with release?' }),
                },
              ],
            }
            return
          }
          yield replyResult('Proceeding as confirmed.')
          return
        }
        yield replyResult('Acknowledged Solaris migration context.')
      })(),
    )

    const hitl = new SolarisHitlCoordinator(env.runtime)
    hitl.start()

    try {
      const session = await env.runtime.createSession({ sessionId: 'sess-p3-sideband' })
      const main = session.getConversation('main')!
      await main.submit('We are migrating Teloa natively onto solaris-agent v1.5.')
      await main.whenIdle()

      const msgCountBefore = main.messagesPage({ limit: 50 }).totalMessages

      // 1) probe() suggestions
      const suggestions = await suggestNextUserInput(session)
      assert.deepEqual(suggestions, ['Export PDF', 'Share with team'])

      // 2) probe() project memory extraction
      const memories = await extractProjectMemories(session, { projectName: 'Teloa' })
      assert.equal(memories.length, 1)
      assert.equal(memories[0]?.topic, 'Architecture')

      // 3) sideband() automatic conversation title persisted in meta.teloa.title
      const titled = await generateConversationTitle(session)
      assert.equal(titled.title, 'Solaris 核心迁移计划')
      assert.equal(titled.outcome.committed, true)
      const convMeta = main.record().meta?.teloa as { title?: string } | undefined
      assert.equal(convMeta?.title, 'Solaris 核心迁移计划')

      // Neither probe() nor sideband() mutated conversation message history!
      assert.equal(main.messagesPage({ limit: 50 }).totalMessages, msgCountBefore)

      // 4) SolarisHitlCoordinator bridges ask_user into live attention list and resolves
      const notified: string[] = []
      const unsub = hitl.subscribe(async item => {
        if (item.status === 'pending') {
          notified.push(item.summary)
          assert.equal(hitl.listPending({ sessionId: 'sess-p3-sideband' }).length, 1)
          await hitl.resolve(item.sessionId, item.interactionId, {
            kind: 'ask_user',
            answer: 'Yes, proceed',
          })
        }
      })

      await main.submit('Ask me before proceeding')
      await main.whenIdle()
      unsub()

      assert.deepEqual(notified, ['Proceed with release?'])
      assert.equal(hitl.listPending({ sessionId: 'sess-p3-sideband' }).length, 0)
    } finally {
      hitl.stop()
      await env.dispose()
    }
  })
})
