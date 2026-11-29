import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import type { ExecutionModelDiagnostics, ModelAttemptView } from '@teloa/protocol'
import { requireConversation } from '../conversations/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

const columns = `SELECT a.id,a.purpose,a.ordinal,a.provider,a.execution_id AS "executionId",a.node_id AS "nodeId",
  a.requested_model AS "providerModel",a.actual_model AS "actualModel",a.status,a.issued_at AS "issuedAt",a.usage,a.price,a.billed,
  a.retry_at AS "retryAt",a.retry_delay_ms AS "retryDelayMs",
  CASE WHEN meter.estimated_cost IS NOT NULL THEN jsonb_build_object('currency',a.price->>'currency','micros',meter.estimated_cost) END AS estimated
  FROM conversation_model_attempts a JOIN work_model_meter meter ON meter.id=a.id AND meter.workspace_id=a.workspace_id`
async function diagnostics(
  c: PoolClient,
  owner: TeamScope,
  id: string,
  online: (node: string) => boolean,
): Promise<ExecutionModelDiagnostics> {
  const row = (
    await c.query<
      Pick<
        ExecutionModelDiagnostics,
        | 'nodeId'
        | 'environmentId'
        | 'state'
        | 'engineSessionId'
        | 'confirmedThrough'
        | 'dispatchedAt'
      >
    >(
      `SELECT e.node_id AS "nodeId",n.environment_id AS "environmentId",e.state,e.engine_session_id AS "engineSessionId",e.through_seq::float8 AS "confirmedThrough",
    (SELECT min(m.first_dispatch) FROM execution_commands m WHERE m.execution_id=e.id) AS "dispatchedAt" FROM executions e JOIN main_conversations v ON v.id=e.conversation_id
    JOIN node_bindings n ON n.node_id=e.node_id WHERE e.id::text=$1 AND v.workspace_id=$2 AND v.owner_id=$3`,
      [id, owner.workspace.id, owner.userId],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'execution_not_found')
  const latest =
    (
      await c.query<ModelAttemptView>(
        columns +
          ' WHERE a.execution_id=$1 AND a.workspace_id=$2 AND a.owner_id=$3 ORDER BY a.ordinal DESC LIMIT 1',
        [id, owner.workspace.id, owner.userId],
      )
    ).rows[0] ?? null
  const connected = online(row.nodeId)
  let phase: ExecutionModelDiagnostics['phase'] = 'waiting'
  if (
    row.state === 'completed' ||
    row.state === 'failed' ||
    row.state === 'cancelled' ||
    row.state === 'needs-review'
  )
    phase = row.state
  else if (!connected) phase = 'offline'
  else if (latest?.retryAt) phase = 'backoff'
  else if (latest?.status === 'running') phase = 'requesting'
  return { ...row, executionId: id, online: connected, phase, latest }
}

export const modelDiagnosticsPlugin = {
  inject: {
    http: { required: true },
    database: { required: true },
    identity: { required: true },
    nodes: { required: false },
  },
  apply(ctx: Context) {
    for (const [resource, column] of [
      ['conversations', 'conversation_id'],
      ['executions', 'execution_id'],
    ] as const)
      ctx.http.route(
        ctx,
        'GET',
        '/' + resource + '/:id/model-usage',
        async ({ request, params, url }) => {
          const owner = await ctx.identity.require(request),
            before = url.searchParams.get('before')
          if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
          if (before && !z.uuid().safeParse(before).success)
            throw new HttpError(422, 'invalid_model_usage_cursor')
          return ctx.database.transaction(async (c) => {
            if (resource === 'conversations') await requireConversation(c, owner, params.id!)
            else {
              const run = await c.query(
                `SELECT 1 FROM executions e JOIN main_conversations v ON v.id=e.conversation_id
               WHERE e.id::text=$1 AND v.workspace_id=$2 AND v.owner_id=$3`,
                [params.id, owner.workspace.id, owner.userId],
              )
              if (!run.rowCount) throw new HttpError(404, 'execution_not_found')
            }
            // Within one run the Node's admitted ordinal is authoritative even if its clock moves back.
            // A conversation spans independent runs and platform jobs, each with its own ordinals.
            const order =
              resource === 'executions'
                ? { position: 'a.ordinal', cursor: 'b.ordinal', latest: 'a.ordinal DESC' }
                : {
                    position: '(a.issued_at,a.id)',
                    cursor: 'b.issued_at,b.id',
                    latest: 'a.issued_at DESC,a.id DESC',
                  }
            const { rows } = await c.query<ModelAttemptView>(
              columns +
                ` WHERE a.workspace_id=$1 AND a.owner_id=$2 AND a.${column}=$3
          AND ($4::uuid IS NULL OR ${order.position}<(SELECT ${order.cursor} FROM conversation_model_attempts b WHERE b.id=$4 AND b.workspace_id=$1 AND b.owner_id=$2 AND b.${column}=$3))
          ORDER BY ${order.latest} LIMIT 51`,
              [owner.workspace.id, owner.userId, params.id, before],
            )
            const attempts = rows.slice(0, 50)
            return { attempts, next: rows.length > 50 ? attempts.at(-1)!.id : null }
          })
        },
      )
    ctx.http.route(ctx, 'GET', '/executions/:id/model-diagnostics', async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) =>
        diagnostics(c, owner, params.id!, (node) => ctx.nodes?.online(node) ?? false),
      )
    })
  },
}
