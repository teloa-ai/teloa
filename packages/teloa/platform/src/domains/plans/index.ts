import type { Context } from 'cordis'
import {
  versionKey,
  recordAssignment,
  taskReceiptLookup,
  reviewMethod,
  planActivityQuery,
  type PlanInputPage,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireEmployeeIntake, requireTeam, type TeamScope } from '../teams/index.ts'
import { mountPlanHandoffs } from './handoffs.ts'
import { mountPlanArchive } from './archive.ts'
import { mountDialoguePlanActions } from './conversation-actions.ts'
import { RecordPlans } from './record-plans.ts'
import { dispatchScheduledWork } from './scheduled-dispatch.ts'
import { readPlanOccurrences, readScheduleSummary } from '../plan-schedules/index.ts'

export const plansPlugin = {
  inject: [
    'database',
    'businessRecords',
    'teamResources',
    'teamAccess',
    'assignments',
    'recordVisibility',
    'identity',
    'http',
  ],
  apply(ctx: Context) {
    const plans = new RecordPlans(ctx)
    let polling = false,
      disposed = false
    const pump = async () => {
      if (polling || !ctx.database.ready) return
      polling = true
      try {
        for (let i = 0; i < 32 && !disposed; i++) {
          const recorded = await plans.next()
          const scheduled = await dispatchScheduledWork(ctx)
          if (!recorded && !scheduled) break
        }
      } catch {
        if (!disposed)
          console.error('Plan dispatch unavailable. The committed source position is retained.')
      } finally {
        polling = false
      }
    }
    const timer = setInterval(() => void pump(), 500).unref()
    ctx.on('dispose', () => {
      disposed = true
      clearInterval(timer)
    })
    ctx.http.route(
      ctx,
      'POST',
      '/api/teams/:team/assignments',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.requireOwnerView(request, url)
        const typed = recordAssignment.safeParse(await jsonBody(request))
        if (!typed.success) throw new HttpError(422, 'invalid_record_assignment')
        return plans.manual(owner, params.team!, typed.data)
      },
    )
    ctx.http.route(
      ctx,
      'GET',
      '/api/teams/:team/assignments/requests/:requestId',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.requireOwnerView(request, url)
        const lookup = taskReceiptLookup.safeParse({
          requestId: params.requestId,
          proof: url.searchParams.get('proof'),
        })
        if (!lookup.success) throw new HttpError(422, 'invalid_assignment_receipt')
        const { requestId, proof } = lookup.data
        return ctx.database.transaction(async (client) => {
          const { id: teamId } = await requireTeam(client, owner, params.team!)
          await client.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,102))', [
            teamId + ':' + requestId,
          ])
          const saved = (
            await client.query<{ input_digest: string; task_id: string }>(
              'SELECT input_digest,task_id FROM work_assignment_requests WHERE team_id=$1 AND request_id=$2',
              [teamId, requestId],
            )
          ).rows[0]
          const receipt = { teamId, requestId, proof }
          if (!saved) return { ...receipt, state: 'missing' }
          if (saved.input_digest !== proof) throw new HttpError(409, 'assignment_request_changed')
          return { ...receipt, state: 'received', taskId: saved.task_id }
        })
      },
    )
    const path = '/api/teams/:team/plans/:plan'
    mountPlanHandoffs(ctx, path + '/handoffs')
    mountPlanArchive(ctx, path + '/archive')
    mountDialoguePlanActions(ctx)
    ctx.http.route(ctx, 'GET', path + '/schedule', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      return ctx.database.transaction((client) =>
        readScheduleSummary(client, owner, params.team!, params.plan!),
      )
    })
    ctx.http.route(ctx, 'GET', path + '/occurrences', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      return ctx.database.transaction((client) =>
        readPlanOccurrences(
          client,
          owner,
          params.team!,
          params.plan!,
          url.searchParams.get('before'),
        ),
      )
    })
    ctx.http.route(
      ctx,
      'GET',
      '/api/teams/:team/records/:record/versions/:version/assignment-actions',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.requireOwnerView(request, url)
        return ctx.database.transaction((client) =>
          plans.actions(
            client,
            owner,
            params.team!,
            params.record!,
            params.version!,
            url.searchParams.get('fact') ?? '',
          ),
        )
      },
    )
    ctx.http.route(ctx, 'PUT', path + '/reviewer', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = reviewMethod.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_plan_reviewer')
      return ctx.database.transaction(async (client) => {
        await requireTeam(client, owner, params.team!)
        if (input.data.kind === 'employee') {
          await ctx.recordVisibility.actor(client, owner, params.team!, input.data.employeeId)
          await requireEmployeeIntake(client, owner, params.team!, input.data.employeeId)
        }
        const result = await client.query(
          "UPDATE team_resources SET settings=jsonb_set(settings,'{reviewer}',$3::jsonb) WHERE team_id=$1 AND id::text=$2 AND kind='plan'",
          [params.team, params.plan, input.data],
        )
        if (!result.rowCount) throw new HttpError(404, 'plan_not_found')
        return input.data
      })
    })
    ctx.http.route(ctx, 'GET', path + '/activity', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        before = url.searchParams.get('before')
      const parsed = planActivityQuery.safeParse(Object.fromEntries(url.searchParams))
      if (!parsed.success) throw new HttpError(400, 'invalid_plan_activity_range')
      const { fromAt, throughAt, limit } = parsed.data
      if (
        before !== null &&
        (!/^[1-9]\d{0,18}$/.test(before) || BigInt(before) > 9223372036854775807n)
      )
        throw new HttpError(400, 'invalid_plan_cursor')
      return ctx.database.transaction(async (client) => {
        await requireTeam(client, owner, params.team!)
        const plan = (
          await client.query<Omit<PlanInputPage, 'inputs' | 'next'>>(
            `SELECT r.id AS "planId",r.team_id AS "teamId",r.enabled,
              COALESCE(r.settings->'reviewer','{"kind":"owner"}'::jsonb) AS reviewer,
              COALESCE(c.position,0)::text AS position FROM team_resources r
              LEFT JOIN work_plan_cursors c ON c.plan_id=r.id
              WHERE r.id::text=$1 AND r.team_id=$2 AND r.kind='plan'`,
            [params.plan, params.team],
          )
        ).rows[0]
        if (!plan) throw new HttpError(404, 'plan_not_found')
        const rows = (
          await client.query<PlanInputPage['inputs'][number]>(
            `SELECT i.fact_id AS "factId",f.record_id AS "recordId",f.version_id AS "recordVersionId",bi.external_key AS "externalId",f.position::text AS position,i.outcome,i.reason,i.task_id AS "taskId",f.occurred_at AS "occurredAt"
          FROM work_plan_inputs i JOIN business_source_facts f ON f.id=i.fact_id JOIN business_record_index bi ON bi.id=f.record_id AND bi.team_id=f.team_id WHERE i.plan_id=$1 AND f.team_id=$2 AND ($3::bigint IS NULL OR f.position<$3)
          AND ($4::boolean=false OR i.outcome='optional')
          AND ($5::timestamptz IS NULL OR f.occurred_at >= $5)
          AND ($6::timestamptz IS NULL OR f.occurred_at <= $6)
          ORDER BY f.position DESC LIMIT $7`,
            [
              params.plan,
              params.team,
              before,
              url.searchParams.get('optional') === 'true',
              fromAt ?? null,
              throughAt ?? null,
              limit + 1,
            ],
          )
        ).rows
        const inputs = rows.slice(0, limit)
        return { ...plan, inputs, next: rows.length > limit ? inputs.at(-1)!.position : null }
      })
    })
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
      async ({ request, params, url }) =>
        inputFact(
          await ctx.identity.requireOwnerView(request, url),
          params.team!,
          params.plan!,
          params.fact!,
        ),
    )
  },
}
