import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-subagent'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ExecutionTeamSnapshot } from '@teloa/protocol'

type Member = ExecutionTeamSnapshot['members'][number]
export const helperTool = 'spawn_teammate'

/** The native activation belongs to this tool call. Only the initiating model receives its reply. */
export function mountExecutionHelpers(
  ctx: Context,
  scope: {
    lead: (candidate?: Agent) => Agent
    admit: (native: string, name: string) => Member
    assign: (root: Agent, task: string, member: Member) => Promise<void>
    publish: () => void
  },
) {
  ctx.tools.register(
    defineTool({
      name: helperTool,
      description:
        'Ask a temporary assistant to handle one part of this execution. Supply its display name and a self-contained instruction. It uses your model and current permissions. Optionally give a pending checklist item. Its answer returns here for you to review.',
      parameters: {
        name: { type: 'string', required: true },
        prompt: { type: 'string', required: true },
        task_id: { type: 'string' },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args, command) {
        const parent = scope.lead(command.agent)
        const prompt = args.prompt.trim(),
          name = args.name.trim()
        if (
          !prompt ||
          Buffer.byteLength(prompt) > 65536 ||
          !name ||
          name.length > 160 ||
          name === 'lead'
        )
          throw Error('invalid_execution_helper')
        command.signal.throwIfAborted()
        const childId = SessionId(randomUUID())
        const member = scope.admit(childId, name)
        try {
          if (args.task_id !== undefined) await scope.assign(parent, args.task_id, member)
          scope.publish()
          const activation = await ctx.subagents.startActivation({
            childId,
            provider: 'spawn',
            delivery: 'caller',
            signal: command.signal,
            label: name,
            parent,
            prompt: [{ type: 'text', text: prompt }],
            maxDepth: 1,
          })
          const interrupt = () => {
            void activation.dispose().catch(() => {})
          }
          command.signal.addEventListener('abort', interrupt, { once: true })
          try {
            if (command.signal.aborted) interrupt()
            const response = await activation.result
            command.signal.throwIfAborted()
            if (response.stopReason !== 'completed') throw Error('execution_helper_incomplete')
            member.status = 'inactive'
            const answer = response.output
              .flatMap((part) => (part.type === 'text' ? [part.text] : []))
              .join('\n')
            return JSON.stringify({ member: member.id, name, answer })
          } finally {
            command.signal.removeEventListener('abort', interrupt)
            await activation.dispose()
          }
        } catch {
          member.status = 'failed'
          throw Error('execution_helper_incomplete')
        } finally {
          scope.publish()
        }
      },
    }),
  )
}
