import { FILE_REFERENCE_PROMPT } from '@deepseek-ai/dsh-file-reference'
import { registerEmployeeLocalMcp } from './employee-local-mcp.ts'
import { registerRecordChanges } from './record-change-tools.ts'
import { registerRecordEntry } from './record-entry-tools.ts'
import { registerEmployeeScripts } from './employee-script-tools.ts'
import { registerEmployeeCli } from './employee-cli-tools.ts'
import { registerMaterialTools } from './material-tools.ts'
import { registerProjectMilestoneTools } from './project-milestone-tools.ts'
import { registerSkillTool } from './skill-tool.ts'
import { registerPrivateCapabilities } from './capability-tool.ts'
import { capabilityToolName } from '@teloa/protocol'
import { observeModelAttempts, providerFailureReason } from './model-attempts.ts'
import { observeExecutionTeam } from './execution-team.ts'
import { observeToolActivity, type ToolObservation } from './tool-activity.ts'
import { observeFileReview } from './turn-file-review.ts'
import { observeOriginalInput } from './continuation-history.ts'
import { helperTool } from './execution-helpers.ts'
import { createWriteStream } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import { NativeToolExecutor } from '@deepseek-ai/dsh-tool-executor-native'
import type {} from '@deepseek-ai/dsh-tools'

export const name = 'teloa-execution-stream'
export const inject = ['tools']
export function apply(
  ctx: Context,
  config: {
    allowedTools: string[]
    creatorMode?: boolean
    inspectPrivateCapabilities?: boolean
    questionOnly?: boolean
    modelAttempts?: boolean
    reportWorkingFiles?: boolean
    reviewFiles?: boolean
    reportExecutionTeam?: boolean
    reportToolActivity?: boolean
    reportInputCheckpoint?: boolean
    maxOutputTokens?: number
    materialTools?: { canEdit: boolean }
    projectMilestones?: boolean
    projectAdjustments?: true
    projectRetrospective?: true
    recordEntry?: boolean
    employeeScripts?: boolean
    employeeCli?: boolean
    employeeLocalMcp?: boolean
    recordChanges?: boolean
    readSkills?: boolean
    sharedReadPaths?: string[]
  },
) {
  const observations = new Map<string, { session: string; value: ToolObservation }>()
  if (config.questionOnly) {
    if (
      config.recordEntry ||
      config.inspectPrivateCapabilities ||
      config.employeeScripts ||
      config.employeeCli ||
      config.employeeLocalMcp ||
      config.recordChanges ||
      config.materialTools ||
      config.projectMilestones ||
      config.projectAdjustments ||
      config.projectRetrospective ||
      config.readSkills ||
      config.sharedReadPaths ||
      config.allowedTools.length
    )
      throw Error('invalid_question_tools')
    ctx.tools.guard(() => 'question_has_no_tools')
    ctx.on('system-prompt/assemble', async () => ({
      sections: [
        {
          name: 'side-question',
          text: 'Answer the private question using the supplied text. You have no tools.',
          interpolate: false,
        },
      ],
      contexts: [],
      variables: {},
      tools: [],
    }))
    ctx.on('llm/stream', async function* (request, next) {
      if (request.tools?.length) throw Error('question_tools_unavailable')
      yield* next()
    })
  } else {
    if (config.sharedReadPaths) {
      const shared = new Set(config.sharedReadPaths)
      ctx.tools.guard((execution) => {
        if (execution.name !== 'read' && execution.name !== 'read_image') return
        const args = execution.arguments
        if (
          !args ||
          typeof args !== 'object' ||
          !('file_path' in args) ||
          typeof args.file_path !== 'string' ||
          !shared.has(args.file_path)
        )
          return 'outside_shared_files'
      })
    }
    if (config.recordChanges) registerRecordChanges(ctx)
    if (config.recordEntry) registerRecordEntry(ctx)
    if (config.employeeScripts) registerEmployeeScripts(ctx)
    if (config.employeeCli) registerEmployeeCli(ctx)
    if (config.employeeLocalMcp) registerEmployeeLocalMcp(ctx)
    if (config.materialTools)
      registerMaterialTools(
        ctx,
        config.materialTools.canEdit,
        config.reportToolActivity
          ? (session, call, savedMaterial) =>
              observations.set(call, { session, value: { savedMaterial } })
          : undefined,
      )
    if (config.readSkills) registerSkillTool(ctx)
    if (config.projectMilestones)
      registerProjectMilestoneTools(
        ctx,
        config.projectAdjustments,
        config.projectRetrospective,
        config.reportToolActivity
          ? (session, call, projectReceipt) =>
              observations.set(call, { session, value: { projectReceipt } })
          : undefined,
      )
    if (config.inspectPrivateCapabilities)
      registerPrivateCapabilities(
        ctx,
        config.reportToolActivity
          ? (session, call, capabilities) =>
              observations.set(call, { session, value: { capabilities } })
          : undefined,
      )
  }
  const output = createWriteStream('', { fd: 3, autoClose: false })
  if (config.reviewFiles && !config.questionOnly)
    observeFileReview(ctx, (sessionId, files, total) =>
      output.write(JSON.stringify({ sessionId, files, reviewTotal: total }) + '\n'),
    )
  if (config.reportInputCheckpoint && !config.questionOnly && !config.creatorMode)
    observeOriginalInput(ctx, (inputCheckpoint) =>
      output.write(JSON.stringify({ inputCheckpoint }) + '\n'),
    )
  if (config.reportToolActivity && !config.questionOnly)
    observeToolActivity(
      ctx,
      (sessionId, toolCall, shell) =>
        output.write(JSON.stringify({ sessionId, toolCall, shell }) + '\n'),
      (session, call) => {
        const item = observations.get(call)
        if (item?.session !== session) return
        observations.delete(call)
        return item.value
      },
    )
  if (config.reportExecutionTeam && !config.questionOnly)
    ctx.inject(['agents', 'agentTeams', 'subagents'], (scope) =>
      observeExecutionTeam(scope, (sessionId, view) =>
        output.write(JSON.stringify({ sessionId, executionTeam: view }) + '\n'),
      ),
    )
  if (config.reportWorkingFiles && !config.questionOnly) {
    ctx.on('tools/result', (exec, result) => {
      if (
        !exec.agent ||
        exec.parent ||
        result.isError ||
        (exec.name !== 'write' && exec.name !== 'edit')
      )
        return
      const meta = result.meta
      if (meta && typeof meta === 'object' && !Array.isArray(meta) && typeof meta.path === 'string')
        output.write(
          JSON.stringify({ sessionId: String(exec.agent.id), producedPath: meta.path }) + '\n',
        )
    })
  }
  let writable = true
  if (config.modelAttempts || config.maxOutputTokens)
    observeModelAttempts(
      ctx,
      (attempt) => {
        if (config.modelAttempts) output.write(JSON.stringify({ attempt }) + '\n')
      },
      config.maxOutputTokens
        ? {
            remaining: config.maxOutputTokens,
            exhausted: () => output.write(JSON.stringify({ modelLimit: 'output' }) + '\n'),
          }
        : undefined,
    )
  output.on('error', () => {
    writable = false
  })
  ctx.effect(() => () => {
    output.end()
  })
  ctx.on('session/event', (session, event) => {
    if (session.header.parentSession || event.type !== 'turn/end') return
    const { reason } = event.data
    output.write(
      JSON.stringify({
        sessionId: String(session.id),
        modelFailure: reason.kind === 'error' ? providerFailureReason(reason.error) : null,
      }) + '\n',
    )
  })
  ctx.on('agent/created', ({ agent }) => {
    const granted = agent.session.header.parentSession
      ? config.allowedTools.filter(
          (name) =>
            name !== helperTool && name !== capabilityToolName && !name.startsWith('team_task_'),
        )
      : config.allowedTools
    // The creator roster supplies tools in a parent preset scope. Its scoped executor below
    // applies the same grant to the inherited and local definitions.
    if (!config.creatorMode) {
      const global = new Set(ctx.tools.definitions().map((tool) => tool.name))
      agent.ctx.tools.restrict({ allow: granted.filter((name) => global.has(name)) })
    }
    if (
      config.inspectPrivateCapabilities &&
      !config.creatorMode &&
      !agent.session.header.parentSession
    )
      agent.ctx.on('system-prompt/assemble', async (_input, _context, next) => {
        const prompt = await next()
        return {
          ...prompt,
          sections: [
            ...prompt.sections,
            { name: 'teloa-file-references', text: FILE_REFERENCE_PROMPT, interpolate: false },
            {
              name: 'teloa-project-proposals',
              text: 'When the owner asks to create or draft a project, explain the proposed project and the people to add. Use one fenced block labeled teloa-project containing a JSON object with title and goal, and optionally scope, outOfScope, acceptance, dueDate, employeeIds and leaderId. Include employee IDs only if explicitly known, and describe other suggestions by name outside the block. This presents a review form to the owner, who chooses the members and confirms creation. Do not assume a project already exists.',
              interpolate: false,
            },
            {
              name: 'teloa-permission-proposals',
              text: 'When the owner requests a change to an employee’s tool permissions, describe the exact requested team, employee, and tools. Use one fenced block labeled teloa-permissions containing a JSON object with team, employee and changes. Each change contains action ("grant" or "revoke"), application, account and the tool key. Use exact supplied names or IDs. Ask for missing details. Never include credentials. Teloa reviews this proposal with the owner before applying it.',
              interpolate: false,
            },
          ],
        }
      })
    if (config.creatorMode || config.reportExecutionTeam) {
      // Native presets can register agent-scoped tools. Check both execution and the model's tool list.
      const allowed = new Set(granted)
      agent.ctx.tools.guard((execution) =>
        allowed.has(execution.name) ? undefined : 'tool_not_enabled',
      )
      const executor = new NativeToolExecutor(agent.ctx)
      agent.ctx.tools.setExecutor({
        describe: (tools) => executor.describe(tools.filter((tool) => allowed.has(tool.name))),
        execute: (input) => executor.execute(input),
      })
    }
    return undefined
  })
  // DSH keeps provisional text off its durable JSONL. Project that native feed on a private pipe.
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    if (!writable || output.writableLength > 256 * 1024) return
    if (frame.type === 'start')
      output.write(JSON.stringify({ sessionId: String(agent.id), reset: true, text: '' }) + '\n')
    else if (frame.type === 'chunk' && frame.chunk.type === 'text-delta' && frame.chunk.text)
      output.write(
        JSON.stringify({ sessionId: String(agent.id), reset: false, text: frame.chunk.text }) +
          '\n',
      )
  })
}
