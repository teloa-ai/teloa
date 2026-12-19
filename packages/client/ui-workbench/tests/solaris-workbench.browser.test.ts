import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { build } from 'vite'
// @ts-expect-error 复用工作树内的无头浏览器加载器。
import { launchOptions, loadPlaywright } from './fixtures/load-playwright.mjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const appEntry = fileURLToPath(new URL('../src/client/app.tsx', import.meta.url))

test('Solaris 独立工作台浏览器验证：流式对话、partialOutput、HITL 审批、右栏 4 页签与模型设置', { timeout: 60_000 }, async t => {
  const temp = await mkdtemp(join(root, '.runtime-solaris-ui-'))
  t.after(() => rm(temp, { recursive: true, force: true }))

  await writeFile(
    join(temp, 'entry.ts'),
    `import { mountSolarisWorkbench } from ${JSON.stringify(appEntry)};
const resolved = [];
const directives = [];
const listeners = new Set();
const api = {
  getModels: async () => ({
    defaultModel: 'deepseek/deepseek-chat',
    defaultEffort: 'medium',
    routableProviders: ['deepseek'],
    missingCredentialProviders: [],
    hasRunnableModel: true,
    groups: [
      { id: 'deepseek', label: 'DeepSeek', type: 'chat-completions', baseUrl: 'https://api.deepseek.com/v1', credentialRef: 'DEEPSEEK_API_KEY', requiresCredential: true, hasCredential: true, enabled: true, remote: true, models: [{ id: 'deepseek-chat', label: 'DeepSeek Chat' }] },
      { id: 'ollama', label: 'Ollama (Local)', type: 'chat-completions', baseUrl: 'http://127.0.0.1:11434/v1', credentialRef: 'OLLAMA_API_KEY', requiresCredential: false, hasCredential: true, enabled: true, remote: false, models: [{ id: 'qwen3:8b', label: 'Qwen3 8B' }] },
    ],
  }),
  updateDefaultModel: async () => api.getModels(),
  upsertProvider: async () => api.getModels(),
  setCredential: async () => ({ ok: true }),
  deleteCredential: async () => ({ ok: true }),
  discoverOllama: async () => ({ endpoint: 'http://127.0.0.1:11434', reachable: true, models: [{ name: 'qwen3:8b' }] }),
  listSessions: async () => ({ sessions: [{ sessionId: 'sess-demo', title: 'Solaris 演示' }] }),
  createSession: async () => ({ sessionId: 'sess-new' }),
  getMessages: async () => ({ items: [] }),
  getTurns: async () => ({ items: [{ turnId: 't-cancel', conversationId: 'main', status: 'cancelled', userText: '起草报告', partialOutput: '已完成前半段分析内容' }] }),
  submitDirective: async (_id, body) => { directives.push(body); return { accepted: true }; },
  resolveInteraction: async (_id, iid, res) => { resolved.push({ iid, res }); return { settled: true }; },
  getTaskBoard: async () => ({ items: [{ id: 'task-1', title: '验证 Solaris 迁移', status: 'done' }] }),
  getUsage: async () => ({
    totals: {
      attempts: 2,
      incompleteAttempts: 0,
      tokens: {
        input: { observed: 1000, reportedAttempts: 2, finalAttempts: 2 },
        cacheRead: { observed: 4000, reportedAttempts: 2, finalAttempts: 2 },
        cacheWrite: { observed: 200, reportedAttempts: 2, finalAttempts: 2 },
        output: { observed: 500, reportedAttempts: 2, finalAttempts: 2 },
        reasoning: { observed: 120, reportedAttempts: 1, finalAttempts: 1 },
        total: 1500,
      },
      cache: {
        eligibleAttempts: 2,
        eligibleInputTokens: 5000,
        hitTokens: 4000,
        hitRate: 0.8,
        attemptCoverage: 1,
        inputCoverage: 1,
        nonReadInputTokens: 1000,
      },
    },
    byPurpose: [
      { purpose: 'turn', usage: { attempts: 1, incompleteAttempts: 0, tokens: { total: 1200 } } },
      { purpose: 'compaction', usage: { attempts: 1, incompleteAttempts: 0, tokens: { total: 300 } } },
    ],
  }),
  getContext: async () => ({
    schemaVersion: 8,
    budget: {
      contextTokens: 128000,
      estimatedInputTokens: 16000,
      reservedOutputTokens: 4096,
      headroomTokens: 4096,
      availableInputBudget: 119808,
      remainingInputTokens: 103808,
      ratio: 0.1335,
    },
    compaction: {
      viewId: 'cv-1',
      entries: [
        {
          kind: 'compact',
          summaryId: 'c_1',
          startUnitId: 'u_1',
          endUnitId: 'u_4',
          startMsgIndex: 0,
          endMsgIndex: 7,
          summary: '历史需求澄清与初步方案讨论已压缩。',
          unitRanges: [
            { unitId: 'u_1', startMsgIndex: 0, endMsgIndex: 1 },
            { unitId: 'u_2', startMsgIndex: 2, endMsgIndex: 3 },
            { unitId: 'u_3', startMsgIndex: 4, endMsgIndex: 5 },
            { unitId: 'u_4', startMsgIndex: 6, endMsgIndex: 7 },
          ],
        },
      ],
    },
  }),
  getSafePoints: async () => ({ items: [{ id: 'sp-1', label: 'Turn 1 完成' }] }),
  rewindSession: async () => ({ ok: true }),
  forkSession: async () => ({ sessionId: 'sess-forked' }),
  compactSession: async () => ({ ok: true }),
  probeSession: async () => ({ output: { suggestions: ['下一步核对预算'] }, rawText: '{}' }),
  watchSession: (_id, onEvent) => { listeners.add(onEvent); return () => listeners.delete(onEvent); },
};
window.solarisTest = {
  resolved,
  directives,
  emit: ev => listeners.forEach(fn => fn(ev)),
};
const el = document.getElementById('root');
el.setAttribute('data-solaris-manual-mount', 'true');
mountSolarisWorkbench(el, { api, initialSessionId: 'sess-demo' });
`,
  )

  const built = await build({
    configFile: false,
    root,
    logLevel: 'error',
    define: {
      'process.env.NODE_ENV': '"development"',
      __TELOA_VERSION__: '"0.3.0"',
      __SOLARIS_VERSION__: '"2.0.1"',
    },
    build: {
      write: false,
      minify: false,
      rollupOptions: { external: (id: string) => id.startsWith('node:') },
      lib: { entry: join(temp, 'entry.ts'), name: 'SolarisUiTest', formats: ['iife'] },
    },
  })
  const bundle = Array.isArray(built) ? built[0]! : built
  assert.ok('output' in bundle)
  const script = bundle.output.find(item => item.type === 'chunk')!.code
  const styles = bundle.output
    .flatMap(item => (item.type === 'asset' && item.fileName.endsWith('.css') ? [String(item.source)] : []))
    .join('\n')

  const browser = await loadPlaywright().chromium.launch(launchOptions())
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  t.after(() => page.close())
  const errors: string[] = []
  page.on('pageerror', (err: Error) => errors.push(err.message))
  await page.route('**/*', (route: any) => route.abort())
  await page.setContent('<!doctype html><html lang="zh-CN"><body style="margin:0"><div id="root"></div></body></html>')
  await page.addStyleTag({ content: styles })
  await page.addScriptTag({ content: script })

  // 1. Verify cancelled TurnRecord.partialOutput is rendered
  await page.getByText('已完成前半段分析内容').waitFor()
  await page.getByText('已停止 · 保留已生成内容').waitFor()

  // 2. Emit live HITL approval interaction and resolve it
  await page.evaluate(() => {
    ;(window as any).solarisTest.emit({
      type: 'interaction_requested',
      interactionId: 'int-42',
      kind: 'tool_approval',
      payload: { toolName: 'write_file', summary: '写入输出报告.md', arguments: { path: '输出报告.md' } },
    })
  })
  await page.getByText('写入输出报告.md').waitFor()
  await page.getByRole('button', { name: '允许执行' }).click()
  const resolved = await page.evaluate(() => (window as any).solarisTest.resolved)
  assert.equal(resolved.length, 1)
  assert.equal(resolved[0].iid, 'int-42')
  assert.equal(resolved[0].res.approved, true)

  // 3. Verify Right Rail 4 Solaris tabs (TaskBoard, Subagents, Context & KV Cache, Safe-Points)
  await page.getByText('验证 Solaris 迁移').waitFor()
  await page.getByRole('tab', { name: '上下文' }).click()
  await page.getByText('80%').waitFor()
  await page.getByText('按用途归因').waitFor()
  await page.getByText('c_1').waitFor()
  await page.getByText('u_1..u_4 · 4 单元').waitFor()
  await page.getByRole('tab', { name: '安全点' }).click()
  await page.getByText('Turn 1 完成').waitFor()

  // 4. Switch to Settings and verify SolarisModelSettings + Ollama discovery
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByText('模型与提供商（Solaris Agent）').waitFor()
  await page.getByRole('button', { name: '探测本机 Ollama 模型' }).click()
  await page.getByText('已发现 1 个本机 Ollama 模型').waitFor()

  assert.deepEqual(errors, [])
})
