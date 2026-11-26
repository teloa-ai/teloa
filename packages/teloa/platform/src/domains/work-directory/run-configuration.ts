import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { TaskRunConfiguration } from '@teloa/protocol'
import type { HandoffDownload } from '@teloa/protocol/node'
import { sendEvidence } from '../evidence/index.ts'
import { HttpError, type RequestContext } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

type IssuedInput = Omit<TaskRunConfiguration, 'files' | 'issuedAt'> & {
  issuedAt: Date | null
  handoffId: string | null
  recipientId: string | null
  pinned: HandoffDownload[] | null
}
async function inputFor(client: PoolClient, owner: TeamScope, { params, url }: RequestContext) {
  if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
  const { rows } = await client.query<IssuedInput>(
    `SELECT e.id AS "executionId",m.id AS "messageId",m.body AS title,
       e.place->>'directory' AS directory,u.issued_at AS "issuedAt",u.public_settings AS settings,
       h.id AS "handoffId",u.employee_id AS "recipientId",u.handoff_files AS pinned
     FROM work_tasks t JOIN visible_teams d ON d.id=t.team_id
     JOIN conversations c ON c.id=t.conversation_id AND c.workspace_id=d.workspace_id
     JOIN executions e ON e.task_id=t.id AND e.conversation_id=c.id
     JOIN work_turns u ON u.task_id=t.id AND u.execution_id=e.id AND u.workspace_id=c.workspace_id
     JOIN conversation_messages m ON m.id=e.input_id AND m.conversation_id=c.id
       AND m.execution_id=e.id AND m.role='user'
     LEFT JOIN work_handoffs h ON h.child_task=t.id AND h.workspace_id=c.workspace_id
     WHERE t.id::text=$1 AND e.id::text=$2 AND c.workspace_id=$3 AND c.owner_id=$4`,
    [params.id, params.execution, owner.workspace.id, owner.userId],
  )
  if (!rows[0]) throw new HttpError(404, 'execution_not_found')
  return rows[0]
}

export const taskRunConfigurationPlugin = {
  inject: ['http', 'identity', 'database', 'handoffAccess'],
  apply(ctx: Context) {
    const path = '/api/work/tasks/:id/executions/:execution/configuration'
    ctx.http.route(ctx, 'GET', path, async (req) => {
      const owner = await ctx.identity.require(req.request)
      return ctx.database.transaction(async (client) => {
        const { pinned, handoffId, recipientId, ...record } = await inputFor(client, owner, req)
        const files =
          pinned?.length && handoffId && recipientId
            ? await ctx.handoffAccess.visibleRunFiles(client, owner, handoffId, recipientId, pinned)
            : []
        return { ...record, files }
      })
    })
    ctx.http.route(ctx, 'GET', path + '/files/:edition/:kind/:file', async (req) => {
      const owner = await ctx.identity.require(req.request)
      const readable = await ctx.database.transaction(async (client) => {
        const { pinned, handoffId, recipientId } = await inputFor(client, owner, req)
        const file = pinned?.find(
          (f) =>
            f.editionId === req.params.edition &&
            f.id === req.params.file &&
            f.kind === req.params.kind,
        )
        if (!file || !handoffId || !recipientId)
          throw new HttpError(404, 'handoff_file_not_visible')
        return ctx.handoffAccess.download(client, owner, handoffId, recipientId, file)
      })
      await sendEvidence(req.response, readable)
    })
  },
}
