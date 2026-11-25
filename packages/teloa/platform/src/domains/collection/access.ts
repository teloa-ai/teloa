import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { versionKey } from '@teloa/protocol'
import type { CollectionInput } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import type { SourceRule } from '../sources/index.ts'
type Request = Pick<CollectionInput, 'endpoint' | 'cursor' | 'mapping' | 'authentication'>
/** Resolve the selected collector and connection at dispatch, then keep the secret within that request. */
export async function withSourceRequest<T>(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  rule: SourceRule,
  perform: (input: Request) => Promise<T>,
) {
  const { source: mapping } = await ctx.businessSources.definitions(client, rule)
  if (mapping.history !== 'queryable') throw new HttpError(409, 'source_history_not_supported')
  const { connection, collector } = await ctx.businessSources.verifyBindings(
    client,
    owner,
    rule.teamId,
    rule.connectionId,
    rule.collectorId,
    rule.nodeId,
  )
  const adopted = await ctx.teamResources.adopted(client, rule.teamId)
  const source = adopted.find((r) => r.id === rule.definitionId)?.resource
  const reference = source?.dependencies.find((d) => d.name === mapping.application)?.resource
  const adoptedApp =
    reference && adopted.find((r) => versionKey(r.resource) === versionKey(reference))
  const app = adoptedApp?.resource
  if (
    app?.kind !== 'application' ||
    app.definition.transport !== 'http' ||
    !('url' in connection.settings) ||
    !connection.settings.url
  )
    throw new HttpError(409, 'invalid_source_application')
  const input = { endpoint: connection.settings.url, cursor: rule.cursor, mapping }
  if (app.definition.authentication === 'none')
    return perform({ ...input, authentication: { kind: 'none' } })
  if (app.definition.authentication === 'oauth' && adoptedApp) {
    const value = await ctx.applicationOAuth.access(
      owner,
      {
        team: rule.teamId,
        app: adoptedApp.id,
        connection: connection.id,
        identity: collector.id,
      },
      input.endpoint,
    )
    return perform({ ...input, authentication: { kind: 'bearer', value } })
  }
  if (app.definition.authentication !== 'bearer')
    throw new HttpError(409, 'unsupported_source_authentication')
  const selected = [collector.settings.secret, connection.settings.secret].filter(
    (s) => s.mode !== 'none',
  )
  if (!selected.length) throw new HttpError(409, 'source_credential_missing')
  if (
    new Set(
      selected.map((s) =>
        s.mode === 'platform' ? 'vault:' + s.credentialId : 'env:' + s.variable,
      ),
    ).size !== 1
  )
    throw new HttpError(409, 'source_authentication_ambiguous')
  const secret = selected[0]!
  if (secret.mode === 'environment') {
    if (!rule.nodeId) throw new HttpError(409, 'runtime_credential_needs_node')
    return perform({ ...input, authentication: { kind: 'environment', variable: secret.variable } })
  }
  return ctx.credentials.use(client, owner, rule.teamId, secret.credentialId, (value) =>
    perform({ ...input, authentication: { kind: 'bearer', value } }),
  )
}
