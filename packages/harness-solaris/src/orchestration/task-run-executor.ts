import type {
  InputContentPart,
  ReasoningEffort,
  SessionOverridesPatch,
  UsageView,
} from 'solaris-agent'
import { WorkError } from '@teloa/contract'
import { TELOA_PROFILE_IDS } from '../runtime/profiles.ts'
import type { SolarisRuntime } from '../runtime/solaris-runtime.ts'
import type { PermissionMode } from '../tools/workspace-guard.ts'

export type TaskRunExecutionInput = Readonly<{
  runId: string
  taskId: string
  ownerId: string
  roleId?: string
  groupId?: string
  projectId?: string
  scopeIds?: readonly string[]
  goal: string
  prompt: string
  attachments?: readonly InputContentPart[]
  primaryModel?: string
  fallbackModel?: string
  effort?: ReasoningEffort
  maxSessionTokens?: number | null
  allowedToolGroups?: Readonly<Record<string, 'enabled' | 'disabled' | 'inherit'>>
  allowedTools?: Readonly<Record<string, 'enabled' | 'disabled' | 'inherit'>>
  permissionMode?: PermissionMode
  sessionId?: string
  settlePreset?: string
}>

export type TaskRunExecutionOutcome = Readonly<{
  runId: string
  taskId: string
  sessionId: string
  turnId: string | undefined
  status: 'completed' | 'failed' | 'cancelled'
  modelUsed: string
  fallbackUsed: boolean
  outputText: string
  usage: UsageView | null
  errorCode?: string
}>

export type TaskRunExecutorPorts = Readonly<{
  runtime: SolarisRuntime
  publishDeliverable?: (outcome: TaskRunExecutionOutcome) => void | Promise<void>
  recordUsage?: (runId: string, usage: UsageView) => void | Promise<void>
  onStatusChange?: (runId: string, status: 'running' | 'completed' | 'failed' | 'cancelled') => void | Promise<void>
}>

/**
 * Solaris-native TaskRun execution engine.
 * Replaces DSH's `task-run-driver` / `task-run-dsh` / `task-model-dsh` / `task-delivery-review`
 * pipeline with direct Solaris `Session` lifecycle, `setOverrides`, `updateLimits`, `whenIdle()`,
 * `onBeforeSettle` delivery review, and durable crash recovery.
 */
export class SolarisTaskRunExecutor {
  private readonly runtime: SolarisRuntime
  private readonly ports: TaskRunExecutorPorts
  private readonly runSessions = new Map<string, string>()

  constructor(ports: TaskRunExecutorPorts) {
    this.runtime = ports.runtime
    this.ports = ports
  }

  sessionIdForRun(runId: string): string {
    return this.runSessions.get(runId) ?? `teloa-run-${runId}`
  }

  private resolveModelChoice(input: TaskRunExecutionInput): { model: string; fallbackUsed: boolean } {
    const catalog = this.runtime.modelCatalog
    if (input.primaryModel && catalog.isModelRunnable(input.primaryModel)) {
      return { model: input.primaryModel, fallbackUsed: false }
    }
    if (input.fallbackModel && catalog.isModelRunnable(input.fallbackModel)) {
      return { model: input.fallbackModel, fallbackUsed: true }
    }
    const effective = catalog.resolveEffectiveDefaultModel()
    return {
      model: input.primaryModel ?? effective.model,
      fallbackUsed: false,
    }
  }

  private buildSubmissionContent(
    prompt: string,
    attachments: readonly InputContentPart[] | undefined,
    modelRef: string,
  ): string | readonly InputContentPart[] {
    if (!attachments || attachments.length === 0) return prompt
    const hasImages = attachments.some(part => part.type === 'image')
    if (!hasImages || this.runtime.modelCatalog.modelSupportsImages(modelRef)) {
      return [{ type: 'text', text: prompt }, ...attachments]
    }
    // Explicit non-vision degradation notice when model cannot inspect images directly
    const textParts = attachments
      .filter((p): p is Extract<InputContentPart, { type: 'text' }> => p.type === 'text')
      .map(p => p.text)
    const imageCount = attachments.filter(p => p.type === 'image').length
    const notice = `[Notice: Active model "${modelRef}" does not support image inputs; ${imageCount} attached image(s) were omitted. Do not fabricate visual content you cannot inspect.]`
    return [prompt, notice, ...textParts].filter(Boolean).join('\n\n')
  }

  async executeRun(input: TaskRunExecutionInput): Promise<TaskRunExecutionOutcome> {
    const sessionId = input.sessionId ?? `teloa-run-${input.runId}`
    this.runSessions.set(input.runId, sessionId)

    const { model: modelUsed, fallbackUsed } = this.resolveModelChoice(input)
    const metadata: Record<string, unknown> = {
      ownerId: input.ownerId,
      runId: input.runId,
      taskId: input.taskId,
      goal: input.goal,
      permissionMode: input.permissionMode ?? 'auto',
      ...(input.roleId !== undefined ? { roleId: input.roleId } : {}),
      ...(input.groupId !== undefined ? { groupId: input.groupId } : {}),
      ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
      ...(input.scopeIds !== undefined ? { scopeIds: [...input.scopeIds] } : {}),
    }

    const session = await this.runtime.ensureSession(sessionId, {
      profileId: TELOA_PROFILE_IDS.taskRun,
      metadata,
    })

    if (input.allowedToolGroups || input.allowedTools) {
      const patch: SessionOverridesPatch = {
        ...(input.allowedToolGroups !== undefined ? { toolGroups: input.allowedToolGroups } : {}),
        ...(input.allowedTools !== undefined ? { tools: input.allowedTools } : {}),
      }
      await session.setOverrides(patch, { scope: 'session' })
    }

    if (input.maxSessionTokens !== undefined) {
      await session.updateLimits({ maxSessionTokens: input.maxSessionTokens })
    }

    const main = session.getConversation('main')
    if (!main) {
      throw new WorkError('teloa/dependency-unavailable', `TaskRun session ${sessionId} missing main conversation`)
    }

    await main.configure({
      model: modelUsed,
      ...(input.effort !== undefined ? { effort: input.effort } : {}),
    })

    await this.ports.onStatusChange?.(input.runId, 'running')

    const content = this.buildSubmissionContent(input.prompt, input.attachments, modelUsed)
    const directive = await main.directive(
      'followUp',
      [
        { type: 'message', content },
        ...(input.settlePreset !== undefined
          ? [{ type: 'settlePolicy' as const, preset: input.settlePreset }]
          : []),
      ],
    )

    await main.whenIdle()

    const turn = main.turns().find(t => t.turnId === directive.turnId) ?? main.turns().at(-1)
    const status: TaskRunExecutionOutcome['status'] =
      turn?.status === 'completed'
        ? 'completed'
        : turn?.status === 'cancelled'
          ? 'cancelled'
          : 'failed'

    const messages = main.messagesPage({ limit: 50 }).items
    const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant')
    const outputText = lastAssistant?.content ?? ''

    const usage = await this.runtime
      .withInspector(sessionId, inspector => inspector.usage({ conversationId: 'main' }))
      .catch(() => null)

    if (usage) {
      await this.ports.recordUsage?.(input.runId, usage)
    }

    const outcome: TaskRunExecutionOutcome = {
      runId: input.runId,
      taskId: input.taskId,
      sessionId,
      turnId: directive.turnId,
      status,
      modelUsed,
      fallbackUsed,
      outputText,
      usage,
      ...(turn?.status === 'failed' ? { errorCode: turn.code } : {}),
    }

    await this.ports.onStatusChange?.(input.runId, status)
    if (status === 'completed') {
      await this.ports.publishDeliverable?.(outcome)
    }
    return outcome
  }

  async stopRun(runId: string): Promise<void> {
    const sessionId = this.sessionIdForRun(runId)
    const session = this.runtime.getOpenSession(sessionId)
    if (!session) return
    const main = session.getConversation('main')
    if (!main) return
    await main.cancel({ cancelRunningTools: true, cascadeChildren: true })
    await main.whenIdle()
    await this.ports.onStatusChange?.(runId, 'cancelled')
  }

  async resumeRun(runId: string, instruction?: string): Promise<void> {
    const sessionId = this.sessionIdForRun(runId)
    const session = await this.runtime.acquireSession(sessionId)
    const main = session.getConversation('main')
    if (!main) return
    if (instruction && instruction.trim()) {
      await main.submit(instruction)
    } else {
      await main.resume()
    }
    await main.whenIdle()
  }

  /**
   * Startup crash recovery: re-open and recover active TaskRun sessions from Solaris's
   * durable SQLite journal and resume any paused/recoverable work cleanly.
   */
  async recoverActiveRuns(
    activeRuns: readonly { runId: string; sessionId?: string }[],
  ): Promise<Array<{ runId: string; sessionId: string; recovered: boolean; error?: string }>> {
    const results: Array<{ runId: string; sessionId: string; recovered: boolean; error?: string }> = []
    const stored = new Set(this.runtime.listSessions())

    for (const entry of activeRuns) {
      const sessionId = entry.sessionId ?? `teloa-run-${entry.runId}`
      this.runSessions.set(entry.runId, sessionId)
      if (!stored.has(sessionId)) {
        results.push({ runId: entry.runId, sessionId, recovered: false, error: 'session-not-found' })
        continue
      }
      try {
        const session = await this.runtime.acquireSession(sessionId)
        await session.resumeAll()
        results.push({ runId: entry.runId, sessionId, recovered: true })
      } catch (error) {
        results.push({
          runId: entry.runId,
          sessionId,
          recovered: false,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return results
  }
}
