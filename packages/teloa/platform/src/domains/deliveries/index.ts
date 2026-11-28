import type { Context } from 'cordis'
import { deliveryCommand, endGapRequest } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { WorkDeliveries } from './commands.ts'
import { readFollowUp, endFollowUp } from './follow-ups.ts'
import { mountProjectReports } from './project-reports.ts'
import { registerDeliveryReceipt } from './command-receipts.ts'
export { registerTaskReceipt, registerDeliveryReceipt } from './command-receipts.ts'
export { ownedProjectReports } from './project-reports.ts'
export { readFollowUp } from './follow-ups.ts'
export { WorkDeliveries } from './commands.ts'
function numberOf(raw: string) {
  if (!/^[1-9]\d{0,8}$/.test(raw)) throw new HttpError(400, 'invalid_report_version')
  return Number(raw)
}
declare module 'cordis' {
  interface Context {
    workDeliveries: WorkDeliveries
  }
}
export const deliveriesPlugin = {
  inject: [
    'database',
    'assignments',
    'projectAssignments',
    'handoffAccess',
    'teamResources',
    'businessRecords',
    'recordVisibility',
    'evidence',
    'http',
    'identity',
  ],
  apply(ctx: Context) {
    mountProjectReports(ctx)
    const reports = new WorkDeliveries(ctx)
    ctx.set('workDeliveries', reports)
    const route = '/api/teams/:team/assignments/:task/delivery'
    registerDeliveryReceipt(ctx, reports, route + '/commands', 'delivery')
    ctx.http.route(ctx, 'GET', route + '/follow-up', async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request),
        employee = url.searchParams.get('asEmployee')
      const through = url.searchParams.get('through')
      if (
        through !== null &&
        (!/^(0|[1-9]\d{0,18})$/.test(through) || BigInt(through) > 9223372036854775807n)
      )
        throw new HttpError(400, 'invalid_snapshot_position')
      return ctx.database.transaction(async (client) =>
        readFollowUp(
          reports,
          client,
          owner,
          await reports.task(client, owner, params.team!, params.task!, employee),
          employee,
          through,
        ),
      )
    })
    ctx.http.route(ctx, 'POST', route + '/follow-up/end', async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        input = endGapRequest.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_follow_up_end')
      return ctx.database.transaction(async (client) =>
        endFollowUp(
          reports,
          client,
          owner,
          await reports.task(client, owner, params.team!, params.task!, null, true),
          input.data,
        ),
      )
    })
    ctx.http.route(ctx, 'GET', route, async ({ params, request, url }) => {
      const raw = url.searchParams.get('before')
      return reports.history(
        await ctx.identity.require(request),
        params.team!,
        params.task!,
        url.searchParams.get('asEmployee'),
        raw === null ? null : numberOf(raw),
      )
    })
    ctx.http.route(ctx, 'GET', route + '/versions/:version', async ({ params, request, url }) => {
      const owner = await ctx.identity.require(request),
        employee = url.searchParams.get('asEmployee')
      return ctx.database.transaction(async (client) =>
        reports.detail(
          client,
          owner,
          await reports.task(client, owner, params.team!, params.task!, employee),
          employee,
          numberOf(params.version!),
        ),
      )
    })
    ctx.http.route(ctx, 'POST', route + '/commands', async ({ params, request }) => {
      const owner = await ctx.identity.require(request),
        input = deliveryCommand.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_delivery_command')
      return ctx.database.transaction((client) =>
        reports.apply(
          client,
          owner,
          params.team!,
          params.task!,
          { kind: 'owner', id: owner.userId },
          input.data,
        ),
      )
    })
  },
}
