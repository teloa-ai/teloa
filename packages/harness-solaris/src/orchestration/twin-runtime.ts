import type { PostToInboxResult } from 'solaris-agent'
import { TELOA_PROFILE_IDS } from '../runtime/profiles.ts'
import type { SolarisRuntime } from '../runtime/solaris-runtime.ts'

export type TwinRuntimeOptions = Readonly<{
  runtime: SolarisRuntime
  ownerId: string
  twinRoleId?: string
}>

/**
 * Solaris-native Owner Twin & AutoDream consolidation runtime.
 * Keeps a persistent personal twin session and delivers habit/memory consolidation
 * nudges via Solaris's coalesced `postToInbox` channel without creating noise turns.
 */
export class SolarisTwinRuntime {
  private readonly runtime: SolarisRuntime
  private readonly ownerId: string
  private readonly twinRoleId: string
  readonly sessionId: string

  constructor(options: TwinRuntimeOptions) {
    this.runtime = options.runtime
    this.ownerId = options.ownerId
    this.twinRoleId = options.twinRoleId ?? 'personal-twin'
    this.sessionId = `teloa-twin-${options.ownerId}`
  }

  async ensureTwinSession() {
    return this.runtime.ensureSession(this.sessionId, {
      profileId: TELOA_PROFILE_IDS.employee,
      metadata: {
        ownerId: this.ownerId,
        roleId: this.twinRoleId,
        kind: 'twin',
        permissionMode: 'auto',
      },
    })
  }

  async enqueueAutoDreamConsolidation(input: {
    summary: string
    dayKey: string
    wake?: 'always' | 'if_active' | 'never'
  }): Promise<PostToInboxResult> {
    const session = await this.ensureTwinSession()
    const main = session.getConversation('main')!
    return main.postToInbox({
      source: 'teloa:auto-dream',
      content: input.summary,
      coalesceKey: `auto-dream:${input.dayKey}`,
      wake: input.wake ?? 'always',
    })
  }

  async waitForIdle(): Promise<void> {
    const session = this.runtime.getOpenSession(this.sessionId)
    if (!session) return
    await session.getConversation('main')?.whenIdle()
  }
}
