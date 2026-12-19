import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { WorkError, imChannelEndpoints, imChannelKinds, imStubChannelKind } from '@teloa/contract'
import type { SolarisRuntime } from '@teloa/harness-solaris/runtime'
import { createAdapter } from './channels/index.ts'
import { stubChannelPort } from './channels/stub.ts'
import { createImApproval, type ApprovalDeps } from './core/approval.ts'
import { createAudit } from './core/audit.ts'
import { createBindingStore } from './core/bindings.ts'
import { createChannelManager } from './core/channel-manager.ts'
import { createChannelConfigStore } from './core/channels-config.ts'
import { createGroupBuffer } from './core/group-buffer.ts'
import { createDedupe, createInbound } from './core/inbound.ts'
import { createImNotificationAdapter, type NotificationAdapter } from './core/notify.ts'
import { createOutbound } from './core/outbound.ts'
import { createPairingService, pairingCode } from './core/pairing.ts'
import { createImQuestions } from './core/questions.ts'
import { createRateLimiter } from './core/rate-limit.ts'
import { imRequestId } from './core/request-id.ts'
import { createRouter } from './core/router.ts'
import {
  createSolarisImRuntimeBridge,
  fromSolarisCredentialStore,
  type ApprovalOutcome,
  type ApprovalRequestEvent,
  type AskUserQuestionAnswer,
  type AskUserQuestionRequestEvent,
  type ImCredentialProvider,
  type ImSessionEvent,
  type SessionController,
} from './core/runtime-types.ts'
import { acquireInstanceLock } from './instance-lock.ts'
import { createImEndpointHandler, type TeloaExtensionHandler } from './server.ts'

export const name = 'teloa-im-gateway'
export {
  createSolarisImRuntimeBridge,
  fromSolarisCredentialStore,
  type ApprovalOutcome,
  type ApprovalRequestEvent,
  type AskUserQuestionAnswer,
  type AskUserQuestionRequestEvent,
  type ImCredentialProvider,
  type ImSessionEvent,
  type SessionController,
} from './core/runtime-types.ts'

export type TeloaWorkPort = Readonly<{
  owner: string
  runtimeRoot: string
  invoke(endpoint: string, payload: unknown, signal: AbortSignal): Promise<unknown>
  attachExtension(endpoints: readonly string[], handler: TeloaExtensionHandler): () => void
  notifications: { addAdapter(adapter: NotificationAdapter): () => void }
  imSessions?: { register(sessionId: string): void }
  packages: { install(recipe: { package: string; version: string; integrity: string }): Promise<string> }
}>

export type ImGatewayLogger = Readonly<{
  info: (format: string, ...values: unknown[]) => void
  warn: (format: string, ...values: unknown[]) => void
}>

export type AttachImGatewayOptions = Readonly<{
  work: TeloaWorkPort
  credentials: ImCredentialProvider
  /** Either pass live SolarisRuntime OR a custom SessionController (for unit tests). */
  runtime?: SolarisRuntime
  sessionController?: SessionController
  workbenchPort?: () => number | undefined
  launchEnv?: Readonly<Record<string, string | undefined>>
  logger?: ImGatewayLogger
  createAdapter?: typeof createAdapter
}>

export type AttachedImGateway = Readonly<{
  onSessionEvent: (session: { id: string }, event: ImSessionEvent) => void
  approvalAnswerer: (
    req: ApprovalRequestEvent,
    next: () => Promise<ApprovalOutcome>,
  ) => Promise<ApprovalOutcome>
  questionAnswerer: (
    req: AskUserQuestionRequestEvent,
    next: () => Promise<AskUserQuestionAnswer>,
  ) => Promise<AskUserQuestionAnswer>
  dispose: () => Promise<void>
}>

const idList = async (
  work: TeloaWorkPort,
  endpoint: string,
): Promise<{ id: string; name: string; version: number }[]> => {
  const rows = await work.invoke(endpoint, {}, new AbortController().signal)
  if (!Array.isArray(rows)) return []
  return rows.flatMap(row =>
    typeof row?.id === 'string'
      ? [{ id: row.id as string, name: String(row.name ?? ''), version: Number(row.version ?? 0) }]
      : [],
  )
}

export function workbenchUrlOf(server: { port?: unknown } | undefined): string | undefined {
  const port = server?.port
  return typeof port === 'number' && Number.isInteger(port) && port > 0
    ? `http://127.0.0.1:${port}/`
    : undefined
}

const withdrawLimitMs = 3000

const defaultLogger: ImGatewayLogger = {
  info: () => {},
  warn: () => {},
}

export function attachImGateway(options: AttachImGatewayOptions): AttachedImGateway {
  const work = options.work
  const log = options.logger ?? defaultLogger
  const dir = join(work.runtimeRoot, 'im-gateway')
  const lock: { held: boolean; release?: () => void } = { held: false }
  try {
    lock.release = acquireInstanceLock(join(dir, 'instance.lock')).release
    lock.held = true
  } catch (error) {
    if (!(error instanceof WorkError)) throw error
    log.warn('IM 通道实例锁被本机另一 Teloa 进程持有，本宿主不连接 IM 渠道。')
  }

  try {
    const audit = createAudit(dir)
    const launchEnv = options.launchEnv ?? {}
    const stub = stubChannelPort(launchEnv) !== undefined
    const channelKinds = stub ? [...imChannelKinds, imStubChannelKind] : [...imChannelKinds]
    const config = createChannelConfigStore(dir)
    const bindings = createBindingStore(dir, { perChannel: 1 })
    const pairing = createPairingService({ now: Date.now, random: pairingCode, audit })
    const label = (channelId: string) => manager.adapter(channelId)?.label ?? channelId
    const released = new AbortController()
    const markImSession = (sessionId: string) => work.imSessions?.register(sessionId)

    const workbenchUrl = () => {
      const port = options.workbenchPort?.()
      return port !== undefined ? workbenchUrlOf({ port }) : undefined
    }

    const outboundLimits = new Map<string, ReturnType<typeof createRateLimiter>>()
    const sideDeps: ApprovalDeps = {
      bindings,
      adapter: channelId => manager.adapter(channelId),
      onlineChannels: () => channelKinds.filter(channelId => manager.adapter(channelId)?.status().connected === true),
      ownerId: work.owner,
      audit,
      now: Date.now,
      timeoutMs: 30 * 60_000,
      random: () => randomBytes(4).toString('hex'),
      setTimeout: (fn, ms) => {
        const timer = setTimeout(fn, ms)
        timer.unref()
        return timer
      },
      clearTimeout: timer => clearTimeout(timer as ReturnType<typeof setTimeout>),
      workbenchUrl,
    }

    const approval = createImApproval(sideDeps)
    const questions = createImQuestions(sideDeps)

    let solarisBridge: ReturnType<typeof createSolarisImRuntimeBridge> | undefined
    const outbound = createOutbound({
      adapter: channelId => manager.adapter(channelId),
      bindings,
      groupRunSessions: trigger => router.groupRunSessions(trigger),
      rateLimit: {
        take: channelId => {
          let limiter = outboundLimits.get(channelId)
          if (!limiter) {
            limiter = createRateLimiter(
              manager.adapter(channelId)?.capabilities.rateLimitPerMinute ?? 20,
              Date.now,
            )
            outboundLimits.set(channelId, limiter)
          }
          return limiter.take(channelId)
        },
      },
      log,
    })

    if (options.runtime) {
      solarisBridge = createSolarisImRuntimeBridge(options.runtime, {
        onSessionEvent: (session, event) => outbound.onSessionEvent(session, event),
        onApproval: (req, next) => approval.answerer(req, next),
        onQuestion: (req, next) => questions.answerer(req, next),
      })
    }

    const sessionController: SessionController =
      options.sessionController ??
      solarisBridge?.sessionController ?? {
        prompt: async () => {
          throw new WorkError('teloa/unavailable', 'Solaris runtime is not attached.')
        },
        cancel: () => ({ accepted: true }),
      }

    const router = createRouter({
      work,
      sessionController,
      bindings,
      requestId: imRequestId,
      label,
      signal: released.signal,
      markImSession,
    })

    void bindings
      .list()
      .then(rows => {
        for (const row of rows) {
          if (row.assistantSessionId) markImSession(row.assistantSessionId)
          for (const sessionId of Object.values(row.roleSessionIds ?? {})) markImSession(sessionId)
        }
      })
      .catch(() => {})

    const inbound = createInbound({
      owner: work.owner,
      bindings,
      pairing,
      router,
      audit,
      rateLimit: createRateLimiter(30, Date.now),
      adapter: channelId => manager.adapter(channelId),
      approval,
      questions,
      workbenchUrl,
      dedupe: createDedupe(),
      now: Date.now,
      groupBuffer: createGroupBuffer({ lines: 10, chars: 4000 }),
      outbound,
    })

    const manager = createChannelManager({
      credentials: options.credentials,
      config,
      bindings,
      createAdapter: (kind, deps) => (options.createAdapter ?? createAdapter)(kind, { ...deps, launchEnv }),
      onInbound: inbound,
      audit,
      installPackage: recipe => work.packages.install(recipe),
      lock,
      log,
      now: () => new Date().toISOString(),
    })

    const handler = createImEndpointHandler({
      manager,
      bindings,
      pairing,
      audit,
      lock,
      stub,
      roles: () => idList(work, 'roles/list'),
      groups: () => idList(work, 'groups/list'),
      onBindingRemoved: (channelId, imUserId) => {
        void approval.withdrawUser(channelId, imUserId)
        void questions.withdrawUser(channelId, imUserId)
      },
    })

    const detachExtension = work.attachExtension(imChannelEndpoints, handler)
    const offDisabled = manager.onChannelDisabled(channelId =>
      Promise.all([approval.withdrawChannel(channelId), questions.withdrawChannel(channelId)]).then(() => {}),
    )
    const offNotify = work.notifications.addAdapter(
      createImNotificationAdapter({
        bindings,
        adapter: sideDeps.adapter,
        onlineChannels: sideDeps.onlineChannels,
        workbenchUrl,
        send: (channelId, chatId, text) => outbound.sendDirect({ channelId, chatId }, text),
      }),
    )

    const provisionStub = async () => {
      if (stub && lock.held && !(await config.list()).some(row => row.channelId === imStubChannelKind)) {
        await config.upsert({
          channelId: imStubChannelKind,
          kind: imStubChannelKind,
          enabled: false,
          createdAt: new Date().toISOString(),
        })
      }
    }
    void provisionStub()
      .then(() => manager.startEnabled())
      .catch(() => log.warn('IM 渠道启动失败。'))

    const withdrawAll = () =>
      new Promise<void>(resolve => {
        const timer = setTimeout(resolve, withdrawLimitMs)
        timer.unref()
        void Promise.all([approval.withdrawAll(), questions.withdrawAll()])
          .catch(() => {})
          .then(() => {
            clearTimeout(timer)
            resolve()
          })
      })

    let disposed = false
    return {
      onSessionEvent: (session, event) => {
        if (disposed) return
        outbound.onSessionEvent(session, event)
      },
      approvalAnswerer: (req, next) => approval.answerer(req, next),
      questionAnswerer: (req, next) => questions.answerer(req, next),
      async dispose() {
        if (disposed) return
        disposed = true
        released.abort()
        solarisBridge?.dispose()
        detachExtension()
        offDisabled()
        offNotify()
        try {
          await withdrawAll()
          await manager.stopAll()
        } finally {
          lock.release?.()
        }
      },
    }
  } catch (error) {
    lock.release?.()
    throw error
  }
}
