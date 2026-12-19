import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { ModelEvent, ModelRequest, ProviderProtocol } from 'solaris-agent'
import { createReferenceServer } from '@teloa/mcp-reference'
import { ReferenceCatalog } from '@teloa/mcp-reference/catalog'
import {
  SolarisMcpManager,
  SolarisRuntime,
  SolarisSkillSync,
  TELOA_BUILTIN_SKILLS,
  TeloaCredentialStore,
  TeloaModelCatalog,
  WORKSPACE_SERIAL_TOOLS,
  createCoreDomainTools,
  createTeloaDeferredToolGroups,
  createWorkspaceGuard,
  createWorkspaceTools,
  type TeloaConversationIdentity,
} from '../src/index.ts'

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'teloa-solaris-p2-'))
  try {
    await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// Valid 1x1 transparent PNG
const ONE_BY_ONE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
)

function createStepProtocol(
  steps: ReadonlyArray<(request: ModelRequest) => AsyncIterable<ModelEvent>>,
): { protocol: ProviderProtocol; requests: ModelRequest[] } {
  const requests: ModelRequest[] = []
  let idx = 0
  const protocol: ProviderProtocol = {
    async *stream(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
      requests.push(request)
      request.onTransportConfirmed?.()
      const fn = steps[idx++]
      if (!fn) {
        yield { type: 'result', text: 'Done.', stop: 'stop' }
        return
      }
      for await (const ev of fn(request)) {
        if (signal.aborted) return
        yield ev
      }
    },
  }
  return { protocol, requests }
}

async function createRuntimeWithProtocol(
  dir: string,
  workspaceRoot: string,
  protocol: ProviderProtocol,
  extra: {
    secretValue?: string
    webBlocked?: string[]
    commandForegroundTimeoutMs?: number
    domainDispatch?: Parameters<typeof createTeloaDeferredToolGroups>[0]
  } = {},
) {
  const credHome = join(dir, 'home')
  const keyDir = join(dir, 'keys')
  const credentials = new TeloaCredentialStore({
    credentialsHome: credHome,
    keyring: undefined,
    keyDir,
    env: {},
  })
  await credentials.open()
  await credentials.setSecret('DEEPSEEK_API_KEY', 'sk-deepseek-p2-test-123456')
  if (extra.secretValue) {
    await credentials.setSecret('DEMO_SECRET_TOKEN', extra.secretValue)
  }

  const catalog = new TeloaModelCatalog({ runtimeRoot: dir, credentials })
  await catalog.load()
  await catalog.setDefaultModel('deepseek/deepseek-chat')

  const guard = createWorkspaceGuard({
    workspaceRoot,
    secretValues: () => credentials.secretValues(),
  })
  const workspaceTools = createWorkspaceTools({
    guard,
    defaultWebPolicy: { version: 1, enabled: true, blocked: extra.webBlocked ?? ['blocked.example.com'] },
    ...(extra.commandForegroundTimeoutMs !== undefined
      ? { commandForegroundTimeoutMs: extra.commandForegroundTimeoutMs }
      : {}),
  })
  const coreDomainTools = createCoreDomainTools()
  const toolGroups = createTeloaDeferredToolGroups(
    extra.domainDispatch ?? (async method => ({ ok: true, method })),
  )

  const runtime = new SolarisRuntime({
    runtimeRoot: dir,
    workspaceRoot,
    credentials,
    modelCatalog: catalog,
    registeredTools: [...workspaceTools, ...coreDomainTools],
    serialTools: WORKSPACE_SERIAL_TOOLS,
    toolGroups,
    protocol,
  })
  await runtime.start()

  return {
    credentials,
    catalog,
    guard,
    runtime,
    async dispose() {
      await runtime.close()
      await credentials.close()
    },
  }
}

test('Phase 2.1: Workspace tools (read/write/edit/glob/grep, PNG toModelParts, symlink escape rejection, SSRF block, run_command secret redaction & background)', async () => {
  await withTempDir(async dir => {
    const workspace = join(dir, 'ws')
    const outside = join(dir, 'outside')
    await mkdir(workspace, { recursive: true })
    await mkdir(outside, { recursive: true })
    await writeFile(join(outside, 'secret.txt'), 'OUTSIDE_DATA', 'utf8')
    await symlink(join(outside, 'secret.txt'), join(workspace, 'escape-link.txt'))
    await writeFile(join(workspace, 'pixel.png'), ONE_BY_ONE_PNG)

    const leakedSecret = 'tok_super_secret_99887766'
    await writeFile(join(workspace, 'sample-env.txt'), `token=${leakedSecret}\n`, 'utf8')
    const toolReceipts: Array<{ name: string; content: string; isError?: boolean }> = []

    const { protocol, requests } = createStepProtocol([
      // Step 1: write_file + read PNG + attempt symlink read + attempt SSRF web_fetch + run_command printing secret
      async function* () {
        yield {
          type: 'result',
          text: '',
          stop: 'tools',
          toolCalls: [
            {
              id: 'c1',
              name: 'write_file',
              arguments: JSON.stringify({ path: 'notes/hello.txt', content: 'line1\nhello world\n' }),
            },
            {
              id: 'c2',
              name: 'read_file',
              arguments: JSON.stringify({ path: 'pixel.png' }),
            },
            {
              id: 'c3',
              name: 'read_file',
              arguments: JSON.stringify({ path: 'escape-link.txt' }),
            },
            {
              id: 'c4',
              name: 'web_fetch',
              arguments: JSON.stringify({ url: 'http://127.0.0.1:8080/admin' }),
            },
            {
              id: 'c5',
              name: 'run_command',
              arguments: JSON.stringify({ command: 'cat sample-env.txt && printf "key=$DEEPSEEK_API_KEY"' }),
            },
          ],
        }
      },
      // Step 2: edit_file + read_file + glob_files + grep_files + long command that triggers background handoff
      request =>
        (async function* () {
          for (const msg of request.payload.messages) {
            if (msg.role === 'tool') {
              toolReceipts.push({
                name: msg.name ?? '',
                content: msg.content,
                ...(msg.isError !== undefined ? { isError: msg.isError } : {}),
              })
            }
          }
          yield {
            type: 'result',
            text: '',
            stop: 'tools',
            toolCalls: [
              {
                id: 'c6',
                name: 'edit_file',
                arguments: JSON.stringify({
                  path: 'notes/hello.txt',
                  oldText: 'hello world',
                  newText: 'hello solaris',
                }),
              },
              {
                id: 'c7',
                name: 'glob_files',
                arguments: JSON.stringify({ pattern: '**/*.txt' }),
              },
              {
                id: 'c8',
                name: 'grep_files',
                arguments: JSON.stringify({ query: 'solaris' }),
              },
              {
                id: 'c9',
                name: 'run_command',
                arguments: JSON.stringify({ command: 'sleep 0.35 && echo bg-finished' }),
              },
            ],
          }
        })(),
      // Step 3: finish
      request =>
        (async function* () {
          for (const msg of request.payload.messages) {
            if (msg.role === 'tool') {
              toolReceipts.push({
                name: msg.name ?? '',
                content: msg.content,
                ...(msg.isError !== undefined ? { isError: msg.isError } : {}),
              })
            }
          }
          yield { type: 'result', text: 'All workspace checks complete.', stop: 'stop' }
        })(),
    ])

    const env = await createRuntimeWithProtocol(dir, workspace, protocol, {
      secretValue: leakedSecret,
      commandForegroundTimeoutMs: 120,
    })

    try {
      const session = await env.runtime.createSession({ sessionId: 'sess-p2-ws' })
      const main = session.getConversation('main')!
      await main.submit('Run workspace tool checks')
      await main.whenIdle()

      // Verify PNG multimodal part arrived on the second model request (image part in tool message)
      const secondReq = requests[1]!
      const imgToolMsg = secondReq.payload.messages.find(
        m => m.role === 'tool' && m.callId === 'c2',
      )
      assert.ok(imgToolMsg && imgToolMsg.role === 'tool')
      assert.ok(imgToolMsg.content.includes('image/png') || (imgToolMsg.parts?.some(p => p.type === 'image') ?? false))

      // Verify symlink escape read failed (structured error JSON + failed toolFact)
      const escapeReceipt = secondReq.payload.messages.find(
        m => m.role === 'tool' && m.callId === 'c3',
      )
      assert.ok(escapeReceipt && escapeReceipt.role === 'tool')
      assert.ok(JSON.parse(escapeReceipt.content).error)

      // Verify SSRF 127.0.0.1 web_fetch failed
      const ssrfReceipt = secondReq.payload.messages.find(
        m => m.role === 'tool' && m.callId === 'c4',
      )
      assert.ok(ssrfReceipt && ssrfReceipt.role === 'tool')
      assert.ok(JSON.parse(ssrfReceipt.content).error)

      const facts = await env.runtime.withInspector('sess-p2-ws', i => i.toolFacts({ conversationId: 'main' }))
      assert.equal(facts.find(f => f.callId === 'c3')?.status, 'failed')
      assert.equal(facts.find(f => f.callId === 'c4')?.status, 'failed')

      // Verify run_command actually executed, redacted secretValue, and scrubbed env
      const cmdReceipt = secondReq.payload.messages.find(
        m => m.role === 'tool' && m.callId === 'c5',
      )
      assert.ok(cmdReceipt && cmdReceipt.role === 'tool')
      assert.equal(cmdReceipt.content.includes(leakedSecret), false)
      assert.ok(cmdReceipt.content.includes('key='))
      assert.equal(cmdReceipt.content.includes('sk-deepseek-p2-test-123456'), false)

      // Verify background handoff occurred on c9 (sleep 0.35 > 120ms foreground timeout)
      const thirdReq = requests[2]!
      const bgReceipt = thirdReq.payload.messages.find(m => m.role === 'tool' && m.callId === 'c9')
      assert.ok(bgReceipt && bgReceipt.role === 'tool')
      assert.match(bgReceipt.content, /background|taskId|bg-finished/i)

      // Verify grep found edited text
      const grepReceipt = thirdReq.payload.messages.find(m => m.role === 'tool' && m.callId === 'c8')
      assert.ok(grepReceipt && grepReceipt.role === 'tool')
      assert.ok(grepReceipt.content.includes('hello solaris'))
    } finally {
      await env.dispose()
    }
  })
})

test('Phase 2.2: Deferred teloa:* toolGroups discovered via search_tools and receive trusted conversationMetadata identity', async () => {
  await withTempDir(async dir => {
    const workspace = join(dir, 'ws')
    await mkdir(workspace, { recursive: true })

    let capturedIdentity: TeloaConversationIdentity | undefined
    let capturedMethod: string | undefined

    const { protocol, requests } = createStepProtocol([
      // Step 1: Discover deferred task tools via Solaris built-in search_tools
      async function* () {
        yield {
          type: 'result',
          text: '',
          stop: 'tools',
          toolCalls: [
            {
              id: 's1',
              name: 'search_tools',
              arguments: JSON.stringify({ query: 'teloa_tasks_list' }),
            },
          ],
        }
      },
      // Step 2: Invoke newly activated deferred tool teloa_tasks_list
      async function* () {
        yield {
          type: 'result',
          text: '',
          stop: 'tools',
          toolCalls: [
            {
              id: 's2',
              name: 'teloa_tasks_list',
              arguments: JSON.stringify({ status: 'active' }),
            },
          ],
        }
      },
      // Step 3: Conclude
      async function* () {
        yield { type: 'result', text: 'Listed active tasks.', stop: 'stop' }
      },
    ])

    const env = await createRuntimeWithProtocol(dir, workspace, protocol, {
      domainDispatch: async (method, _payload, identity) => {
        capturedMethod = method
        capturedIdentity = identity
        return { tasks: [{ id: 'task-1', title: 'Migrate to Solaris' }] }
      },
    })

    try {
      const session = await env.runtime.createSession({
        sessionId: 'sess-p2-deferred',
        metadata: {
          ownerId: 'alice-owner',
          roleId: 'role-architect',
          runId: 'run-42',
          permissionMode: 'auto',
        },
      })
      const main = session.getConversation('main')!
      await main.submit('Check active tasks')
      await main.whenIdle()

      // Before search_tools, teloa_tasks_list should NOT have been eagerly injected in step 1 tools
      const step1ToolNames = (requests[0]?.payload.tools ?? []).map(t => t.name)
      assert.equal(step1ToolNames.includes('teloa_tasks_list'), false)
      assert.equal(step1ToolNames.includes('search_tools'), true)

      // After search_tools activation, step 2 tools include teloa_tasks_list
      const step2ToolNames = (requests[1]?.payload.tools ?? []).map(t => t.name)
      assert.equal(step2ToolNames.includes('teloa_tasks_list'), true)

      // Domain dispatcher received trusted identity strictly from conversationMetadata
      assert.equal(capturedMethod, 'tasks/list')
      assert.equal(capturedIdentity?.ownerId, 'alice-owner')
      assert.equal(capturedIdentity?.roleId, 'role-architect')
      assert.equal(capturedIdentity?.runId, 'run-42')
      assert.equal(capturedIdentity?.sessionId, 'sess-p2-deferred')
    } finally {
      await env.dispose()
    }
  })
})

test('Phase 2.3: SolarisSkillSync materializes SKILL.md, verifies frozen SHA-256, and serves Solaris built-in load_skill', async () => {
  await withTempDir(async dir => {
    const workspace = join(dir, 'ws')
    await mkdir(workspace, { recursive: true })

    const { protocol, requests } = createStepProtocol([
      async function* () {
        yield {
          type: 'result',
          text: '',
          stop: 'tools',
          toolCalls: [
            {
              id: 'sk1',
              name: 'load_skill',
              arguments: JSON.stringify({ id: 'daily-brief' }),
            },
          ],
        }
      },
      async function* () {
        yield { type: 'result', text: 'Loaded daily-brief skill.', stop: 'stop' }
      },
    ])

    const env = await createRuntimeWithProtocol(dir, workspace, protocol)
    try {
      const skillSync = new SolarisSkillSync({ runtime: env.runtime })
      const res = await skillSync.sync([
        ...TELOA_BUILTIN_SKILLS,
        {
          id: 'daily-brief',
          name: 'daily-brief',
          description: 'Produce structured daily team briefings.',
          instructions: '# Daily Brief Protocol\nAlways list blockers first and cite real evidence.',
        },
      ])

      assert.ok(res.synced.includes('daily-brief'))
      assert.ok(res.synced.includes('teloa-skill-creator'))
      const digest = res.digests['daily-brief']!
      const verified = await skillSync.verifyFrozenDigest('daily-brief', digest)
      assert.ok(verified.includes('Daily Brief Protocol'))
      await assert.rejects(() => skillSync.verifyFrozenDigest('daily-brief', '0'.repeat(64)))

      const session = await env.runtime.createSession({ sessionId: 'sess-p2-skill' })
      const main = session.getConversation('main')!
      await main.submit('Load the daily-brief skill')
      await main.whenIdle()

      const secondReq = requests[1]!
      const loadReceipt = secondReq.payload.messages.find(m => m.role === 'tool' && m.callId === 'sk1')
      assert.ok(loadReceipt && loadReceipt.role === 'tool')
      assert.equal(loadReceipt.isError ?? false, false)
      assert.ok(loadReceipt.content.includes('Daily Brief Protocol'))
    } finally {
      await env.dispose()
    }
  })
})

test('Phase 2.4: SolarisMcpManager attaches @teloa/mcp-reference into mcp:reference, executes tool, and cleanly retires on detach', async () => {
  await withTempDir(async dir => {
    const workspace = join(dir, 'ws')
    const refsDir = join(dir, 'refs')
    await mkdir(workspace, { recursive: true })
    await mkdir(refsDir, { recursive: true })
    await writeFile(join(refsDir, 'policy.md'), '# Policy\nZero DSH allowed.\n', 'utf8')

    const catalog = new ReferenceCatalog(refsDir, [
      { id: 'solaris-policy', title: 'Solaris Policy', file: 'policy.md' },
    ])
    const refServer = createReferenceServer(catalog)

    const { protocol, requests } = createStepProtocol([
      // Step 1: Discover mcp:reference tools via search_tools
      async function* () {
        yield {
          type: 'result',
          text: '',
          stop: 'tools',
          toolCalls: [
            {
              id: 'm1',
              name: 'search_tools',
              arguments: JSON.stringify({ names: ['mcp_reference_list_references'] }),
            },
          ],
        }
      },
      // Step 2: Call mcp_reference_list_references
      async function* () {
        yield {
          type: 'result',
          text: '',
          stop: 'tools',
          toolCalls: [
            {
              id: 'm2',
              name: 'mcp_reference_list_references',
              arguments: JSON.stringify({}),
            },
          ],
        }
      },
      async function* () {
        yield { type: 'result', text: 'Fetched public references via MCP.', stop: 'stop' }
      },
    ])

    const env = await createRuntimeWithProtocol(dir, workspace, protocol)
    const mcpManager = new SolarisMcpManager(env.runtime)
    try {
      const attached = await mcpManager.attach({
        id: 'reference',
        label: 'Teloa Reference Catalog',
        transport: 'in-memory',
        server: refServer,
      })
      assert.equal(attached.groupId, 'mcp:reference')
      assert.ok(attached.toolNames.includes('mcp_reference_list_references'))

      const session = await env.runtime.createSession({ sessionId: 'sess-p2-mcp' })
      const main = session.getConversation('main')!
      await main.submit('List public references')
      await main.whenIdle()

      const thirdReq = requests[2]!
      const mcpReceipt = thirdReq.payload.messages.find(m => m.role === 'tool' && m.callId === 'm2')
      assert.ok(mcpReceipt && mcpReceipt.role === 'tool')
      assert.equal(mcpReceipt.isError ?? false, false)
      assert.ok(mcpReceipt.content.includes('solaris-policy'))

      // Clean retirement & disconnect
      const detached = await mcpManager.detach('reference')
      assert.equal(detached, true)
      const remainingTools = env.runtime.getAgentServer().listTools()
      assert.equal(
        remainingTools.some(t => t.name === 'mcp_reference_list_references'),
        false,
      )
    } finally {
      await mcpManager.closeAll()
      await env.dispose()
    }
  })
})
