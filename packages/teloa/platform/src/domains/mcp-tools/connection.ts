import type { IncomingMessage } from 'node:http'
import type { PoolClient } from 'pg'
import type { Context } from 'cordis'
import { changeMcpConnection, type McpConnectionReview } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { mcpCredentialSource, mcpTarget } from './store.ts'

export async function requireMcpOwner(ctx: Context, request: IncomingMessage, url: URL) {
  const owner = await ctx.identity.require(request)
  if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
  return owner
}

/** Called after locking the team's adopted application. A grant added while the form was open changes the review. */
async function review(
  c: PoolClient,
  team: string,
  app: string,
  target: Awaited<ReturnType<typeof mcpTarget>>,
): Promise<McpConnectionReview> {
  const current =
    (
      await c.query<NonNullable<McpConnectionReview['current']>>(
        `SELECT a.id,a.name,a.settings->>'url' AS url FROM team_resource_bindings b JOIN team_accounts a ON a.id=b.account_id
     WHERE b.resource_id=$1 AND b.kind='connection'`,
        [app],
      )
    ).rows[0] ?? null
  const grants = (
    await c.query<McpConnectionReview['grants'][number]>(
      `SELECT g.id,p.name AS employee,a.name AS account,g.tool FROM employee_tool_grants g
      JOIN team_employees p ON p.id=g.employee_id AND p.team_id=$2 JOIN team_accounts a ON a.id=g.account_id
      WHERE g.application_id=$1 AND g.revoked_at IS NULL ORDER BY g.id`,
      [app, team],
    )
  ).rows
  const open = (
    await c.query<{ id: string }>(
      `SELECT o.id FROM work_action_calls b JOIN work_operations o ON o.id=b.operation_id WHERE b.application_id=$1
      AND b.team_id=$2 AND b.connection_id=$3 AND o.state NOT IN ('confirmed','cancelled') ORDER BY o.id`,
      [app, team, current?.id ?? null],
    )
  ).rows
  const digest = sha256(
    canonicalJson({
      team,
      app,
      current,
      grants,
      open,
      nodeId: target.nodeId,
      definition: target.definition,
    }),
  )
  return {
    digest,
    current,
    grants,
    unsettled: open.length,
    authentication: target.definition.definition.authentication,
  }
}

export function mountMcpConnection(ctx: Context) {
  const path = '/api/teams/:team/applications/:app/mcp-connection'
  ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
    const owner = await requireMcpOwner(ctx, request, url)
    return ctx.database.transaction(async (c) =>
      review(c, params.team!, params.app!, await mcpTarget(c, owner, params.team!, params.app!)),
    )
  })
  ctx.http.route(ctx, 'POST', path, async ({ request, params, url }) => {
    const owner: TeamScope = await requireMcpOwner(ctx, request, url),
      team = params.team!,
      app = params.app!
    const parsed = changeMcpConnection.safeParse(await jsonBody(request))
    if (!parsed.success) throw new HttpError(422, 'invalid_mcp_connection')
    const input = parsed.data,
      signature = sha256(canonicalJson(input))
    return ctx.database.retryRolledBackTransaction(async (c) => {
      const target = await mcpTarget(c, owner, team, app)
      const prior = (
        await c.query<{ input_digest: string; connection_id: string | null }>(
          'SELECT input_digest,connection_id FROM team_mcp_connection_requests WHERE application_id=$1 AND request_id=$2 AND owner_id=$3',
          [app, input.requestId, owner.userId],
        )
      ).rows[0]
      if (prior) {
        if (prior.input_digest !== signature)
          throw new HttpError(409, 'mcp_connection_request_conflict')
        return { connectionId: prior.connection_id }
      }
      if ((await review(c, team, app, target)).digest !== input.expectedDigest)
        throw new HttpError(409, 'mcp_connection_review_changed')
      let connectionId: string | null = null
      if (input.target.kind !== 'disconnect') {
        const account =
          input.target.kind === 'existing'
            ? await ctx.teamAccess.requireAccount(c, owner, team, input.target.id, 'connection')
            : await ctx.teamAccess.addAccountIn(c, owner, {
                kind: 'connection',
                teamId: team,
                name: input.target.name,
                settings: input.target.settings,
              })
        if (
          target.definition.definition.authentication !== 'oauth' &&
          !mcpCredentialSource(target.definition, account.settings)
        )
          throw new HttpError(409, 'mcp_connection_credential_required')
        connectionId = account.id
      }
      await ctx.teamAccess.bindIn(c, owner, team, app, 'connection', connectionId)
      await c.query(
        'INSERT INTO team_mcp_connection_requests(application_id,request_id,owner_id,input_digest,connection_id) VALUES($1,$2,$3,$4,$5)',
        [app, input.requestId, owner.userId, signature, connectionId],
      )
      return { connectionId }
    })
  })
}
