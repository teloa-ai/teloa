import type { Context } from 'cordis'
import { assistantMessageInput } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { executionPlaceFor, selection } from '../environments/index.ts'
import { startEmployeeDialogue } from '../employee-dialogues/index.ts'

export const conversationMessagingPlugin = {
  inject: ['identity', 'http', 'database', 'nodes', 'executions', 'teamAccess', 'employeeProfiles'],
  apply(ctx: Context) {
    ctx.http.route(ctx, 'POST', '/conversations/:id/messages', async ({ request, params, url }) => {
      const scope = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const parsed = assistantMessageInput.safeParse(await jsonBody(request))
      if (!parsed.success) throw new HttpError(400, 'invalid_assistant_message')
      const employee = await ctx.database.pool.query(
        'SELECT 1 FROM employee_dialogues d JOIN conversations v ON v.id=d.conversation_id WHERE v.id::text=$1 AND v.workspace_id=$2 AND v.owner_id=$3',
        [params.id!, scope.workspace.id, scope.userId],
      )
      if (employee.rowCount) return startEmployeeDialogue(ctx, scope, params.id!, parsed.data)
      const nodes = ctx.nodes
      const { requestId, text, environmentId, contextRevision } = parsed.data
      const run = await ctx.executions.start(
        scope,
        params.id!,
        requestId,
        text,
        environmentId ?? null,
        contextRevision ?? null,
        async (client, modelId) => {
          const context = await selection(client, scope, params.id!)
          if (context.fixed) throw new HttpError(409, 'employee_environment_fixed')
          if (contextRevision !== undefined && contextRevision !== context.revision)
            throw new HttpError(409, 'context_revision_changed')
          const target = await nodes.registry.assistantTarget(
            client,
            scope,
            environmentId ?? context.environmentId,
          )
          if (!nodes.online(target.nodeId)) throw new HttpError(503, 'node_offline')
          if (modelId && !nodes.supportsPersonalModel(target.nodeId))
            throw new HttpError(409, 'node_model_capability_required')
          return {
            target,
            place: await executionPlaceFor(
              client,
              scope,
              params.id!,
              target,
              context.teamId,
              nodes.supportsWorkspace(target.nodeId),
            ),
          }
        },
        (id) => nodes.supportsModelAttempts(id),
      )
      await nodes.dispatch(run.nodeId, run.executionId)
      return run
    })
  },
}
