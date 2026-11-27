import { backgroundPaused } from '../background-control/index.ts'
import type { Context } from 'cordis'
import type { KeyObject } from 'node:crypto'
import { sourceScheduleInput } from '@teloa/protocol'
import { readHistory, SourceReadError } from '@teloa/source-http'
import { NodeCollectionJobs } from './node-jobs.ts'
import { withSourceRequest } from './access.ts'
import { CollectionSchedules, tickOwner, type CollectionTick } from './schedules.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireTeamIntake, type TeamScope } from '../teams/index.ts'

export { CollectionSchedules, type SourceCadence, type ScheduleUpdate } from './schedules.ts'
export class SourceCollection {
  private readonly ctx: Context
  private readonly jobs: NodeCollectionJobs | undefined
  readonly schedules: CollectionSchedules
  constructor(ctx: Context, jobs?: NodeCollectionJobs) {
    this.jobs = jobs
    this.ctx = ctx
    this.schedules = new CollectionSchedules(ctx.database)
  }
  async sync(
    owner: TeamScope,
    team: string,
    source: string,
    ruleId: string,
    tick?: CollectionTick,
  ) {
    const ctx = this.ctx
    let start: string | null | undefined
    try {
      const result = await ctx.database.transaction(async (client) => {
        const rule = await ctx.businessSources.rule(
          client,
          owner,
          team,
          source,
          ruleId,
          Boolean(tick),
        )
        if (rule.isExample) throw new HttpError(409, 'example_source_offline')
        if (!tick) await requireTeamIntake(client, team)
        start = rule.cursor
        if (tick && !(await this.schedules.admissible(client, tick, rule.cursor))) return null
        if (rule.nodeId) {
          if (!this.jobs) throw new HttpError(503, 'collector_gateway_unavailable')
          await ctx.businessSources.verifyBindings(
            client,
            owner,
            team,
            rule.connectionId,
            rule.collectorId,
            rule.nodeId,
          )
          const job = await this.jobs.queue(client, rule, !tick)
          if (tick) await this.schedules.finish(client, tick, 'delegated', null, null, job.jobId)
          return job
        }
        return withSourceRequest(
          ctx,
          client,
          owner,
          rule,
          async ({ endpoint, cursor, mapping, authentication }) => {
            if (authentication.kind === 'environment')
              throw new HttpError(409, 'runtime_credential_needs_node')
            try {
              return await readHistory(
                endpoint,
                cursor,
                mapping,
                authentication.kind === 'bearer' ? authentication.value : undefined,
              )
            } catch (err) {
              if (err instanceof SourceReadError) throw new HttpError(err.status, err.message)
              throw err
            }
          },
        )
      })
      if (!result) return
      if ('jobId' in result) {
        await this.jobs!.dispatch()
        return result
      }
      return await ctx.database.transaction(async (client) => {
        if (tick) {
          const rule = await ctx.businessSources.rule(client, owner, team, source, ruleId, true)
          if (!(await this.schedules.admissible(client, tick, rule.cursor, false))) return
        }
        const receipt = await ctx.businessRecords.commitInTransaction(
          client,
          owner,
          team,
          source,
          ruleId,
          { kind: 'platform' },
          result.page,
        )
        if (tick) await this.schedules.finish(client, tick, 'complete', receipt)
        return { ...receipt, hasMore: result.hasMore }
      })
    } catch (error) {
      if (
        start !== undefined &&
        error instanceof HttpError &&
        error.message !== 'source_cursor_changed'
      ) {
        await ctx.database.pool.query(
          'UPDATE business_sync_rules SET last_error=$1 WHERE id=$2 AND source_id=$3 AND cursor_value IS NOT DISTINCT FROM $4',
          [error.message, ruleId, source, start],
        )
      }
      if (!tick) throw error
      await ctx.database.transaction((client) =>
        this.schedules.finish(
          client,
          tick,
          'failed',
          null,
          error instanceof HttpError ? error.message : 'source_read_failed',
        ),
      )
    }
  }
  async runScheduled() {
    const tick = await this.schedules.claimRead()
    if (tick) await this.sync(tickOwner(tick), tick.teamId, tick.sourceId, tick.ruleId, tick)
  }
  async progress(owner: TeamScope, team: string, source: string, ruleId: string) {
    return this.ctx.database.transaction(async (client) => {
      // The cursor, completed receipt and recorded batches belong to one observation.
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
      const rule = await this.ctx.businessSources.rule(client, owner, team, source, ruleId)
      const batches = (
        await client.query(
          'SELECT id,from_cursor AS "fromCursor",next_cursor AS "nextCursor",coverage,gaps,observed_at AS "observedAt" FROM business_sync_batches WHERE rule_id=$1 ORDER BY observed_at DESC,id DESC LIMIT 50',
          [ruleId],
        )
      ).rows
      const latestJob =
        (
          await client.query(
            'SELECT id,state,from_cursor AS "fromCursor",failure,receipt,finished_at AS "finishedAt" FROM business_collection_jobs WHERE rule_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1',
            [ruleId],
          )
        ).rows[0] ?? null
      return {
        rule,
        batches,
        latestJob,
        workspacePaused: await backgroundPaused(client, owner.workspace.id, false),
        schedule: await this.schedules.current(client, ruleId),
        lastTick: await this.schedules.last(client, ruleId),
      }
    })
  }
}
declare module 'cordis' {
  interface Context {
    sourceCollection: SourceCollection
  }
}
export const collectionPlugin = {
  inject: {
    database: { required: true },
    businessSources: { required: true },
    businessRecords: { required: true },
    credentials: { required: true },
    applicationOAuth: { required: true },
    teamResources: { required: true },
    http: { required: true },
    identity: { required: true },
    files: { required: true },
    nodes: { required: false },
  },
  apply(ctx: Context, options: { key?: KeyObject }) {
    const jobs = options.key ? new NodeCollectionJobs(ctx, options.key) : undefined
    if (jobs) {
      ctx.nodes?.registerCollection(
        ctx,
        (request, binding) => jobs.listenerInput(request, binding),
        (result, token, binding, read, signal) =>
          jobs.listenerResult(result, token, binding, read, signal),
      )
      const route = '/node/collections/:job/'
      ctx.http.route(ctx, 'POST', route + 'input', ({ params, request }) =>
        jobs.input(params.job!, request),
      )
      ctx.http.route(ctx, 'POST', route + 'manifest', ({ params, request }) =>
        jobs.manifest(params.job!, request),
      )
      ctx.http.route(ctx, 'PUT', route + 'parts/:part', ({ params, request }) =>
        jobs.part(params.job!, params.part!, request),
      )
      ctx.http.route(ctx, 'POST', route + 'complete', ({ params, request }) =>
        jobs.complete(params.job!, request),
      )
      ctx.http.route(ctx, 'POST', route + 'failure', ({ params, request }) =>
        jobs.fail(params.job!, request),
      )
      const timer = setInterval(() => void jobs.dispatch().catch(() => {}), 1000).unref()
      const cleanup = setInterval(() => void jobs.clean().catch(() => {}), 60000).unref()
      ctx.on('dispose', () => {
        clearInterval(timer)
        clearInterval(cleanup)
      })
    }
    const collection = new SourceCollection(ctx, jobs)
    ctx.set('sourceCollection', collection)
    let reading = false
    const periodic = setInterval(() => {
      if (reading || !ctx.database.ready) return
      reading = true
      void collection
        .runScheduled()
        .catch(() =>
          console.error('Scheduled source read unavailable. The checkpoint is retained.'),
        )
        .finally(() => {
          reading = false
        })
    }, 500).unref()
    ctx.on('dispose', () => clearInterval(periodic))
    const route = '/api/teams/:team/sources/:source/rules/:rule'
    ctx.http.route(ctx, 'PUT', route + '/schedule', async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      const input = sourceScheduleInput.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_source_schedule')
      return ctx.database.transaction(async (client) => {
        const rule = await ctx.businessSources.rule(
          client,
          owner,
          params.team!,
          params.source!,
          params.rule!,
          true,
        )
        if (rule.isExample) throw new HttpError(409, 'example_source_offline')
        return collection.schedules.set(client, rule.ruleId, input.data)
      })
    })
    ctx.http.route(ctx, 'POST', route + '/sync', async ({ request, params }) =>
      collection.sync(
        await ctx.identity.require(request),
        params.team!,
        params.source!,
        params.rule!,
      ),
    )
    ctx.http.route(ctx, 'GET', route + '/progress', async ({ request, params }) =>
      collection.progress(
        await ctx.identity.require(request),
        params.team!,
        params.source!,
        params.rule!,
      ),
    )
  },
}
