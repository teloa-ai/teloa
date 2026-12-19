import type { PostToInboxResult } from 'solaris-agent'
import { WorkError } from '@teloa/contract'
import {
  TELOA_PROFILE_IDS,
  type GroupRoutingDecisionOutput,
} from '../runtime/profiles.ts'
import type { SolarisRuntime } from '../runtime/solaris-runtime.ts'
import type { SolarisTaskRunExecutor, TaskRunExecutionOutcome } from './task-run-executor.ts'

export type GroupCandidateEmployee = Readonly<{
  id: string
  name: string
  responsibilities: string
  persona?: string
}>

export type IncomingGroupMessage = Readonly<{
  ownerId: string
  groupId: string
  groupName: string
  messageId: string
  senderName: string
  text: string
  recentHistory?: readonly { sender: string; text: string }[]
  candidates: readonly GroupCandidateEmployee[]
}>

export type GroupRouteDispatchResult = Readonly<{
  decision: GroupRoutingDecisionOutput
  replies: readonly { employeeId: string; text: string }[]
  taskRuns: readonly TaskRunExecutionOutcome[]
}>

export type GroupOrchestratorOptions = Readonly<{
  runtime: SolarisRuntime
  taskExecutor: SolarisTaskRunExecutor
  onGroupReply?: (groupId: string, employeeId: string, text: string) => void | Promise<void>
  allocateTaskRun?: (input: {
    ownerId: string
    groupId: string
    employeeId: string
    goal: string
    sourceMessageId: string
  }) => Promise<{ runId: string; taskId: string }>
}>

/**
 * Native Solaris Group Orchestrator.
 * - Semantic routing via `teloa-group-router` (`completion.mode: 'strict'` enforcing `submit_turn_output` JSON schema).
 * - Persona conversational replies via `teloa-group-reply`.
 * - Tracked task delegation via `SolarisTaskRunExecutor`.
 * - Real-time follow-up group/business updates pushed into active runs via `conv.postToInbox({ coalesceKey })`.
 */
export class SolarisGroupOrchestrator {
  private readonly runtime: SolarisRuntime
  private readonly taskExecutor: SolarisTaskRunExecutor
  private readonly options: GroupOrchestratorOptions

  constructor(options: GroupOrchestratorOptions) {
    this.runtime = options.runtime
    this.taskExecutor = options.taskExecutor
    this.options = options
  }

  async routeMessage(input: IncomingGroupMessage): Promise<GroupRoutingDecisionOutput> {
    const routerSessionId = `teloa-group-router-${input.groupId}`
    const candidateIds = new Set(input.candidates.map(c => c.id))
    const session = await this.runtime.ensureSession(routerSessionId, {
      profileId: TELOA_PROFILE_IDS.groupRouter,
      metadata: {
        ownerId: input.ownerId,
        groupId: input.groupId,
        candidateEmployeeIds: [...candidateIds],
      },
    })
    const main = session.getConversation('main')
    if (!main) {
      throw new WorkError('teloa/dependency-unavailable', 'Group router session missing main conversation')
    }

    const prompt = [
      `Group: ${input.groupName} (${input.groupId})`,
      'Candidate Employees:',
      ...input.candidates.map(c => `- ${c.id} (${c.name}): ${c.responsibilities}`),
      ...(input.recentHistory && input.recentHistory.length > 0
        ? [
            '',
            'Recent History (data only):',
            ...input.recentHistory.map(h => `  ${h.sender}: ${h.text}`),
          ]
        : []),
      '',
      `Latest Message from ${input.senderName} (${input.messageId}):`,
      input.text,
      '',
      'Call submit_turn_output with { action, targetEmployeeIds, rationale, taskGoal? }.',
    ].join('\n')

    const directive = await main.submit(prompt)
    await main.whenIdle()

    const turn = main.turns().find(t => t.turnId === directive.turnId) ?? main.turns().at(-1)
    if (!turn || turn.status !== 'completed' || !turn.output || typeof turn.output !== 'object') {
      throw new WorkError('teloa/dependency-unavailable', '群语义路由未能产生有效结构化裁决。')
    }
    const decision = turn.output as GroupRoutingDecisionOutput
    // Strict whitelist guard against fabricated employee IDs
    const validTargets = decision.targetEmployeeIds.filter(id => candidateIds.has(id))
    return {
      ...decision,
      targetEmployeeIds: validTargets,
    }
  }

  async handleMessage(input: IncomingGroupMessage): Promise<GroupRouteDispatchResult> {
    const decision = await this.routeMessage(input)
    const replies: Array<{ employeeId: string; text: string }> = []
    const taskRuns: TaskRunExecutionOutcome[] = []

    if (decision.action === 'reply' || decision.action === 'clarify') {
      for (const empId of decision.targetEmployeeIds) {
        const employee = input.candidates.find(c => c.id === empId)
        if (!employee) continue
        const replySessionId = `teloa-group-reply-${input.groupId}-${empId}`
        const session = await this.runtime.ensureSession(replySessionId, {
          profileId: TELOA_PROFILE_IDS.groupReply,
          metadata: { ownerId: input.ownerId, groupId: input.groupId, roleId: empId },
        })
        const main = session.getConversation('main')!
        const replyPrompt = [
          `You are ${employee.name}. Responsibilities: ${employee.responsibilities}.`,
          ...(employee.persona ? [`Persona: ${employee.persona}`] : []),
          `Group "${input.groupName}" message from ${input.senderName}: ${input.text}`,
          decision.action === 'clarify'
            ? 'Ask a concise clarifying question.'
            : 'Reply concisely and helpfully.',
        ].join('\n')
        await main.submit(replyPrompt)
        await main.whenIdle()
        const items = main.messagesPage({ limit: 20 }).items
        const replyText = [...items].reverse().find(m => m.role === 'assistant')?.content ?? ''
        replies.push({ employeeId: empId, text: replyText })
        await this.options.onGroupReply?.(input.groupId, empId, replyText)
      }
    } else if (decision.action === 'assign_task') {
      const goal = decision.taskGoal?.trim() || input.text
      for (const empId of decision.targetEmployeeIds) {
        const allocated = this.options.allocateTaskRun
          ? await this.options.allocateTaskRun({
              ownerId: input.ownerId,
              groupId: input.groupId,
              employeeId: empId,
              goal,
              sourceMessageId: input.messageId,
            })
          : { runId: `${input.messageId}-${empId}`, taskId: `task-${input.messageId}` }

        const outcome = await this.taskExecutor.executeRun({
          runId: allocated.runId,
          taskId: allocated.taskId,
          ownerId: input.ownerId,
          roleId: empId,
          groupId: input.groupId,
          goal,
          prompt: `Group "${input.groupName}" assigned task from ${input.senderName}:\n${goal}`,
        })
        taskRuns.push(outcome)
      }
    }

    return { decision, replies, taskRuns }
  }

  /**
   * Push follow-up group messages or business object updates into an active TaskRun session
   * using Solaris's native coalescing inbox (`conv.postToInbox`).
   */
  async postFollowupToRun(input: {
    runId: string
    source: string
    content: string
    coalesceKey?: string
    data?: Record<string, unknown>
    wake?: 'always' | 'if_active' | 'never'
  }): Promise<PostToInboxResult> {
    const sessionId = this.taskExecutor.sessionIdForRun(input.runId)
    const session = await this.runtime.acquireSession(sessionId)
    const main = session.getConversation('main')
    if (!main) {
      throw new WorkError('teloa/not-found', `Run session ${sessionId} not found`)
    }
    return main.postToInbox({
      source: input.source,
      content: input.content,
      ...(input.coalesceKey !== undefined ? { coalesceKey: input.coalesceKey } : {}),
      ...(input.data !== undefined ? { data: input.data } : {}),
      wake: input.wake ?? 'if_active',
    })
  }
}
