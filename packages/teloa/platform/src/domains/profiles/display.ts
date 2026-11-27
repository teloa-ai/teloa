import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  defaultDisplayPreferences,
  editWorkbenchDisplay,
  type WorkbenchDisplay,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

async function readDisplay(client: PoolClient, owner: TeamScope): Promise<WorkbenchDisplay> {
  const { rows } = await client.query<WorkbenchDisplay>(
    `SELECT p.revision,p.preferences FROM workspace_display_preferences p JOIN workspaces w ON w.id=p.workspace_id
       WHERE w.id=$1 AND w.owner_id=$2`,
    [owner.workspace.id, owner.userId],
  )
  const stored = rows[0]
  if (!stored) return { revision: 0, preferences: defaultDisplayPreferences }
  return {
    revision: stored.revision,
    preferences: {
      ...stored.preferences,
      developerTools: stored.preferences.developerTools ?? defaultDisplayPreferences.developerTools,
    },
  }
}

export function registerDisplaySettings(ctx: Context) {
  const path = '/api/settings/display'
  ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
    return ctx.database.transaction((client) => readDisplay(client, owner))
  })
  ctx.http.route(ctx, 'PUT', path, async ({ request, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
    const parsed = editWorkbenchDisplay.safeParse(await jsonBody(request))
    if (!parsed.success) throw new HttpError(422, 'invalid_display_preferences')
    const { requestId, expectedRevision, preferences } = parsed.data,
      scope = owner.workspace.id
    const signature = sha256(canonicalJson({ expectedRevision, preferences }))
    return ctx.database.transaction(async (client) => {
      const locked = await client.query(
        'SELECT id FROM workspaces WHERE id=$1 AND owner_id=$2 FOR NO KEY UPDATE',
        [scope, owner.userId],
      )
      if (!locked.rowCount) throw new HttpError(404, 'workspace_missing')
      const prior = (
        await client.query<{ revision: number; signature: string }>(
          'SELECT revision,signature FROM display_preference_changes WHERE workspace_id=$1 AND request_id=$2',
          [scope, requestId],
        )
      ).rows[0]
      if (prior) {
        if (prior.signature !== signature) throw new HttpError(409, 'display_request_changed')
        return { revision: prior.revision }
      }
      const current = await readDisplay(client, owner)
      if (current.revision !== expectedRevision)
        throw new HttpError(409, 'display_preferences_changed')
      // An older workbench can still edit appearance without changing this choice.
      const next = {
        ...preferences,
        developerTools: preferences.developerTools ?? current.preferences.developerTools,
      }
      let revision = current.revision
      if (canonicalJson(next) !== canonicalJson(current.preferences)) {
        revision++
        await client.query(
          `INSERT INTO workspace_display_preferences(workspace_id,revision,preferences) VALUES($1,$2,$3)
          ON CONFLICT(workspace_id) DO UPDATE SET revision=EXCLUDED.revision,preferences=EXCLUDED.preferences`,
          [scope, revision, next],
        )
        await appendWorkbenchChange(client, scope, { kind: 'displayChanged' })
      }
      await client.query(
        'INSERT INTO display_preference_changes(workspace_id,request_id,signature,revision) VALUES($1,$2,$3,$4)',
        [scope, requestId, signature, revision],
      )
      return { revision }
    })
  })
}
