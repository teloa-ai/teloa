import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { assistantMode, changeAssistantMode, type PrivatePresetSettings } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { workspaceTarget, defaultAssistantEnvironment } from './selection.ts'

const changeDefault = changeAssistantMode.extend({ environmentId: z.uuid().nullable() })
async function settings(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  lock = false,
): Promise<PrivatePresetSettings> {
  const preference = await c.query<Pick<PrivatePresetSettings, 'mode' | 'revision'>>(
    `SELECT private_assistant_default_mode AS mode,private_assistant_default_revision AS revision FROM workspaces WHERE id=$1 AND owner_id=$2 ${lock ? 'FOR UPDATE' : ''}`,
    [owner.workspace.id, owner.userId],
  )
  const environment = await defaultAssistantEnvironment(c, owner)
  const target =
    environment &&
    (
      await c.query<
        Pick<NonNullable<PrivatePresetSettings['target']>, 'id' | 'name' | 'kind'> & {
          node: string
        }
      >(
        `SELECT environment_id AS id,node_id AS node,profile->>'name' AS name,profile->>'kind' AS kind FROM node_bindings WHERE environment_id=$1 AND workspace_id=$2 AND owner_id=$3 AND team_id IS NULL AND revoked_at IS NULL`,
        [environment, owner.workspace.id, owner.userId],
      )
    ).rows[0]
  return {
    ...preference.rows[0]!,
    target: target
      ? {
          id: target.id,
          name: target.name,
          kind: target.kind ?? null,
          online: ctx.nodes.online(target.node),
          canRead: ctx.nodes.supportsPresetDocuments(target.node),
          creator: ctx.nodes.supportsAssistantCreator(target.node),
        }
      : null,
  }
}

export function mountAssistantPresets(ctx: Context) {
  const path = '/api/settings/assistant-presets'
  ctx.http.route(ctx, 'GET', path, async ({ request }) => {
    const owner = await ctx.identity.require(request)
    return ctx.database.transaction((c) => settings(ctx, c, owner))
  })
  ctx.http.route(ctx, 'PUT', path, async ({ request }) => {
    const owner = await ctx.identity.require(request),
      input = changeDefault.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_assistant_mode')
    const { mode, expectedRevision, environmentId } = input.data
    return ctx.database.transaction(async (c) => {
      const current = await settings(ctx, c, owner, true)
      if (
        current.mode === mode &&
        (current.revision === expectedRevision || current.revision === expectedRevision + 1)
      )
        return current
      if (current.revision !== expectedRevision) throw new HttpError(409, 'assistant_mode_changed')
      if (mode === 'creator' && (!current.target?.creator || current.target.id !== environmentId))
        throw new HttpError(409, 'node_creator_capability_required')
      await c.query(
        'UPDATE workspaces SET private_assistant_default_mode=$2,private_assistant_default_revision=private_assistant_default_revision+1 WHERE id=$1',
        [owner.workspace.id, mode],
      )
      await appendWorkbenchChange(c, owner.workspace.id, { kind: 'assistantPresetSettingsChanged' })
      return { ...current, mode, revision: current.revision + 1 }
    })
  })
  ctx.http.route(
    ctx,
    'GET',
    '/api/environments/:id/assistant-presets/:mode',
    async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        parsed = assistantMode.safeParse(params.mode)
      if (!parsed.success) throw new HttpError(404, 'preset_document_unavailable')
      const binding = () =>
        ctx.database.transaction((c) => workspaceTarget(c, owner, params.id!, true))
      const target = await binding(),
        document = await ctx.nodes.readPresetDocument(target.nodeId, parsed.data)
      if ((await binding()).nodeId !== target.nodeId)
        throw new HttpError(409, 'preset_document_changed')
      return document
    },
  )
}
