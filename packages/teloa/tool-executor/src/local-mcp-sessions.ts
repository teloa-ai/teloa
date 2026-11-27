import {
  connectionNonce,
  canonicalJson,
  matchesMcpSession,
  readApplicationInput,
  skillResultByteLimit,
  verifyLocalMcpSession,
  verifySkillRecheck,
  type LocalMcpSessionPermit,
  type McpReadClaim,
  type SkillHostPin,
} from '@teloa/protocol/node'
import { openApplicationMcp, type ApplicationMcpPorts } from './application-mcp.ts'
import { preparedApplicationArchives } from './application-archives.ts'
import type { SkillHostOptions } from './skill-host.ts'
import type { SkillReceiptStore } from './skill-receipts.ts'
import { invalid, unavailable } from './protocol.ts'

type ActiveRead = {
  claim: McpReadClaim
  check: (signal: AbortSignal) => Promise<void>
  reserve: () => void
}
type Process = Awaited<ReturnType<typeof openApplicationMcp>>
type Session = {
  holder: string
  permit: LocalMcpSessionPermit
  signal: AbortSignal
  check: ApplicationMcpPorts['assertCurrent']
  process?: Promise<Process>
  active?: ActiveRead
  tail: Promise<void>
  pending: number
}

/** The lease socket lives for the employee's task. Each individual operation uses its own signed receipt. */
export class LocalMcpSessions {
  private readonly sessions = new Map<string, Session>()
  private readonly archive: NonNullable<SkillHostOptions['archive']>
  constructor(
    private readonly pin: SkillHostPin,
    private readonly driver: SkillHostOptions['driver'],
    directory: string,
    archive?: SkillHostOptions['archive'],
  ) {
    this.archive = archive ?? preparedApplicationArchives(directory)
  }
  async attach(
    permit: LocalMcpSessionPermit,
    recheck: SkillHostOptions['recheck'],
    lifetime: AbortSignal,
  ) {
    const digest = verifyLocalMcpSession(this.pin, permit),
      { claim } = permit
    const stop = new AbortController()
    const signal = AbortSignal.any([
      stop.signal,
      lifetime,
      AbortSignal.timeout(Math.max(1, claim.expiresAt - Date.now())),
    ])
    const current = async (caller: AbortSignal) => {
      const check = {
        invocationId: claim.sessionId,
        permitDigest: digest,
        purpose: 'continue' as const,
        nonce: connectionNonce(),
      }
      const scope = AbortSignal.any([signal, caller])
      scope.throwIfAborted()
      try {
        if (!verifySkillRecheck(this.pin.platformKey, check, await recheck(check, scope)))
          throw invalid()
      } catch (error) {
        if (!caller.aborted) stop.abort()
        throw error
      }
      scope.throwIfAborted()
    }
    await current(signal)
    signal.throwIfAborted()
    if (this.sessions.has(claim.sessionId) || this.sessions.size >= 4) throw unavailable()
    const entry: Session = {
      holder: connectionNonce(),
      permit,
      signal,
      check: (_, caller) => current(caller),
      tail: Promise.resolve(),
      pending: 0,
    }
    this.sessions.set(claim.sessionId, entry)
    let closing: Promise<void> | undefined
    const close = () => {
      if (this.sessions.get(claim.sessionId) === entry) this.sessions.delete(claim.sessionId)
      closing ??= Promise.resolve().then(async () => {
        await entry.process?.then(
          (process) => process.close(),
          () => {},
        )
        await entry.tail
      })
      stop.abort()
      return closing
    }
    signal.addEventListener(
      'abort',
      () => {
        void close().catch(() => {})
      },
      { once: true },
    )
    return { digest, close }
  }
  async run(
    claim: McpReadClaim,
    digest: string,
    bytes: Buffer,
    input: Record<string, unknown>,
    store: SkillReceiptStore,
    check: ActiveRead['check'],
    caller: AbortSignal,
  ) {
    const entry = this.sessions.get(claim.sessionId)
    if (!entry || !matchesMcpSession(entry.permit.claim, claim) || entry.pending >= 16)
      throw unavailable()
    const scope = AbortSignal.any([entry.signal, caller])
    const duplicate = Error('already reserved')
    entry.pending++
    const task = entry.tail
      .then(async () => {
        scope.throwIfAborted()
        await check(scope)
        if (store.read(claim.invocationId, digest).state !== 'absent') return
        if (!store.acceptsMcpSession(claim.sessionId, entry.holder)) throw unavailable()
        if (!entry.process) {
          const { resource, lock } = readApplicationInput(bytes, claim.definitionDigest, 'stdio')
          const {
            sessionId,
            executionId,
            employeeId,
            accountId,
            resourceId,
            versionId,
            definitionDigest,
            expiresAt,
          } = entry.permit.claim
          const selected = {
            sessionId,
            executionId,
            employeeId,
            accountId,
            resourceId,
            versionId,
            definitionDigest,
            expiresAt,
            binding: claim.binding,
          }
          const verifyOperation = (op: Parameters<ApplicationMcpPorts['authorize']>[1]) => {
            const active = entry.active
            if (
              !active ||
              active.claim.grantId !== op.grantId ||
              active.claim.operation !== op.name ||
              active.claim.toolDigest !== op.digest ||
              active.claim.inputDigest !== op.inputDigest
            )
              throw invalid()
            return active
          }
          entry.process = openApplicationMcp(
            this.driver,
            selected,
            resource,
            lock,
            {
              archive: this.archive,
              assertCurrent: entry.check,
              authorize: (_, op, signal) => verifyOperation(op).check(signal),
              beforeDispatch: async (op, signal) => {
                signal.throwIfAborted()
                verifyOperation(op).reserve()
              },
            },
            entry.signal,
          )
          try {
            await entry.process
          } catch (error) {
            delete entry.process
            throw error
          }
        }
        const process = await entry.process
        entry.active = {
          claim,
          check,
          reserve: () => {
            if (!store.claimMcpRead(claim.invocationId, digest, claim.sessionId, entry.holder))
              throw duplicate
          },
        }
        try {
          const result = await process.read(
            { grantId: claim.grantId, name: claim.operation, digest: claim.toolDigest },
            input,
            scope,
          )
          const value = canonicalJson(result)
          if (Buffer.byteLength(value) > skillResultByteLimit) throw unavailable()
          await check(scope)
          scope.throwIfAborted()
          store.confirm(claim.invocationId, digest, value)
        } catch (error) {
          if (error !== duplicate) throw error
        } finally {
          delete entry.active
        }
      })
      .finally(() => {
        entry.pending--
      })
    entry.tail = task.catch(() => {})
    await task
  }
}
