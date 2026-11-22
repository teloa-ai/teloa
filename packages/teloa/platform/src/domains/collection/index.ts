import type { Context } from 'cordis'
import { versionKey } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { readHistory } from './http-feed.ts'

export class SourceCollection {
  private readonly ctx: Context
  constructor(ctx: Context) {
    this.ctx = ctx
  }
  async sync(owner: TeamScope, team: string, source: string, ruleId: string) {
    const ctx = this.ctx
    let start: string | null | undefined
    try {
      const result = await ctx.database.transaction(async (client) => {
        const rule = await ctx.businessSources.rule(client, owner, team, source, ruleId)
        if (rule.nodeId) throw new HttpError(409, 'source_assigned_to_node')
        const { source: mapping } = await ctx.businessSources.definitions(client, rule)
        if (mapping.history !== 'queryable')
          throw new HttpError(409, 'source_history_not_supported')
        const { connection, collector } = await ctx.businessSources.verifyBindings(
          client,
          owner,
          team,
          rule.connectionId,
          rule.collectorId,
          null,
        )
        const resources = await ctx.teamResources.adopted(client, team)
        const adopted = resources.find((r) => r.id === rule.definitionId)?.resource
        const reference = adopted?.dependencies.find(
          (d) => d.name === mapping.application,
        )?.resource
        const app = resources.find(
          (r) => reference && versionKey(r.resource) === versionKey(reference),
        )?.resource
        if (
          !app ||
          app.kind !== 'application' ||
          app.definition.transport !== 'http' ||
          !('url' in connection.settings) ||
          !connection.settings.url
        )
          throw new HttpError(409, 'invalid_source_application')
        const endpoint = connection.settings.url
        start = rule.cursor
        const read = (credential?: string) =>
          readHistory(endpoint, rule.cursor, mapping, credential)
        if (app.definition.authentication === 'none') return read()
        if (app.definition.authentication !== 'bearer')
          throw new HttpError(409, 'unsupported_source_authentication')
        const id = new Set(
          [collector, connection].flatMap((a) =>
            a.settings.secret.mode === 'platform' ? [a.settings.secret.credentialId] : [],
          ),
        )
        if (id.size !== 1)
          throw new HttpError(
            409,
            id.size ? 'source_authentication_ambiguous' : 'source_credential_missing',
          )
        return ctx.credentials.use(client, owner, team, [...id][0]!, read)
      })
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
      return { rule, batches }
    })
  }
}
declare module 'cordis' {
  interface Context {
    sourceCollection: SourceCollection
  }
}
export const collectionPlugin = {
  inject: [
    'database',
    'businessSources',
    'businessRecords',
    'credentials',
    'teamResources',
    'http',
    'identity',
  ],
  apply(ctx: Context) {
    const collection = new SourceCollection(ctx)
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
