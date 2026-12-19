import { WorkError, isPendingRequestEndpoint, isRecord } from '@teloa/contract'
import { withRpcReceipt, type TeloaSolarisHost } from '../server/host-server.ts'
import type { TeloaDomainDispatcher } from '../tools/domain/deferred-groups.ts'
import type { TeloaConversationIdentity } from '../tools/workspace-guard.ts'
import type { TeloaBackendContext } from './backend-context.ts'
import {
  createPlatformEndpointDispatcher,
  type SolarisRuntimeEndpointPorts,
} from './platform-endpoints.ts'
import { createWorkEndpointDispatcher } from './work-endpoints.ts'
import { createBusinessMarketEndpointDispatcher } from './business-market-endpoints.ts'

export type RpcMountHandle = Readonly<{
  dispatchDomainMethod: TeloaDomainDispatcher
  dispose(): void
}>

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const DETERMINISTIC_PENDING_ERRORS = new Set([
  'teloa/invalid-input',
  'teloa/forbidden',
  'teloa/conflict',
  'teloa/version-conflict',
  'teloa/source-unavailable',
])

function asObj(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function isCatalogRoleAdd(method: string, payload: Record<string, unknown>): boolean {
  return method === 'market-catalog/add' && payload.kind === 'role'
}

/**
 * Create a unified domain method dispatcher backed by `@teloa/backend` PostgreSQL services
 * and Solaris runtime ports, mounted on `/teloa/*` JSON-RPC endpoints of `TeloaSolarisHost`.
 *
 * The exact same dispatcher can also be passed to `createTeloaDeferredToolGroups(dispatch)`
 * so the workbench UI and Solaris's on-demand `teloa:*` tools share identical validation
 * and ownership checks.
 */
export function mountTeloaBackendEndpoints(
  host: TeloaSolarisHost,
  backend: TeloaBackendContext,
  runtimePorts: SolarisRuntimeEndpointPorts = {},
): RpcMountHandle {
  const dispatchPlatform = createPlatformEndpointDispatcher(backend, runtimePorts)
  const dispatchWork = createWorkEndpointDispatcher(backend)
  const dispatchBusinessMarket = createBusinessMarketEndpointDispatcher(backend)

  const dispatchDomainMethod: TeloaDomainDispatcher = async (
    method: string,
    rawPayload: Record<string, unknown>,
    identity: TeloaConversationIdentity,
    signal: AbortSignal,
  ): Promise<unknown> => {
    const owner = identity.ownerId
    const payload = asObj(rawPayload)

    const platformRes = await dispatchPlatform(method, payload, owner, signal)
    if (platformRes.handled) return platformRes.value

    const scopeIds = await backend.listBusinessScopeIds(owner).catch(() => [] as string[])

    const workRes = await dispatchWork(method, payload, owner, scopeIds, signal)
    if (workRes.handled) return workRes.value

    const bizRes = await dispatchBusinessMarket(method, payload, owner, scopeIds, signal)
    if (bizRes.handled) return bizRes.value

    throw new WorkError('teloa/not-found', `未提供此业务接口：${method}`)
  }

  const invokeWithPendingReceipt = async (
    method: string,
    payload: Record<string, unknown>,
    identity: TeloaConversationIdentity,
    signal: AbortSignal,
  ): Promise<{ value: unknown; requestId?: string }> => {
    const owner = identity.ownerId
    const trackPending =
      isPendingRequestEndpoint(method) &&
      !isCatalogRoleAdd(method, payload) &&
      typeof payload.requestId === 'string' &&
      UUID_RE.test(payload.requestId)

    if (!trackPending) {
      return { value: await dispatchDomainMethod(method, payload, identity, signal) }
    }

    const requestId = String(payload.requestId).toLowerCase()
    const now = () => new Date().toISOString()
    await backend.pendingRequests.reserve(owner, method, payload, now())
    try {
      const value = await dispatchDomainMethod(method, payload, identity, signal)
      await backend.pendingRequests.markResponseReady(owner, requestId, now())
      return { value, requestId }
    } catch (error) {
      if (error instanceof WorkError && DETERMINISTIC_PENDING_ERRORS.has(error.code)) {
        await backend.pendingRequests.reject(owner, requestId, error.code, now()).catch(() => {})
      }
      throw error
    }
  }

  const unsub = host.registerRpcPrefix('', async (rawPayload, ctx) => {
    const owner = backend.ownerId
    const payload = asObj(rawPayload)
    const identity: TeloaConversationIdentity = {
      ownerId: owner,
      sessionId: 'workbench',
      conversationId: 'main',
      permissionMode: 'auto',
    }

    if (ctx.method === 'requests/pending/list') {
      return backend.pendingRequests.list(owner)
    }
    if (ctx.method === 'requests/pending/ack') {
      if (!isRecord(rawPayload) || typeof rawPayload.requestId !== 'string') {
        throw new WorkError('teloa/invalid-input', '确认待核对请求只能提交请求身份。')
      }
      const reqId = rawPayload.requestId.toLowerCase()
      await backend.pendingRequests.acknowledge(owner, reqId, new Date().toISOString())
      return { requestId: reqId }
    }
    if (ctx.method === 'requests/pending/preview') {
      if (!isRecord(rawPayload) || typeof rawPayload.requestId !== 'string') {
        throw new WorkError('teloa/invalid-input', '查看原请求只能提交请求身份。')
      }
      return backend.pendingRequests.preview(owner, rawPayload.requestId)
    }
    if (ctx.method === 'requests/pending/recover') {
      if (!isRecord(rawPayload) || typeof rawPayload.requestId !== 'string') {
        throw new WorkError('teloa/invalid-input', '恢复待核对请求只能提交请求身份。')
      }
      const saved = await backend.pendingRequests.readForRecovery(owner, rawPayload.requestId)
      const value = await dispatchDomainMethod(saved.endpoint, saved.payload, identity, ctx.signal)
      await backend.pendingRequests.markResponseReady(owner, saved.requestId, new Date().toISOString())
      return withRpcReceipt(value, saved.requestId)
    }

    const { value, requestId } = await invokeWithPendingReceipt(ctx.method, payload, identity, ctx.signal)
    return requestId ? withRpcReceipt(value, requestId) : value
  })

  return {
    dispatchDomainMethod,
    dispose: unsub,
  }
}
