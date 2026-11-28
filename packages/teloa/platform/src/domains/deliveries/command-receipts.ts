import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { taskReceiptLookup, type TaskReceiptKind } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import type { ReportStore } from './store.ts'

type Reader = (
  client: PoolClient,
  owner: TeamScope,
  team: string,
  task: string,
  requestId: string,
) => Promise<{ proof: string; result: unknown } | undefined>

export function registerTaskReceipt(
  ctx: Context,
  reports: ReportStore,
  path: string,
  kind: TaskReceiptKind,
  read: Reader,
) {
  ctx.http.route(ctx, 'GET', path + '/requests/:requestId', async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const lookup = taskReceiptLookup.safeParse({
      ...Object.fromEntries(url.searchParams),
      requestId: params.requestId,
    })
    if (!lookup.success) throw new HttpError(422, 'invalid_task_command_receipt')
    const { requestId, proof } = lookup.data
    return ctx.database.transaction(async (client) => {
      const { taskId, teamId } = await reports.task(client, owner, params.team!, params.task!, null)
      const saved = await read(client, owner, teamId, taskId, requestId)
      const identity = { requestId, proof, kind, teamId, taskId }
      if (!saved) return { state: 'missing', ...identity }
      if (saved.proof !== proof) throw new HttpError(409, 'task_command_input_changed')
      return { state: 'received', ...identity, result: saved.result }
    })
  })
}

export function registerDeliveryReceipt(
  ctx: Context,
  reports: ReportStore,
  path: string,
  kind: 'control' | 'delivery',
) {
  registerTaskReceipt(ctx, reports, path, kind, async (client, owner, team, task, requestId) => {
    const saved = await client.query<{ proof: string; result: unknown }>(
      `SELECT input_digest AS proof, receipt AS result FROM work_delivery_requests
       WHERE team_id=$1 AND task_id=$2 AND request_id=$3 AND actor->>'kind'='owner' AND actor->>'id'=$4
         AND (command IN ('pause','resume','cancel'))=$5`,
      [team, task, requestId, owner.userId, kind === 'control'],
    )
    return saved.rows[0]
  })
}
