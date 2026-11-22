import type { Context } from 'cordis'
import { versionKey } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

export const plansPlugin = {
  inject: ['database', 'businessRecords', 'teamResources', 'identity', 'http'],
  apply(ctx: Context) {
    async function inputFact(owner: TeamScope, team: string, planId: string, factId: string) {
      return ctx.database.transaction(async (client) => {
        const fact = await ctx.businessRecords.fact(client, owner, team, factId)
        const resources = await ctx.teamResources.adopted(client, team)
        const plan = resources.find((r) => r.id === planId)?.resource
        if (!plan || plan.kind !== 'plan') throw new HttpError(404, 'plan_not_found')
        const record = resources.find(
          (r) => r.id === fact.recordTypeId && r.versionId === fact.recordTypeVersionId,
        )?.resource
        if (
          plan.definition.trigger !== 'record-changed' ||
          !record ||
          !plan.dependencies.some(
            (d) =>
              d.resource.kind === 'record-type' && versionKey(d.resource) === versionKey(record),
          )
        )
          throw new HttpError(404, 'plan_fact_out_of_scope')
        return fact
      })
    }
    ctx.http.route(
      ctx,
      'GET',
      '/api/teams/:team/plans/:plan/inputs/:fact',
      async ({ request, params }) =>
        inputFact(await ctx.identity.require(request), params.team!, params.plan!, params.fact!),
    )
  },
}
