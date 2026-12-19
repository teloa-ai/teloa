import {
  WorkError,
  assistantChannelApiVersion,
  hardwareRecord,
  hardwareScopes,
  type AssistantChannelHost,
  type AssistantChannelLease,
  type HardwareRequestPort,
  type HardwareScope,
} from '@teloa/contract'
import type { TeloaCredentialStore } from '@teloa/harness-solaris/credentials'
import { createXiaozhiBridge, type XiaozhiBridgePorts } from './bridge.ts'
import { readXiaozhiEndpoint } from './endpoint.ts'

export const name = 'teloa-xiaozhi-mcp'
export const XIAOZHI_CREDENTIAL_REF = 'XIAOZHI_MCP_ENDPOINT'

type Bridge = Pick<ReturnType<typeof createXiaozhiBridge>, 'start' | 'stop' | 'state'>

export type XiaozhiCredentialsPort = Readonly<{
  describe: (ref: string) => Promise<{ configured: boolean; writable: boolean }>
  resolve: (ref: string) => Promise<{ value: string } | undefined>
  set: (ref: string, value: string) => Promise<void>
}>

export function fromSolarisCredentials(store: TeloaCredentialStore): XiaozhiCredentialsPort {
  return {
    describe: async ref => {
      const st = store.status()
      return {
        configured: store.hasSecret(ref),
        writable: st.fault === null && st.tier !== null,
      }
    },
    resolve: async ref => {
      const value = store.resolve(ref)
      return value ? { value } : undefined
    },
    set: async (ref, value) => {
      await store.setSecret(ref, value)
    },
  }
}

export type AttachXiaozhiMcpOptions = Readonly<{
  assistantChannels: AssistantChannelHost
  credentials: XiaozhiCredentialsPort
  createBridge?: (ports: XiaozhiBridgePorts) => Bridge
  onWarn?: (message: string) => void
}>

export type AttachedXiaozhiMcp = Readonly<{
  dispose: () => Promise<void>
}>

const forbidden = () => new WorkError('teloa/forbidden', '该硬件连接当前未获授权。')
const unavailable = () => new WorkError('teloa/unavailable', '请先配置接入点，并使用支持助手通道的 Teloa 版本。')

/** 可选 Solaris 扩展：装载不等于启用，MCP 只得到窄请求端口。 */
export function attachXiaozhiMcp(options: AttachXiaozhiMcpOptions): AttachedXiaozhiMcp {
  const host = options.assistantChannels
  if (host?.version !== assistantChannelApiVersion || typeof host.attach !== 'function') {
    throw unavailable()
  }
  const credentials = options.credentials
  let closed = false
  let permitted = false
  let revision = 0
  let management: Promise<unknown> = Promise.resolve(undefined)
  let lease: AssistantChannelLease
  let bridge: Bridge

  const assertLive = (): void => {
    if (closed) throw forbidden()
  }
  const assertRevision = (expected: number): void => {
    assertLive()
    if (revision !== expected) {
      throw new WorkError('teloa/conflict', '连接设置已变化，请查看当前状态。')
    }
  }
  const assertRequest = (): void => {
    assertLive()
    if (!permitted) throw forbidden()
  }
  const invokeRequest = async <T>(call: () => Promise<T>): Promise<T> => {
    assertRequest()
    const expected = revision
    const value = await call()
    assertRequest()
    if (revision !== expected) throw forbidden()
    return value
  }
  const requests: HardwareRequestPort = Object.freeze({
    prepare: text => invokeRequest(() => lease.requests.prepare(text)),
    submit: (id, signal) => invokeRequest(() => lease.requests.submit(id, signal)),
    result: id => invokeRequest(() => lease.requests.result(id)),
  })
  const status = async () => {
    assertLive()
    const [authorization, credential] = await Promise.all([
      lease.snapshot(),
      credentials.describe(XIAOZHI_CREDENTIAL_REF),
    ])
    assertLive()
    return {
      available: true,
      configured: credential.configured,
      writable: credential.writable,
      state: bridge.state,
      authorization,
    }
  }
  const handle = async (endpoint: string, payload: unknown, signal: AbortSignal): Promise<unknown> => {
    assertLive()
    signal.throwIfAborted()
    if (endpoint === 'devices/status') {
      hardwareRecord(payload, [])
      return status()
    }
    if (!['devices/mcp/save', 'devices/mcp/test', 'devices/grant/update', 'devices/revoke'].includes(endpoint)) {
      throw forbidden()
    }
    let secret: string | undefined
    let scopes: readonly HardwareScope[] | undefined
    if (endpoint === 'devices/mcp/save') {
      secret = readXiaozhiEndpoint(hardwareRecord(payload, ['endpoint']).endpoint)
    } else if (endpoint === 'devices/grant/update') {
      const input = hardwareRecord(payload, ['scopes']).scopes
      if (
        !Array.isArray(input) ||
        input.some(scope => !hardwareScopes.includes(scope)) ||
        new Set(input).size !== input.length
      ) {
        throw new WorkError('teloa/invalid-input', '连接授权范围不正确。')
      }
      scopes = [...input]
    } else {
      hardwareRecord(payload, [])
    }

    const expected = ++revision
    permitted = false
    const stopped = bridge.stop()
    const revoked = endpoint === 'devices/mcp/save' || endpoint === 'devices/revoke' ? lease.revoke() : undefined
    void revoked?.catch(() => {})

    const action = async () => {
      await stopped
      assertRevision(expected)
      signal.throwIfAborted()
      if (endpoint === 'devices/mcp/save') {
        await revoked
        assertRevision(expected)
        await credentials.set(XIAOZHI_CREDENTIAL_REF, secret!)
        assertRevision(expected)
      } else if (endpoint === 'devices/revoke') {
        await revoked
        assertRevision(expected)
      } else {
        if (!(await credentials.describe(XIAOZHI_CREDENTIAL_REF)).configured) throw unavailable()
        assertRevision(expected)
        signal.throwIfAborted()
        if (scopes) {
          await lease.updateGrant(scopes)
          assertRevision(expected)
        }
        const authorization = await lease.snapshot()
        assertRevision(expected)
        if (!authorization.enabled) throw forbidden()
        permitted = true
        bridge.start()
      }
      return status()
    }
    const result = management.then(action, action)
    management = result.catch(() => {})
    return result
  }

  lease = host.attach({ id: 'xiaozhi-mcp', handle })
  try {
    bridge = (options.createBridge ?? createXiaozhiBridge)({
      requests,
      endpoint: async () => {
        assertRequest()
        const value = await credentials.resolve(XIAOZHI_CREDENTIAL_REF)
        assertRequest()
        if (!value) throw unavailable()
        return readXiaozhiEndpoint(value.value)
      },
    })
  } catch (error) {
    void lease.close().catch(() => {})
    throw error
  }

  const initial = revision
  void Promise.all([lease.snapshot(), credentials.describe(XIAOZHI_CREDENTIAL_REF)])
    .then(([authorization, credential]) => {
      if (!closed && revision === initial && authorization.enabled && credential.configured) {
        permitted = true
        bridge.start()
      }
    })
    .catch(() => options.onWarn?.('小智 MCP 连接尚未就绪，请在设置中核对。'))

  return {
    async dispose() {
      if (closed) return
      closed = true
      permitted = false
      revision++
      const detached = lease.close()
      const stopped = bridge.stop()
      await Promise.all([detached, stopped, management])
    },
  }
}
