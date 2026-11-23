import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'

/** Run an already registered private question on the original owner binding. */
export async function runPrivateQuestion(
  ctx: Context,
  owner: TeamScope,
  question: { id: string; conversation: string; environment: string },
  instruction: string,
  authorize: (c: PoolClient) => Promise<void>,
  prompt: (c: PoolClient) => Promise<string>,
) {
  const run = await ctx.executions.start(
    owner,
    question.conversation,
    question.id,
    instruction,
    question.environment,
    null,
    async (c, model) => {
      const node = await ctx.nodes.registry.assistantTarget(c, owner, question.environment)
      if (!ctx.nodes.online(node.nodeId)) throw new HttpError(503, 'node_offline')
      if (!ctx.nodes.supportsQuestion(node.nodeId, !!model))
        throw new HttpError(409, 'node_question_capability_required')
      return { target: node, place: undefined }
    },
    (n) => ctx.nodes.supportsModelAttempts(n),
    {
      kind: 'question',
      authorize,
      prompt,
      model: async (c) => {
        const model = await ctx.workspaceModels.primary(c, owner)
        if (model && !model.available) throw new HttpError(409, 'execution_model_unavailable')
        return model?.id ?? null
      },
    },
  )
  await ctx.nodes.dispatch(run.nodeId, run.executionId)
  return run
}
