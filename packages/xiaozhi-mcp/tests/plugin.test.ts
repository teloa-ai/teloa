import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { WorkError } from '@teloa/contract'
import * as plugin from '../src/index.ts'

const signal = new AbortController().signal
const endpoint = 'wss://api.xiaozhi.me/mcp/?token=private-endpoint'

async function mount(version = 1) {
  assert.equal(typeof plugin.attachXiaozhiMcp, 'function', '独立包必须提供 Solaris 挂接入口')
  const calls: string[] = []
  const secrets = new Map<string, string>()
  let enabled = false
  let handler: ((endpoint: string, payload: unknown, signal: AbortSignal) => Promise<unknown>) | undefined
  let requestPort: unknown
  let resultReader = async () => ({
    operationId: 'op',
    state: 'completed',
    speakableText: '原结果',
    resultRef: null,
  })

  const attached = plugin.attachXiaozhiMcp({
    credentials: {
      describe: async ref => ({ configured: secrets.has(ref), writable: true }),
      resolve: async ref => (secrets.has(ref) ? { value: secrets.get(ref)! } : undefined),
      set: async (ref, value) => {
        secrets.set(ref, value)
      },
    },
    assistantChannels: {
      version: version as 1,
      attach: registration => {
        assert.equal(registration.id, 'xiaozhi-mcp')
        handler = registration.handle
        calls.push('attach')
        return {
          requests: {
            prepare: async text => ({
              operationId: 'op',
              state: 'prepared',
              speakableText: text,
              resultRef: null,
            }),
            submit: async () => ({
              operationId: 'op',
              state: 'completed' as const,
              speakableText: 'ok',
              resultRef: null,
            }),
            result: () => resultReader() as never,
          },
          snapshot: async () => ({
            enabled,
            scopes: enabled ? ['assistant.send', 'reply.read', 'task.prepare'] : [],
            grantVersion: 1,
            assistantName: '小松鼠',
          }),
          updateGrant: async () => {
            enabled = true
            calls.push('grant')
          },
          revoke: async () => {
            enabled = false
            calls.push('revoke')
          },
          close: async () => {
            enabled = false
            handler = undefined
            calls.push('close')
          },
        }
      },
    },
    createBridge: ports => {
      requestPort = ports.requests
      return {
        state: 'idle',
        start: () => {
          calls.push('connect')
          void ports.endpoint().then(value => assert.equal(value, endpoint))
        },
        stop: async () => {
          calls.push('stop')
        },
      }
    },
  })

  return {
    calls,
    secrets,
    dispose: attached.dispose,
    invoke: (route: string, payload: unknown = {}) => handler!(route, payload, signal),
    requests: () => requestPort,
    attached: () => !!handler,
    setResultReader: (read: typeof resultReader) => {
      resultReader = read
    },
  }
}

test('插件装载与保存不联网；本人启用后才连接，状态和日志不返回接入点秘密', async () => {
  const { calls, dispose, invoke } = await mount()
  try {
    assert.equal(calls.includes('connect'), false)
    const saved = await invoke('devices/mcp/save', { endpoint })
    assert.equal(calls.includes('connect'), false)
    assert.doesNotMatch(JSON.stringify(saved), /private-endpoint|wss:/)
    await invoke('devices/grant/update', { scopes: ['assistant.send', 'reply.read', 'task.prepare'] })
    assert.equal(calls.filter(x => x === 'connect').length, 1)
    assert.doesNotMatch(JSON.stringify(await invoke('devices/status')), /private-endpoint|wss:/)
  } finally {
    await dispose()
  }
})

test('撤销和卸载先拒绝新请求，释放管理处理器，保留原生工作由宿主负责', async () => {
  const mounted = await mount()
  await mounted.invoke('devices/mcp/save', { endpoint })
  await mounted.invoke('devices/grant/update', { scopes: ['assistant.send', 'reply.read', 'task.prepare'] })
  const requests = mounted.requests() as { prepare: (text: string) => Promise<unknown> }
  assert.equal(((await requests.prepare('测试')) as { state: string }).state, 'prepared')
  const revoked = mounted.invoke('devices/revoke')
  assert.equal(mounted.calls.at(-1), 'revoke', '持久撤销调用的同步屏障不能等断链结束')
  await assert.rejects(requests.prepare('迟到输入'), { code: 'teloa/forbidden' })
  await revoked
  await mounted.dispose()
  assert.equal(mounted.attached(), false)
  assert.equal(mounted.calls.filter(x => x === 'close').length, 1)
  await assert.rejects(requests.prepare('卸载后'), { code: 'teloa/forbidden' })
  assert.equal(mounted.calls.includes('cancel'), false)
})

test('撤销期间刚读出的旧结果不能迟到外发', async () => {
  const mounted = await mount()
  try {
    await mounted.invoke('devices/mcp/save', { endpoint })
    await mounted.invoke('devices/grant/update', { scopes: ['assistant.send', 'reply.read', 'task.prepare'] })
    let finish!: () => void
    const held = new Promise<void>(resolve => {
      finish = resolve
    })
    mounted.setResultReader(async () => {
      await held
      return { operationId: 'op', state: 'completed', speakableText: '原结果', resultRef: null }
    })
    const pending = (mounted.requests() as { result: () => Promise<unknown> }).result()
    const blocked = assert.rejects(pending, { code: 'teloa/forbidden' })
    const revoked = mounted.invoke('devices/revoke')
    finish()
    await blocked
    await revoked
  } finally {
    await mounted.dispose()
  }
})

test('没有凭据不能启用，不兼容宿主不挂接、不连接；包零 DSH 依赖', async () => {
  const mounted = await mount()
  try {
    await assert.rejects(mounted.invoke('devices/grant/update', { scopes: ['assistant.send'] }), {
      code: 'teloa/unavailable',
    })
    await assert.rejects(mounted.invoke('devices/mcp/save', { endpoint, owner: 'other' }), {
      code: 'teloa/invalid-input',
    })
    await assert.rejects(mounted.invoke('devices/status', { sessionId: 'other' }), {
      code: 'teloa/invalid-input',
    })
    await assert.rejects(mounted.invoke('arbitrary/endpoint'), { code: 'teloa/forbidden' })
    assert.equal(mounted.calls.includes('connect'), false)
    assert.deepEqual(Object.keys(mounted.requests() as object).sort(), ['prepare', 'result', 'submit'])
  } finally {
    await mounted.dispose()
  }
  assert.throws(
    () =>
      plugin.attachXiaozhiMcp({
        assistantChannels: { version: 0 } as never,
        credentials: {
          describe: async () => ({ configured: false, writable: true }),
          resolve: async () => undefined,
          set: async () => {},
        },
      }),
    (error: unknown) => error instanceof WorkError && error.code === 'teloa/unavailable',
  )
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.ok(!('dsh' in manifest))
  const legacyScope = ['@deepseek', 'ai/'].join('-')
  const legacyHarness = ['@teloa/harness', 'dsh'].join('-')
  assert.ok(!Object.keys(manifest.dependencies).some(dep => dep.startsWith(legacyScope)))
  assert.ok(!(legacyHarness in manifest.dependencies))
})
