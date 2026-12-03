import type { Context } from 'cordis'
import { readAssistantMode } from '../conversations/index.ts'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  changeConversationPlace,
  environmentPath,
  type ChangeConversationPlace,
  type ConversationPlace,
  type ConversationPlaceReceipt,
  type EnvironmentProfile,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'
import { mountWorkingFiles } from './files.ts'
import { mountLocalModels } from './local-models.ts'
import { mountAssistantPresets } from './assistant-presets.ts'
import { mountProjectFolders } from './project-folders.ts'
import { selection, workspaceTarget, directoryFor } from './selection.ts'
export {
  selection,
  executionPlaceFor,
  defaultAssistantEnvironment,
  primaryAssistantEnvironment,
  directoryFor,
  workspaceTarget,
} from './selection.ts'

export class ConversationPlaces {
  constructor(private readonly ctx: Context) {}
  async read(
    client: PoolClient,
    owner: TeamScope,
    conversation: string,
  ): Promise<ConversationPlace> {
    const stored = await selection(client, owner, conversation)
    const nodes = await client.query<{
      id: string
      nodeId: string
      revoked: boolean
      isDefault: boolean
      profile: EnvironmentProfile | null
    }>(
      `SELECT environment_id AS id,node_id AS "nodeId",revoked_at IS NOT NULL AS revoked,deployment_default AS "isDefault",profile
       FROM node_bindings WHERE owner_id=$1 AND workspace_id=$2 AND (CASE WHEN $4::boolean THEN team_id=$5 AND environment_id=$3 ELSE team_id IS NULL END)
       AND (revoked_at IS NULL OR deployment_default OR environment_id=$3)
       ORDER BY deployment_default DESC,created_at,node_id`,
      [owner.userId, owner.workspace.id, stored.environmentId, stored.fixed, stored.teamId],
    )
    const environments = nodes.rows.map((n) => ({
      id: n.id,
      nodeId: n.nodeId,
      available: !n.revoked,
      online: !n.revoked && this.ctx.nodes.online(n.nodeId),
      ...(!stored.fixed &&
        !n.revoked &&
        this.ctx.nodes.supportsAssistantCreator(n.nodeId) && { supportsCreator: true as const }),
      ...(!stored.fixed &&
        !n.revoked &&
        this.ctx.nodes.supportsComposerCommands(n.nodeId) && { composerCommands: true as const }),
      profile: n.profile,
    }))
    const environmentId = stored.environmentId ?? nodes.rows[0]?.id ?? null
    const target = environments.find((e) => e.id === environmentId)
    const teams = await client.query<ConversationPlace['teams'][number]>(
      'SELECT id,name,is_general AS "isGeneral" FROM visible_teams WHERE workspace_id=$1 AND NOT is_example AND (NOT $2::boolean OR id=$3) ORDER BY is_general DESC,name,id',
      [owner.workspace.id, stored.fixed, stored.teamId],
    )
    return {
      ...stored,
      ...(!stored.fixed && { assistantMode: await readAssistantMode(client, owner, conversation) }),
      environmentId,
      directory: environmentId
        ? ((await directoryFor(client, conversation, environmentId)) ??
          target?.profile?.directory ??
          null)
        : null,
      environments,
      teams: teams.rows,
    }
  }
  private async prior(
    client: PoolClient,
    conversation: string,
    input: ChangeConversationPlace,
    proof: string,
  ) {
    const row = (
      await client.query<{ proof: string; revision: number }>(
        'SELECT proof,revision FROM conversation_place_requests WHERE conversation_id=$1 AND request_id=$2',
        [conversation, input.requestId],
      )
    ).rows[0]
    if (row && row.proof !== proof) throw new HttpError(409, 'context_request_changed')
    return row
  }
  async receipt(client: PoolClient, owner: TeamScope, conversation: string, requestId: string) {
    await selection(client, owner, conversation)
    if (!z.uuid().safeParse(requestId).success) throw new HttpError(400, 'invalid_request_id')
    const result = await client.query<ConversationPlaceReceipt>(
      'SELECT request_id AS "requestId",revision,proof FROM conversation_place_requests WHERE conversation_id=$1 AND request_id=$2',
      [conversation, requestId],
    )
    return { receipt: result.rows[0] ?? null }
  }
  async change(owner: TeamScope, conversation: string, input: ChangeConversationPlace) {
    const { change } = input,
      proof = sha256(canonicalJson({ change, expectedRevision: input.expectedRevision }))
    const before = await this.ctx.database.transaction(async (client) => {
      const stored = await selection(client, owner, conversation)
      if (
        stored.fixed &&
        (change.kind !== 'directory' || stored.environmentId !== change.environmentId)
      )
        throw new HttpError(409, 'employee_environment_fixed')
      const existing = await this.prior(client, conversation, input, proof)
      if (existing) return { revision: existing.revision }
      if (stored.revision !== input.expectedRevision)
        throw new HttpError(409, 'context_revision_changed')
      return change.kind === 'directory' && change.path !== null
        ? {
            nodeId: (await workspaceTarget(client, owner, change.environmentId, !stored.fixed))
              .nodeId,
          }
        : {}
    })
    if (before.revision !== undefined) return { revision: before.revision }
    const directory =
      before.nodeId && change.kind === 'directory'
        ? (
            await this.ctx.nodes.readDirectory(before.nodeId, {
              path: change.path,
              after: null,
              entries: false,
            })
          ).path
        : null
    return this.ctx.database.transaction(async (client) => {
      const stored = await selection(client, owner, conversation, 'change')
      const existing = await this.prior(client, conversation, input, proof)
      if (existing) return { revision: existing.revision }
      if (stored.revision !== input.expectedRevision)
        throw new HttpError(409, 'context_revision_changed')
      let { teamId, environmentId } = stored
      if (change.kind === 'team') {
        const team = change.teamId ? await requireFormalTeam(client, owner, change.teamId) : null
        teamId = team?.id ?? null
      } else {
        const target = await workspaceTarget(client, owner, change.environmentId, !stored.fixed)
        if (change.kind === 'environment') environmentId = change.environmentId
        else {
          const activeId = stored.fixed
            ? stored.environmentId
            : (await this.ctx.nodes.registry.assistantTarget(client, owner, environmentId))
                .environmentId
          if (
            activeId !== change.environmentId ||
            (before.nodeId && before.nodeId !== target.nodeId)
          )
            throw new HttpError(409, 'context_environment_changed')
          if (directory)
            await client.query(
              `INSERT INTO conversation_directories(conversation_id,environment_id,path) VALUES($1,$2,$3)
            ON CONFLICT(conversation_id,environment_id) DO UPDATE SET path=excluded.path`,
              [conversation, change.environmentId, directory],
            )
          else
            await client.query(
              'DELETE FROM conversation_directories WHERE conversation_id=$1 AND environment_id=$2',
              [conversation, change.environmentId],
            )
        }
      }
      const revision = stored.revision + 1
      await client.query(
        `INSERT INTO conversation_places(conversation_id,revision,team_id,environment_id) VALUES($1,$2,$3,$4)
        ON CONFLICT(conversation_id) DO UPDATE SET revision=excluded.revision,team_id=excluded.team_id,environment_id=excluded.environment_id`,
        [conversation, revision, teamId, environmentId],
      )
      await client.query(
        'INSERT INTO conversation_place_requests(conversation_id,request_id,proof,revision) VALUES($1,$2,$3,$4)',
        [conversation, input.requestId, proof, revision],
      )
      await appendWorkbenchChange(client, owner.workspace.id, {
        kind: 'conversationPlaceChanged',
        conversationId: conversation,
      })
      if (
        change.kind === 'directory' &&
        (
          await client.query(
            'SELECT 1 FROM environment_project_folders WHERE environment_id=$1 LIMIT 1',
            [change.environmentId],
          )
        ).rowCount
      ) {
        await appendWorkbenchChange(client, owner.workspace.id, {
          kind: 'projectFoldersChanged',
          environmentId: change.environmentId,
        })
      }
      return { revision }
    })
  }
}
const directoryInput = z.strictObject({
  referenceQuery: z.string().max(1024).optional(),
  path: environmentPath.optional(),
  after: z.string().max(1024).optional(),
})
export const environmentsPlugin = {
  inject: ['http', 'identity', 'database', 'nodes'],
  apply(ctx: Context) {
    const places = new ConversationPlaces(ctx)
    ctx.http.route(ctx, 'GET', '/conversations/:id/context', async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) => places.read(c, owner, params.id!))
    })
    ctx.http.route(
      ctx,
      'GET',
      '/conversations/:id/context/requests/:requestId',
      async ({ request, params }) => {
        const owner = await ctx.identity.require(request)
        return ctx.database.transaction((c) =>
          places.receipt(c, owner, params.id!, params.requestId!),
        )
      },
    )
    ctx.http.route(ctx, 'POST', '/conversations/:id/context', async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        input = changeConversationPlace.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_conversation_context')
      return places.change(owner, params.id!, input.data)
    })
    mountWorkingFiles(ctx)
    mountLocalModels(ctx)
    mountAssistantPresets(ctx)
    mountProjectFolders(ctx)
    ctx.http.route(
      ctx,
      'GET',
      '/api/environments/:id/directories',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request),
          input = directoryInput.safeParse(Object.fromEntries(url.searchParams))
        if (!input.success) throw new HttpError(422, 'invalid_directory')
        const target = () =>
          ctx.database.transaction((c) =>
            workspaceTarget(c, owner, params.id!, input.data.referenceQuery !== undefined),
          )
        const { nodeId } = await target()
        if (input.data.referenceQuery !== undefined && !ctx.nodes.supportsComposerCommands(nodeId))
          throw new HttpError(409, 'node_composer_commands_required')
        const result = await ctx.nodes.readDirectory(nodeId, {
          ...(input.data.referenceQuery !== undefined && {
            referenceQuery: input.data.referenceQuery,
          }),
          path: input.data.path ?? null,
          after: input.data.after ?? null,
          entries: true,
        })
        if ((await target()).nodeId !== nodeId) throw new HttpError(409, 'environment_unavailable')
        return result
      },
    )
  },
}
