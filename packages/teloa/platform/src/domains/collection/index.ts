import type { Context } from 'cordis'
import type { KeyObject } from 'node:crypto'
import { readHistory, SourceReadError } from '@teloa/source-http'
import { NodeCollectionJobs } from './node-jobs.ts'
import { withSourceRequest } from './access.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

export class SourceCollection {
  private readonly ctx: Context
  private readonly jobs: NodeCollectionJobs | undefined
  constructor(ctx: Context, jobs?: NodeCollectionJobs) {
    this.jobs = jobs
    this.ctx = ctx
  }
  async sync(owner: TeamScope, team: string, source: string, ruleId: string) {
    const ctx = this.ctx
    let start: string | null | undefined
    try {
      const result = await ctx.database.transaction(async (client) => {
        const rule = await ctx.businessSources.rule(client, owner, team, source, ruleId)
        start = rule.cursor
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
          return this.jobs.queue(client, rule)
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
      if ('jobId' in result) {
        await this.jobs!.dispatch()
        return result
      }
      const receipt = await ctx.businessRecords.commitPage(
        owner,
        team,
        source,
        ruleId,
        { kind: 'platform' },
        result.page,
      )
      return { ...receipt, hasMore: result.hasMore }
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
      throw error
    }
  }
  async progress(owner: TeamScope, team: string, source: string, ruleId: string) {
    return this.ctx.database.transaction(async (client) => {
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
      return { rule, batches, latestJob }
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
    teamResources: { required: true },
    http: { required: true },
    identity: { required: true },
    files: { required: true },
    nodes: { required: false },
  },
  apply(ctx: Context, options: { key?: KeyObject }) {
    const jobs = options.key ? new NodeCollectionJobs(ctx, options.key) : undefined
    if (jobs) {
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
    const route = '/api/teams/:team/sources/:source/rules/:rule'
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
