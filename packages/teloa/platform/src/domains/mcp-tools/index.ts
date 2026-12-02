import type { KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import { z } from 'zod'
import {
  canonicalJson,
  checkRequestProof,
  mcpDiscoveryInput,
  mcpDiscoveryResult,
  maxMcpInventoryBytes,
  mcpCheckPath,
  requestProof,
  scopedPublicKey,
  sealScopedInput,
  sha256,
  type Binding,
} from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import {
  isLocalMcpProgram,
  localCatalogView,
  startLocalCatalog,
} from '../application-programs/index.ts'
import { mountMcpConnection, requireMcpOwner } from './connection.ts'
import {
  checkIdentity,
  mcpCredentialSource,
  currentCheck,
  finishCheck,
  startCheck,
  viewInventory,
} from './store.ts'
export { observedMcpGrant, requireMcpActionContract } from './permissions.ts'
export {
  applicationConnectionTarget,
  httpCredentialSource,
  mcpCredentialSource,
  mcpTarget,
} from './store.ts'

async function fromNode(
  ctx: Context,
  signingKey: KeyObject,
  id: string,
  step: 'input' | 'result',
  raw: unknown,
  proof: string,
  binding?: Binding,
) {
  const path = mcpCheckPath(id, step)
  const digest = sha256(canonicalJson(raw))
  const response = await ctx.database.transaction(async (c) => {
    const job = await checkIdentity(c, id)
    if (
      binding &&
      (binding.platformId !== job.platform_id ||
        binding.nodeId !== job.node_id ||
        binding.teamId !== job.team_id ||
        binding.userId !== job.owner_id ||
        binding.workspaceId !== job.workspace_id ||
        binding.environmentId !== job.environment_id)
    )
      throw new HttpError(403, 'mcp_probe_rejected')
    if (!checkRequestProof(job.public_key, id, 'POST', path, digest, proof))
      throw new HttpError(403, 'mcp_probe_rejected')
    const { owner, target, latest } = await currentCheck(c, job)
    const account = await ctx.teamAccess.requireAccount(
      c,
      owner,
      job.team_id,
      job.connection_id,
      'connection',
    )
    if (!('url' in account.settings) || !account.settings.url)
      throw new HttpError(409, 'mcp_connection_required')
    if (step === 'result') {
      const result = mcpDiscoveryResult.safeParse(raw)
      if (!result.success) throw new HttpError(422, 'invalid_mcp_inventory')
      if (
        result.data.state === 'complete' &&
        result.data.tools.some(
          (tool) => tool.digest !== sha256(canonicalJson({ name: tool.name, ...tool.definition })),
        )
      )
        throw new HttpError(422, 'invalid_mcp_inventory')
      await finishCheck(c, latest, target, result.data, digest)
      return { received: true }
    }
    if (latest.finished_at) throw new HttpError(409, 'mcp_check_closed')
    const key = scopedPublicKey.safeParse(raw)
    if (!key.success) throw new HttpError(422, 'invalid_mcp_probe_key')
    const input = {
      id,
      nodeId: job.node_id,
      teamId: job.team_id,
      applicationId: job.application_id,
      connectionId: job.connection_id,
      endpoint: account.settings.url,
      expiresAt: job.expires_at.toISOString(),
    }
    const seal = async (authentication: z.infer<typeof mcpDiscoveryInput>['authentication']) => {
      const sealed = await sealScopedInput(key.data, mcpDiscoveryInput, {
        ...input,
        authentication,
      })
      return { sealed, proof: requestProof(signingKey, id, 'RESPONSE', path, sha256(sealed)) }
    }
    if (target.definition.definition.authentication === 'oauth') {
      try {
        const value = await ctx.applicationOAuth.access(
          owner,
          {
            team: job.team_id,
            app: job.application_id,
            connection: job.connection_id,
            identity: job.connection_id,
          },
          account.settings.url,
        )
        return seal({ kind: 'bearer', value })
      } catch (error) {
        if (!(error instanceof HttpError) || error.message !== 'oauth_short_token_required')
          throw error
        const failure = { state: 'failed', reason: 'runtime_credential_missing' } as const
        await finishCheck(c, latest, target, failure, sha256(canonicalJson(failure)))
        return error
      }
    }
    const secret = mcpCredentialSource(target.definition, account.settings)
    if (!secret) throw new HttpError(409, 'mcp_connection_credential_required')
    if (secret.mode === 'none') return seal({ kind: 'none' })
    if (secret.mode === 'environment')
      return seal({ kind: 'environment', variable: secret.variable })
    return ctx.credentials.use(c, owner, job.team_id, secret.credentialId, (value) =>
      seal({ kind: 'bearer', value }),
    )
  })
  // Commit the failed check before declining to hand credentials to the Node.
  if (response instanceof HttpError) throw response
  return response
}
export const mcpToolsPlugin = {
  inject: {
    database: { required: true },
    http: { required: true },
    identity: { required: true },
    teamAccess: { required: true },
    credentials: { required: true },
    applicationOAuth: { required: true },
    files: { required: true },
    nodes: { required: false },
  },
  apply(ctx: Context, options: { key?: KeyObject }) {
    mountMcpConnection(ctx)
    const key = options.key
    if (key)
      ctx.nodes?.registerInventoryCheck(
        ctx,
        async (id, recipient, proof, binding) => {
          const envelope = await fromNode(ctx, key, id, 'input', recipient, proof, binding)
          if (!('sealed' in envelope)) throw new HttpError(409, 'mcp_probe_rejected')
          return envelope
        },
        async (id, result, proof, binding) => {
          await fromNode(ctx, key, id, 'result', result, proof, binding)
        },
      )
    const path = '/api/teams/:team/applications/:app/mcp-tools'
    ctx.http.route(ctx, 'GET', '/api/mcp-applications', async ({ request, url }) => {
      const owner = await requireMcpOwner(ctx, request, url)
      const { rows } = await ctx.database.pool.query(
        `SELECT t.id AS "teamId",t.name AS "teamName",r.id AS "applicationId",v.definition->>'title' AS title
        FROM visible_teams t JOIN workspaces w ON w.id=t.workspace_id JOIN team_resources r ON r.team_id=t.id JOIN team_versions v ON r.version_id=v.id
        WHERE w.owner_id=$1 AND w.id=$2 AND NOT t.is_example AND t.archived_at IS NULL AND r.kind='application'
          AND v.definition#>>'{definition,transport}'='mcp'
          AND (v.definition#>>'{definition,mcpTransport}' IS DISTINCT FROM 'stdio' OR v.definition#>'{definition,program}' IS NOT NULL)
        ORDER BY t.name,title,r.id`,
        [owner.userId, owner.workspace.id],
      )
      return { items: rows }
    })
    ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
      const owner = await requireMcpOwner(ctx, request, url)
      const scope = { owner, team: params.team!, resource: params.app! }
      const selected = url.searchParams.get('connection') ?? undefined
      if (selected && !z.uuid().safeParse(selected).success)
        throw new HttpError(422, 'invalid_mcp_check')
      return ctx.database.transaction(async (c) =>
        !selected && (await isLocalMcpProgram(c, scope))
          ? localCatalogView(ctx, c, scope)
          : viewInventory(ctx, c, owner, scope.team, scope.resource, selected),
      )
    })
    ctx.http.route(ctx, 'POST', path + '/checks', async ({ request, params, url }) => {
      const owner = await requireMcpOwner(ctx, request, url),
        input = z
          .strictObject({ requestId: z.uuid(), connectionId: z.uuid().optional() })
          .safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_mcp_check')
      if (!options.key) throw new HttpError(503, 'node_identity_unavailable')
      const scope = { owner, team: params.team!, resource: params.app! }
      if (!input.data.connectionId && (await isLocalMcpProgram(ctx.database.pool, scope)))
        return startLocalCatalog(ctx, options.key, scope, input.data.requestId)
      return startCheck(
        ctx,
        owner,
        params.team!,
        params.app!,
        input.data.requestId,
        input.data.connectionId,
      )
    })
    for (const step of ['input', 'result'] as const)
      ctx.http.route(ctx, 'POST', mcpCheckPath(':id', step), async ({ request, params }) => {
        const proof = request.headers['x-teloa-proof']
        if (!key || typeof proof !== 'string') throw new HttpError(403, 'mcp_proof_required')
        const raw = await jsonBody(request, step === 'result' ? maxMcpInventoryBytes : 4096)
        return fromNode(ctx, key, params.id!, step, raw, proof)
      })
  },
}
