import { registerRecordChanges } from './record-change-tools.ts'
import { registerRecordEntry } from './record-entry-tools.ts'
import { registerMaterialTools } from './material-tools.ts'
import { registerSkillTool } from './skill-tool.ts'
import { observeModelAttempts } from './model-attempts.ts'
import { observeExecutionTeam } from './execution-team.ts'
import { createWriteStream } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-tools'

export const name = 'teloa-execution-stream'
export const inject = ['tools']
export function apply(
  ctx: Context,
  config: {
    allowedTools: string[]
    creatorMode?: boolean
    questionOnly?: boolean
    modelAttempts?: boolean
    reportWorkingFiles?: boolean
    reportExecutionTeam?: boolean
    maxOutputTokens?: number
    materialTools?: { canEdit: boolean }
    recordEntry?: boolean
    recordChanges?: boolean
    readSkills?: boolean
    sharedReadPaths?: string[]
  },
) {
  if (config.questionOnly) {
    if (
      config.recordEntry ||
      config.recordChanges ||
      config.materialTools ||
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
    if (config.materialTools) registerMaterialTools(ctx, config.materialTools.canEdit)
    if (config.readSkills) registerSkillTool(ctx)
  }
  const output = createWriteStream('', { fd: 3, autoClose: false })
  if (config.reportExecutionTeam && !config.questionOnly)
    ctx.inject(['agents', 'agentTeams'], (scope) =>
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
  if (config.modelAttempts)
    observeModelAttempts(ctx, (attempt) => output.write(JSON.stringify({ attempt }) + '\n'))
  output.on('error', () => {
    writable = false
  })
  ctx.effect(() => () => {
    output.end()
  })
  const cap = config.maxOutputTokens
  if (cap) {
    ctx.on('agent/request', async (_request, next) => {
      const route = await next()
      return { ...route, maxTokens: Math.min(cap, route.maxTokens ?? cap) }
    })
  }
  ctx.on('agent/created', ({ agent }) => {
    agent.ctx.tools.restrict({ allow: config.allowedTools })
    if (config.creatorMode) {
      // The preset registers scoped tools as well as ordinary host tools. Apply the Node grant at both interfaces.
      const allowed = new Set(config.allowedTools)
      agent.ctx.tools.guard((execution) =>
        allowed.has(execution.name) ? undefined : 'tool_not_enabled',
      )
      agent.ctx.on('system-prompt/assemble', async (_input, _context, next) => {
        const prompt = await next()
        return { ...prompt, tools: prompt.tools.filter((tool) => allowed.has(tool.name)) }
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
