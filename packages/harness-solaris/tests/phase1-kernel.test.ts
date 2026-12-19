import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  SESSION_SCHEMA_VERSION,
  defineTool,
  type InteractionRecord,
  type ModelErrorContext,
  type ModelEvent,
  type ModelRequest,
  type ProviderProtocol,
} from 'solaris-agent'
import {
  CredentialStoreLocked,
  SolarisRuntime,
  TeloaCredentialStore,
  TeloaModelCatalog,
  createTeloaSolarisHost,
  defaultTeloaModelErrorPolicy,
  runCredentialMaintenance,
} from '../src/index.ts'
// @ts-ignore .mjs script module without .d.ts (root typecheck sets allowJs:false, package test sets allowJs:true)
import { assertTeloaReady, authorizeSession, waitForTeloaChannel } from '../../../scripts/核对宿主就绪.mjs'

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'teloa-solaris-p1-'))
  try {
    await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

type ScriptedResponder = (request: ModelRequest, callIndex: number) => AsyncIterable<ModelEvent>

function createScriptedProtocol(responder: ScriptedResponder): {
  protocol: ProviderProtocol
  calls: ModelRequest[]
} {
  const calls: ModelRequest[] = []
  const protocol: ProviderProtocol = {
    async *stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
      const idx = calls.length
      calls.push(request)
      request.onTransportConfirmed?.()
      for await (const event of responder(request, idx)) {
        if (signal.aborted) return
        yield event
      }
    },
  }
  return { protocol, calls }
}

async function* textReplyEvents(text: string, promptTokens = 120, completionTokens = 24): AsyncIterable<ModelEvent> {
  const mid = Math.max(1, Math.floor(text.length / 2))
  yield { type: 'delta', kind: 'text', text: text.slice(0, mid) }
  if (mid < text.length) {
    yield { type: 'delta', kind: 'text', text: text.slice(mid) }
  }
  yield {
    type: 'result',
    text,
    stop: 'stop',
    usage: {
      input: promptTokens,
      output: completionTokens,
      cacheRead: 64,
    },
    finalFields: ['input', 'output', 'cacheRead'],
  }
}

test('Phase 1.1: TeloaCredentialStore encrypts with file key, migrates legacy YAML, rotates, and refuses downgrade when locked', async () => {
  await withTempDir(async dir => {
    const credHome = join(dir, 'home')
    const keyDir = join(dir, 'keys')

    // Pre-populate legacy plaintext YAML to verify automatic encrypted migration & wipe
    const store1 = new TeloaCredentialStore({
      credentialsHome: credHome,
      keyring: undefined,
      keyDir,
      env: {},
    })
    await writeFile(
      join(dir, 'seed-check'),
      'ok',
    )
    const { mkdir } = await import('node:fs/promises')
    await mkdir(credHome, { recursive: true })
    await writeFile(
      join(credHome, '.credentials.yaml'),
      'refs:\n  DEEPSEEK_API_KEY: sk-legacy-secret-123456\n',
      { mode: 0o600 },
    )

    await store1.open()
    assert.equal(store1.status().tier, 'file')
    assert.equal(store1.status().fault, null)
    assert.equal(store1.resolve('DEEPSEEK_API_KEY'), 'sk-legacy-secret-123456')

    // Legacy plaintext file should be wiped/removed
    await assert.rejects(() => readFile(join(credHome, '.credentials.yaml'), 'utf8'))

    await store1.setSecret('OPENAI_API_KEY', 'sk-openai-live-987654')
    assert.ok(store1.secretValues().includes('sk-openai-live-987654'))
    await store1.close()

    // Reopen and verify persistence
    const store2 = new TeloaCredentialStore({
      credentialsHome: credHome,
      keyring: undefined,
      keyDir,
      env: {},
    })
    await store2.open()
    assert.equal(store2.resolve('DEEPSEEK_API_KEY'), 'sk-legacy-secret-123456')
    assert.equal(store2.resolve('OPENAI_API_KEY'), 'sk-openai-live-987654')
    await store2.close()

    // Rotate master key and verify data remains readable
    const rotateMsg = await runCredentialMaintenance('rotate', {
      credentialsHome: credHome,
      keyring: undefined,
      keyDir,
      env: {},
    })
    assert.match(rotateMsg, /轮换/)

    const store3 = new TeloaCredentialStore({
      credentialsHome: credHome,
      keyring: undefined,
      keyDir,
      env: {},
    })
    await store3.open()
    assert.equal(store3.resolve('OPENAI_API_KEY'), 'sk-openai-live-987654')
    await store3.close()

    // Delete key directory -> store must lock and refuse silent plaintext downgrade
    await rm(keyDir, { recursive: true, force: true })
    const lockedStore = new TeloaCredentialStore({
      credentialsHome: credHome,
      keyring: undefined,
      keyDir,
      env: {},
    })
    await lockedStore.open()
    assert.equal(lockedStore.status().tier, null)
    assert.equal(lockedStore.status().fault, 'key-unavailable')
    await assert.rejects(() => lockedStore.setSecret('NEW_KEY', 'val'), CredentialStoreLocked)
    await lockedStore.close()

    // Maintenance reset unlocks clean re-initialization
    const resetMsg = await runCredentialMaintenance('reset', {
      credentialsHome: credHome,
      keyring: undefined,
      keyDir,
      env: {},
    })
    assert.match(resetMsg, /重置/)
  })
})

test('Phase 1.2: TeloaModelCatalog manages providers, Ollama local cred-free fallback, and persistence', async () => {
  await withTempDir(async dir => {
    const credHome = join(dir, 'home')
    const keyDir = join(dir, 'keys')
    const credentials = new TeloaCredentialStore({
      credentialsHome: credHome,
      keyring: undefined,
      keyDir,
      env: {},
    })
    await credentials.open()
    try {
      const catalog = new TeloaModelCatalog({ runtimeRoot: dir, credentials })
      await catalog.load()

      // Fresh boot always produces valid non-empty Solaris providers & default model
      const providers = catalog.buildSolarisProviders()
      assert.ok(providers.length >= 1)
      const effective = catalog.resolveEffectiveDefaultModel()
      assert.ok(effective.model.includes('/'))
      assert.equal(catalog.snapshot().hasRunnableModel, false)

      // Add DeepSeek credential -> deepseek becomes runnable
      await credentials.setSecret('DEEPSEEK_API_KEY', 'sk-deepseek-test-123456')
      assert.equal(catalog.snapshot().hasRunnableModel, true)
      assert.ok(catalog.snapshot().routableProviders.includes('deepseek'))
      assert.equal(catalog.resolveCredential('DEEPSEEK_API_KEY'), 'sk-deepseek-test-123456')

      // Sync Ollama local models -> cred-free fallback supplies non-empty dummy key
      await catalog.syncOllamaModels('http://127.0.0.1:11434', [
        { name: 'qwen2.5:14b', contextTokens: 32_768, supportsVision: false },
        { name: 'llava:13b', contextTokens: 16_384, supportsVision: true },
      ])
      assert.equal(catalog.resolveCredential('OLLAMA_API_KEY'), 'ollama')
      assert.equal(catalog.modelSupportsImages('ollama/llava:13b'), true)
      assert.equal(catalog.modelSupportsImages('ollama/qwen2.5:14b'), false)
      assert.equal(catalog.isRemoteModel('ollama/qwen2.5:14b'), false)
      assert.equal(catalog.isRemoteModel('deepseek/deepseek-chat'), true)

      // Persist & reload in a fresh instance
      await catalog.setDefaultModel('ollama/qwen2.5:14b')
      const reloaded = new TeloaModelCatalog({ runtimeRoot: dir, credentials })
      await reloaded.load()
      assert.equal(reloaded.resolveEffectiveDefaultModel().model, 'ollama/qwen2.5:14b')
    } finally {
      await credentials.close()
    }
  })
})

test('Phase 1.3: SolarisRuntime session lifecycle, streaming watch, recovery, rewind/fork, surface hot-reload, HITL, and probe()', async () => {
  await withTempDir(async dir => {
    const credHome = join(dir, 'home')
    const keyDir = join(dir, 'keys')
    const credentials = new TeloaCredentialStore({
      credentialsHome: credHome,
      keyring: undefined,
      keyDir,
      env: {},
    })
    await credentials.open()
    await credentials.setSecret('DEEPSEEK_API_KEY', 'sk-deepseek-unit-test-12345')

    const catalog = new TeloaModelCatalog({ runtimeRoot: dir, credentials })
    await catalog.load()
    await catalog.setDefaultModel('deepseek/deepseek-chat')

    let mode: 'echo' | 'hitl_ask' | 'hitl_approve' | 'probe' = 'echo'
    let turnStep = 0
    const approvedToolCalls: string[] = []

    const guardedTool = defineTool({
      name: 'sensitive_action',
      description: 'Test tool requiring human approval',
      parameters: {
        type: 'object',
        properties: { target: { type: 'string' } },
        required: ['target'],
      },
      approvalPolicy: 'always',
      execute: async (args: { target: string }) => {
        approvedToolCalls.push(args.target)
        return { ok: true, target: args.target }
      },
    })

    const { protocol } = createScriptedProtocol(request => {
      if (mode === 'probe') {
        return textReplyEvents(JSON.stringify({ suggestions: ['Check task status', 'Review latest report'] }))
      }
      if (mode === 'hitl_ask') {
        turnStep++
        if (turnStep === 1) {
          return (async function* () {
            yield {
              type: 'result',
              text: '',
              stop: 'tools',
              toolCalls: [
                {
                  id: 'call-ask-1',
                  name: 'ask_user',
                  arguments: JSON.stringify({
                    question: 'Which environment should we deploy?',
                    options: [
                      { id: 'staging', label: 'Staging' },
                      { id: 'prod', label: 'Production' },
                    ],
                  }),
                },
              ],
            }
          })()
        }
        return textReplyEvents('Confirmed deploying to staging.')
      }
      if (mode === 'hitl_approve') {
        turnStep++
        if (turnStep === 1) {
          return (async function* () {
            yield {
              type: 'result',
              text: '',
              stop: 'tools',
              toolCalls: [
                {
                  id: 'call-sensitive-1',
                  name: 'sensitive_action',
                  arguments: JSON.stringify({ target: 'release-v1' }),
                },
              ],
            }
          })()
        }
        return textReplyEvents('Sensitive action finished for release-v1.')
      }
      const lastUser = [...request.payload.messages].reverse().find(m => m.role === 'user')
      const content = lastUser?.content ?? ''
      return textReplyEvents(`Echo: ${content}`)
    })

    const runtime = new SolarisRuntime({
      runtimeRoot: dir,
      workspaceRoot: dir,
      credentials,
      modelCatalog: catalog,
      registeredTools: [guardedTool],
      protocol,
    })
    await runtime.start()

    try {
      // 1) Create session + watch stream + multi-turn submit
      const session = await runtime.createSession({ sessionId: 'sess-p1' })
      const watchEvents: string[] = []
      const ac = new AbortController()
      const watchPromise = (async () => {
        for await (const ev of session.watch({ signal: ac.signal })) {
          watchEvents.push(ev.type)
          if (ev.type === 'turn_completed' && watchEvents.filter(t => t === 'turn_completed').length >= 1) {
            ac.abort()
          }
        }
      })()

      const main = session.getConversation('main')!
      await main.submit('Hello Solaris')
      await main.whenIdle()
      await watchPromise
      assert.ok(watchEvents.includes('snapshot'))
      assert.ok(watchEvents.includes('delta'))
      assert.ok(watchEvents.includes('turn_completed'))

      await main.submit('Second message')
      await main.whenIdle()

      // 2) Lock-free inspector reads messages, turns, usage, safe points
      const inspected = await runtime.withInspector('sess-p1', inspector => ({
        messages: inspector.messagesPage({ conversationId: 'main', limit: 20 }),
        turns: inspector.turns({ conversationId: 'main' }),
        usage: inspector.usage({ conversationId: 'main' }),
        safePoints: inspector.listSafePoints(),
      }))
      assert.equal(inspected.turns.length, 2)
      assert.ok(inspected.messages.items.length >= 4)
      assert.ok((inspected.usage.totals.tokens.total ?? 0) > 0)
      assert.ok((inspected.usage.totals.cache.hitRate ?? 0) > 0)
      assert.ok(inspected.safePoints.items.length >= 2)

      // 3) Fork & Rewind
      const firstSafePoint = inspected.safePoints.items[0]!
      const forked = await runtime.forkSession('sess-p1', {
        pointId: firstSafePoint.pointId,
        newSessionId: 'sess-p1-fork',
      })
      assert.equal(forked.sessionId, 'sess-p1-fork')
      const forkedTurns = await runtime.withInspector('sess-p1-fork', i => i.turns({ conversationId: 'main' }))
      assert.ok(forkedTurns.length <= inspected.turns.length)

      const rewound = await runtime.rewindSession('sess-p1', firstSafePoint.pointId)
      assert.ok(rewound.branchId)

      // 4) conv.probe() without mutating message history
      const beforeProbeCount = await runtime.withInspector(
        'sess-p1',
        i => i.messagesPage({ conversationId: 'main', limit: 50 }).items.length,
      )
      mode = 'probe'
      const probeRes = await main.probe<{ suggestions: string[] }>({
        prompt: 'Suggest next 2 follow-up actions as JSON.',
        outputSchema: {
          type: 'object',
          properties: { suggestions: { type: 'array', items: { type: 'string' } } },
          required: ['suggestions'],
        },
      })
      assert.deepEqual(probeRes.output.suggestions, ['Check task status', 'Review latest report'])
      assert.ok(probeRes.rawText.includes('Check task status'))
      const afterProbeCount = await runtime.withInspector(
        'sess-p1',
        i => i.messagesPage({ conversationId: 'main', limit: 50 }).items.length,
      )
      assert.equal(afterProbeCount, beforeProbeCount)

      // 5) Surface hot-reload via upsertProvider + refreshModelSurface
      await catalog.upsertProvider({
        id: 'custom-local',
        label: 'Custom Local',
        type: 'chat-completions',
        baseUrl: 'http://127.0.0.1:18099/v1',
        authScheme: 'bearer',
        credentialRef: 'CUSTOM_KEY',
        requiresCredential: false,
        enabled: true,
        models: [{ id: 'demo-model', contextTokens: 64_000, maxOutputTokens: 4_096 }],
      })
      const surface = await runtime.refreshModelSurface()
      assert.ok(surface.generation >= 2)

      // 6) HITL ask_user interaction pause & resolve
      const seenInteractions: InteractionRecord[] = []
      const unsub = runtime.onInteraction(async interaction => {
        seenInteractions.push(interaction)
        if (interaction.kind === 'ask_user') {
          await runtime.resolveInteraction(interaction.sessionId, interaction.interactionId, {
            kind: 'ask_user',
            selectedOptionIds: ['staging'],
            answer: 'Use staging',
          })
        } else if (interaction.kind === 'tool_approval') {
          await runtime.resolveInteraction(interaction.sessionId, interaction.interactionId, {
            kind: 'tool_approval',
            approved: true,
          })
        }
      })

      mode = 'hitl_ask'
      turnStep = 0
      const askTurn = await main.submit('Deploy now')
      await main.whenIdle()
      const askResult = main.turns().find(t => t.turnId === askTurn.turnId)
      assert.equal(askResult?.status, 'completed')
      assert.ok(seenInteractions.some(i => i.kind === 'ask_user'))

      // 7) HITL tool_approval interaction pause & resolve
      mode = 'hitl_approve'
      turnStep = 0
      const approveTurn = await main.submit('Run sensitive action')
      await main.whenIdle()
      const approveResult = main.turns().find(t => t.turnId === approveTurn.turnId)
      assert.equal(approveResult?.status, 'completed')
      assert.ok(seenInteractions.some(i => i.kind === 'tool_approval'))
      assert.deepEqual(approvedToolCalls, ['release-v1'])
      unsub()

      // 8) Close & Reopen session -> recover() preserves history
      await runtime.close()
    } finally {
      await runtime.close()
    }

    const runtime2 = new SolarisRuntime({
      runtimeRoot: dir,
      workspaceRoot: dir,
      credentials,
      modelCatalog: catalog,
      registeredTools: [guardedTool],
      protocol,
    })
    await runtime2.start()
    try {
      assert.ok(runtime2.listSessions().includes('sess-p1'))
      const reopened = await runtime2.acquireSession('sess-p1')
      assert.equal(reopened.sessionId, 'sess-p1')
      const turnsAfterReopen = await runtime2.withInspector('sess-p1', i => i.turns({ conversationId: 'main' }))
      assert.ok(turnsAfterReopen.length >= 2)
    } finally {
      await runtime2.close()
      await credentials.close()
    }
  })
})

test('Phase 1.4: createTeloaSolarisHost satisfies 核对宿主就绪.mjs, runtime control, and /api/solaris/* HTTP+SSE endpoints', async () => {
  await withTempDir(async dir => {
    const credHome = join(dir, 'home')
    const keyDir = join(dir, 'keys')
    const credentials = new TeloaCredentialStore({
      credentialsHome: credHome,
      keyring: undefined,
      keyDir,
      env: {},
    })
    await credentials.open()
    await credentials.setSecret('DEEPSEEK_API_KEY', 'sk-deepseek-host-test-12345')

    const catalog = new TeloaModelCatalog({ runtimeRoot: dir, credentials })
    await catalog.load()
    await catalog.setDefaultModel('deepseek/deepseek-chat')

    const { protocol } = createScriptedProtocol(request => {
      const lastUser = [...request.payload.messages].reverse().find(m => m.role === 'user')
      return textReplyEvents(`HostReply: ${lastUser?.content ?? ''}`)
    })

    const runtime = new SolarisRuntime({
      runtimeRoot: dir,
      workspaceRoot: dir,
      credentials,
      modelCatalog: catalog,
      protocol,
    })
    await runtime.start()

    const host = createTeloaSolarisHost({
      runtime,
      host: '127.0.0.1',
      port: 0,
    })
    const { origin, startupUrl } = await host.listen()

    try {
      // 1) Official Teloa readiness self-check script passes unmodified
      await assertTeloaReady(startupUrl)
      const cookie = await authorizeSession(startupUrl)
      await waitForTeloaChannel(origin, cookie)

      // 2) Unauthorized request rejected
      const unauth = await fetch(`${origin}/api/solaris/catalog`)
      assert.equal(unauth.status, 401)

      // 3) Authorized catalog & session CRUD
      const catalogRes = await fetch(`${origin}/api/solaris/catalog`, { headers: { cookie } })
      assert.equal(catalogRes.status, 200)
      const catalogBody = (await catalogRes.json()) as {
        sdkVersion: string
        sessionSchemaVersion: number
        models: { hasRunnableModel: boolean }
        profiles: unknown[]
      }
      assert.equal(catalogBody.sdkVersion, '2.0.1')
      assert.equal(catalogBody.sessionSchemaVersion, 8)
      assert.equal(catalogBody.models.hasRunnableModel, true)
      assert.ok(catalogBody.profiles.length >= 6)

      const createRes = await fetch(`${origin}/api/solaris/sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ sessionId: 'http-sess-1' }),
      })
      assert.equal(createRes.status, 201)

      // 4) SSE /watch + /directives submit
      const sseController = new AbortController()
      const sseRes = await fetch(`${origin}/api/solaris/sessions/http-sess-1/watch`, {
        headers: { cookie },
        signal: sseController.signal,
      })
      assert.equal(sseRes.status, 200)
      assert.match(sseRes.headers.get('content-type') ?? '', /text\/event-stream/)

      const receivedEventTypes: string[] = []
      const sseReaderPromise = (async () => {
        const reader = sseRes.body!.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const frames = buffer.split('\n\n')
          buffer = frames.pop() ?? ''
          for (const frame of frames) {
            const eventLine = frame.split('\n').find(line => line.startsWith('event: '))
            if (eventLine) {
              const type = eventLine.slice('event: '.length).trim()
              receivedEventTypes.push(type)
              if (type === 'turn_completed') {
                sseController.abort()
                return
              }
            }
          }
        }
      })().catch(() => {})

      const submitRes = await fetch(`${origin}/api/solaris/sessions/http-sess-1/directives`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ action: 'submit', content: 'Ping over HTTP' }),
      })
      assert.equal(submitRes.status, 200)
      await sseReaderPromise
      assert.ok(receivedEventTypes.includes('snapshot'))
      assert.ok(receivedEventTypes.includes('turn_completed'))

      // 5) Turns & Usage & Probe endpoints
      const turnsRes = await fetch(`${origin}/api/solaris/sessions/http-sess-1/turns`, { headers: { cookie } })
      assert.equal(turnsRes.status, 200)
      const turnsBody = (await turnsRes.json()) as { turns: Array<{ status: string }> }
      assert.equal(turnsBody.turns.length, 1)
      assert.equal(turnsBody.turns[0]?.status, 'completed')

      const usageRes = await fetch(`${origin}/api/solaris/sessions/http-sess-1/usage`, { headers: { cookie } })
      assert.equal(usageRes.status, 200)

      // 2.0.1 removed 'recall' from UsagePurpose enum -> reject with 400
      const removedPurposeRes = await fetch(
        `${origin}/api/solaris/sessions/http-sess-1/usage?purpose=recall`,
        { headers: { cookie } },
      )
      assert.equal(removedPurposeRes.status, 400)

      const contextRes = await fetch(`${origin}/api/solaris/sessions/http-sess-1/context`, { headers: { cookie } })
      assert.equal(contextRes.status, 200)
      const contextBody = (await contextRes.json()) as { schemaVersion: number; budget: unknown }
      assert.equal(contextBody.schemaVersion, 8)
      assert.ok(contextBody.budget)

      const probeRes = await fetch(`${origin}/api/solaris/sessions/http-sess-1/probe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ prompt: 'Quick summary?' }),
      })
      assert.equal(probeRes.status, 200)

      // 6) Local runtime control endpoints (activity / quiesce / resume)
      const quiesceRes = await fetch(`${origin}/teloa-local-runtime/quiesce`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ rpcId: 'q1', method: 'quiesce', payload: {} }),
      })
      assert.equal(quiesceRes.status, 200)

      // While quiesced, mutating Solaris API returns 503 while readiness still succeeds
      const blocked = await fetch(`${origin}/api/solaris/sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({}),
      })
      assert.equal(blocked.status, 503)
      await waitForTeloaChannel(origin, cookie)

      const resumeRes = await fetch(`${origin}/teloa-local-runtime/resume`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ rpcId: 'r1', method: 'resume', payload: {} }),
      })
      assert.equal(resumeRes.status, 200)
    } finally {
      await host.close()
      await runtime.close()
      await credentials.close()
    }
  })
})

test('Phase 1.5: Solaris 2.0.1 Schema v8 legacy v7 auto-archive, zero-LLM recall_context + <unit_spine>, and UpstreamRawError policy', async () => {
  assert.equal(SESSION_SCHEMA_VERSION, 8)

  // 1) Unit-test defaultTeloaModelErrorPolicy with ModelError.raw (UpstreamRawError)
  const policy = defaultTeloaModelErrorPolicy()
  assert.equal(typeof policy, 'function')
  if (typeof policy === 'function') {
    const baseCtx: ModelErrorContext = {
      sessionId: 'sess-policy',
      conversationId: 'main',
      turnId: 'turn-1',
      profileId: 'teloa-assistant',
      purpose: 'turn',
      requestRef: 'req-1',
      model: 'deepseek/deepseek-chat',
      providerId: 'deepseek',
      protocol: 'chat-completions',
      attemptNumber: 1,
      maxAttempts: 4,
      hadDelta: false,
      retryOnMidStream: true,
      overflowCompacted: false,
      compactionAvailable: true,
      error: {
        code: 'invalid-request',
        message: 'invalid-request',
        retryable: false,
        retryAfterMs: 0,
        raw: {
          httpStatus: 400,
          body: '{"error":"maximum context length exceeded"}',
        },
      },
      defaultDecision: { action: 'fail' },
    }
    assert.deepEqual(policy(baseCtx), { action: 'compact_and_retry' })

    const retryAfterCtx: ModelErrorContext = {
      ...baseCtx,
      error: {
        code: 'rate-limit',
        message: 'rate-limit',
        retryable: true,
        retryAfterMs: 0,
        raw: {
          httpStatus: 429,
          retryAfter: '3',
        },
      },
      defaultDecision: { action: 'retry', delayMs: 500 },
    }
    assert.deepEqual(policy(retryAfterCtx), { action: 'retry', delayMs: 3000 })
  }

  // 2) Legacy Schema v7 auto-archive & metadata preservation + 2.0.1 compaction <unit_spine> & zero-LLM recall_context
  await withTempDir(async dir => {
    const credHome = join(dir, 'home')
    const keyDir = join(dir, 'keys')
    const credentials = new TeloaCredentialStore({
      credentialsHome: credHome,
      keyring: undefined,
      keyDir,
      env: {},
    })
    await credentials.open()
    await credentials.setSecret('DEEPSEEK_API_KEY', 'sk-deepseek-v2-test-12345')

    const catalog = new TeloaModelCatalog({ runtimeRoot: dir, credentials })
    await catalog.load()
    await catalog.setDefaultModel('deepseek/deepseek-chat')

    // Seed a synthetic Schema v7 session volume before SolarisRuntime.start()
    const legacyDir = join(dir, 'solaris', 'sessions', 'legacy-v7-session')
    await mkdir(legacyDir, { recursive: true })
    const legacyHeader = JSON.stringify({
      version: 1,
      seq: 1,
      changes: [
        {
          id: 'session:meta',
          value: {
            sessionId: 'legacy-v7-session',
            schemaVersion: 7,
            rootConversationId: 'main',
            foregroundConversationId: 'main',
            metadata: { title: '旧版会话', ownerId: 'local:teloa-owner' },
            createdAt: '2026-12-18T18:00:00.000Z',
          },
        },
      ],
    })
    await writeFile(join(legacyDir, 'journal.jsonl'), `${legacyHeader}\n`, 'utf8')

    let recallTurnStep = 0
    let recallToolCallsObserved = 0
    let protocolCallsDuringRecallTurn = 0
    let inRecallTurn = false

    const { protocol } = createScriptedProtocol(request => {
      if (request.payload.responseFormat?.name === 'compaction') {
        const lastMsg = request.payload.messages.at(-1)?.content ?? ''
        const unitIds = [...lastMsg.matchAll(/\bu_(\d+)\b/g)].map(m => Number(m[1]))
        const minId = unitIds.length > 0 ? Math.min(...unitIds) : 1
        const maxId = unitIds.length > 0 ? Math.max(...unitIds) : 4
        return textReplyEvents(
          JSON.stringify({
            spans: [
              {
                action: 'compact',
                startUnitId: `u_${minId}`,
                endUnitId: `u_${maxId}`,
                summary: '历史记录涵盖量子计算预算与里程碑计划。',
                preservedRefs: null,
              },
            ],
          }),
          300,
          60,
        )
      }

      if (inRecallTurn) {
        protocolCallsDuringRecallTurn++
        recallTurnStep++
        if (recallTurnStep === 1) {
          recallToolCallsObserved += 2
          return (async function* () {
            yield {
              type: 'result',
              text: '',
              stop: 'tools',
              toolCalls: [
                {
                  id: 'call-recall-search',
                  name: 'recall_context',
                  arguments: JSON.stringify({ query: '量子计算 420万', limit: 3 }),
                },
                {
                  id: 'call-recall-range',
                  name: 'recall_context',
                  arguments: JSON.stringify({ startUnitId: 'u_1', endUnitId: 'u_2' }),
                },
              ],
            }
          })()
        }
        const toolResults = request.payload.messages
          .filter(m => m.role === 'tool')
          .map(m => m.content)
          .join('\n')
        assert.match(toolResults, /420万/)
        return textReplyEvents('已通过零模型 recall_context 找回历史预算 420万。')
      }

      const lastUser = [...request.payload.messages].reverse().find(m => m.role === 'user')
      return textReplyEvents(`收到：${lastUser?.content ?? ''}`)
    })

    const runtime = new SolarisRuntime({
      runtimeRoot: dir,
      workspaceRoot: dir,
      credentials,
      modelCatalog: catalog,
      protocol,
    })
    await runtime.start()

    try {
      // Legacy v7 session folder was moved into .archived-legacy-schema
      const archivedEntries = await readdir(join(dir, 'solaris', '.archived-legacy-schema'))
      assert.ok(archivedEntries.some(name => name.startsWith('v7-legacy-v7-session-')))

      const summaries = await runtime.listSessionSummaries()
      assert.equal(summaries.length, 0)

      // ensureSession cleanly recreates legacy-v7-session on Schema v8 with preserved metadata
      const upgraded = await runtime.ensureSession('legacy-v7-session')
      assert.equal(upgraded.sessionId, 'legacy-v7-session')
      assert.equal(upgraded.view().metadata?.title, '旧版会话')
      assert.equal(upgraded.view().metadata?.ownerId, 'local:teloa-owner')

      // Multi-turn history with enough tokens for strict net token reduction -> compact() -> Schema v8 CompactionViewRecord with unitRanges + c_1
      const main = upgraded.getConversation('main')!
      const turn1Detail = [
        '第一轮：量子计算研发项目总预算确认为 420万人民币。',
        '预算分项包括低温测控硬件采购、超导芯片封装测试、脉冲编排软件开发与外部实验室机时租用。',
        '详细背景补充：'.repeat(40),
      ].join('\n')
      const turn2Detail = [
        '第二轮：第一阶段里程碑定在 2027 年 Q1 完成原型验收。',
        '交付物包含架构评审报告、仿真基准测试结果、误差校正实验数据与阶段复盘纪要。',
        '进度安排明细：'.repeat(40),
      ].join('\n')
      await main.submit(turn1Detail)
      await main.whenIdle()
      await main.submit(turn2Detail)
      await main.whenIdle()

      const compactResult = await main.compact()
      assert.equal(compactResult.compacted, true, `Expected compaction to succeed, got reason=${compactResult.reason}`)
      const compactionView = main.activeCompactionView()
      assert.ok(compactionView)
      const compactEntries = compactionView.entries.filter(e => e.kind === 'compact')
      assert.ok(compactEntries.length >= 1)
      const firstCompact = compactEntries[0]!
      assert.equal(firstCompact.summaryId, 'c_1')
      assert.ok(firstCompact.unitRanges.length >= 2)

      // Follow-up turn executes BOTH BM25F search and range recall_context 100% locally (only 2 model calls: tool request + final answer, 0 recall LLM calls)
      inRecallTurn = true
      const recallTurn = await main.submit('请确认我们之前约定的量子计算研发预算是多少？')
      await main.whenIdle()
      inRecallTurn = false

      assert.equal(recallToolCallsObserved, 2)
      assert.equal(protocolCallsDuringRecallTurn, 2)
      const settledTurn = main.turns().find(t => t.turnId === recallTurn.turnId)
      assert.equal(settledTurn?.status, 'completed')
      assert.match(String(settledTurn?.output ?? ''), /420万/)
    } finally {
      await runtime.close()
      await credentials.close()
    }
  })
})
