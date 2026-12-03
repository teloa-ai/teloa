import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  providerEdit,
  routeMaterial,
  validModelRoute,
  type ModelConfiguration,
  type ModelProfile,
  type ProviderEdit,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { registerModelDiscovery } from './discovery.ts'
import { detailedCatalog } from './catalog.ts'

interface Row {
  id: string
  profile: string
  team: string | null
  label: string
  inheritCatalog: boolean
  revision: number
  active: boolean
  fields: string[] | null
  settings: ModelConfiguration
}
async function rows(c: PoolClient, owner: TeamScope, id?: string) {
  return (
    await c.query<Row>(
      `SELECT a.id,coalesce(a.model_profile,a.id) AS profile,a.team_id AS team,coalesce(a.profile_name,a.name) AS label,
    a.profile_revision AS revision,a.inherits_catalog AS "inheritCatalog",a.settings,v.id IS NOT NULL AND v.revoked_at IS NULL AS active,v.field_names AS fields
    FROM team_accounts a JOIN workspaces w ON w.id=a.workspace_id AND w.owner_id=$2
    LEFT JOIN bindable_credentials v ON v.id::text=a.settings#>>'{secret,credentialId}' AND v.workspace_id=a.workspace_id AND (v.team_id IS NULL OR v.team_id=a.team_id)
    WHERE a.workspace_id=$1 AND a.kind='model' AND ($3::uuid IS NULL OR coalesce(a.model_profile,a.id)=$3)
    ORDER BY label,profile,a.model_position,a.id`,
      [owner.workspace.id, owner.userId, id ?? null],
    )
  ).rows
}
function summarize(items: Row[]): ModelProfile[] {
  const profiles = new Map<string, ModelProfile>()
  for (const row of items) {
    const { secret, model, detail, price, ...route } = row.settings
    let entry = profiles.get(row.profile)
    if (!entry) {
      entry = {
        id: row.profile,
        revision: row.revision,
        inheritCatalog: row.inheritCatalog,
        teamId: row.team,
        name: row.label,
        route,
        models: [],
        auth: {
          mode: secret.mode,
          saved: secret.mode === 'platform' && row.active,
          ...(secret.mode === 'environment' && { variable: secret.variable }),
        },
      }
      profiles.set(row.profile, entry)
    }
    entry.models.push({ id: model, accountId: row.id, ...detail, ...(price && { price }) })
  }
  return [...profiles.values()]
}
async function removeModels(c: PoolClient, workspace: string, ids: string[]) {
  if (!ids.length) return
  const used = await c.query(
    `SELECT 1 FROM workspace_model_settings WHERE workspace_id=$1 AND
    (preferences->>'primaryId'=ANY($2::text[]) OR preferences->>'auxiliaryId'=ANY($2::text[]))`,
    [workspace, ids],
  )
  if (used.rowCount) throw new HttpError(409, 'model_provider_in_use')
  try {
    await c.query('DELETE FROM team_accounts WHERE workspace_id=$1 AND id=ANY($2::uuid[])', [
      workspace,
      ids,
    ])
  } catch (error) {
    if ((error as { code?: string }).code === '23503')
      throw new HttpError(409, 'model_provider_in_use')
    throw error
  }
}
async function lock(c: PoolClient, owner: TeamScope, id: string, rev: number) {
  // Share the lock used by workspace default changes so deleting and selecting a model cannot race.
  await c.query('SELECT id FROM workspaces WHERE id=$1 AND owner_id=$2 FOR UPDATE', [
    owner.workspace.id,
    owner.userId,
  ])
  const prior = await rows(c, owner, id)
  if ((prior[0]?.revision ?? 0) !== rev) throw new HttpError(409, 'model_provider_changed')
  return prior
}
async function save(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  id: string,
  input: ProviderEdit,
) {
  const prior = await lock(c, owner, id, input.expectedRevision)
  const old = prior[0]
  if (input.teamId) await requireFormalTeam(c, owner, input.teamId)
  if (
    old &&
    (old.team !== input.teamId ||
      old.settings.provider !== input.route.provider ||
      (old.settings.routeId && old.settings.routeId !== input.route.routeId))
  )
    throw new HttpError(409, 'model_provider_changed')
  if (
    input.route.routeId &&
    (
      await c.query(
        `SELECT 1 FROM team_accounts WHERE workspace_id=$1 AND team_id IS NOT DISTINCT FROM $2
    AND settings->>'routeId'=$3 AND coalesce(model_profile,id)<>$4`,
        [owner.workspace.id, input.teamId, input.route.routeId, id],
      )
    ).rowCount
  )
    throw new HttpError(409, 'model_provider_changed')
  const known = new Set(prior.map((r) => r.id))
  for (const row of input.models)
    if (row.accountId && !known.has(row.accountId))
      throw new HttpError(422, 'invalid_model_profile')
  const auth = input.auth,
    kind = routeMaterial(input.route)
  let secret: ModelConfiguration['secret']
  if (auth.action === 'retain') {
    if (
      !old ||
      routeMaterial(old.settings) !== kind ||
      (old.settings.secret.mode === 'platform' &&
        old.active &&
        input.route.headers?.some((h) => !old.fields?.includes(h.field)))
    )
      throw new HttpError(422, 'credential_incompatible')
    secret = old.settings.secret
  } else if (auth.action === 'replace' || auth.action === 'clear') {
    const credentialId = await ctx.credentials.setModelSecret(
      c,
      owner,
      input.teamId,
      id,
      input.name,
      kind,
      auth.action === 'replace' ? auth.value : null,
    )
    secret = { mode: 'platform', credentialId }
  } else {
    secret =
      auth.action === 'none' ? { mode: 'none' } : { mode: 'environment', variable: auth.variable }
    await c.query('DELETE FROM platform_credentials WHERE workspace_id=$1 AND model_profile=$2', [
      owner.workspace.id,
      id,
    ])
  }
  const kept = new Set(input.models.map((m) => m.accountId))
  await removeModels(
    c,
    owner.workspace.id,
    prior.filter((r) => !kept.has(r.id)).map((r) => r.id),
  )
  for (const [position, row] of input.models.entries()) {
    const { id: model, accountId, price, ...detail } = row
    const settings: ModelConfiguration = {
      ...input.route,
      model,
      secret,
      ...(Object.keys(detail).length > 0 && { detail }),
      ...(price && { price }),
    }
    if (!validModelRoute(settings)) throw new HttpError(422, 'invalid_model_profile')
    const label = input.models.length === 1 ? input.name : input.name + ' · ' + (row.name ?? model)
    await c.query(
      `INSERT INTO team_accounts(id,workspace_id,team_id,kind,name,settings,model_profile,model_position,profile_name,profile_revision,inherits_catalog)
      VALUES($1,$2,$3,'model',$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(id) DO UPDATE SET name=excluded.name,settings=excluded.settings,
      model_profile=excluded.model_profile,model_position=excluded.model_position,profile_name=excluded.profile_name,profile_revision=excluded.profile_revision,inherits_catalog=excluded.inherits_catalog`,
      [
        accountId ?? randomUUID(),
        owner.workspace.id,
        input.teamId,
        label,
        settings,
        id,
        position,
        input.name,
        input.expectedRevision + 1,
        input.inheritCatalog ?? false,
      ],
    )
  }
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'modelSettingsChanged' })
  return summarize(await rows(c, owner, id))[0]
}
export function registerModelProfiles(ctx: Context) {
  registerModelDiscovery(ctx)
  const path = '/api/settings/model-profiles'
  ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    return ctx.database.transaction(async (c) => ({
      profiles: summarize(await rows(c, owner)),
      catalog: detailedCatalog(),
      backoff: (await ctx.workspaceModels.current(c, owner)).preferences.backoff,
    }))
  })
  ctx.http.route(ctx, 'PUT', path + '/:id', async ({ request, url, params }) => {
    const owner = await ctx.identity.requireOwnerView(request, url),
      id = params.id!
    const input = providerEdit.safeParse(await jsonBody(request, 512 * 1024))
    if (!z.uuid().safeParse(id).success || !input.success)
      throw new HttpError(422, 'invalid_model_profile')
    return ctx.database.transaction((c) => save(ctx, c, owner, id, input.data))
  })
  ctx.http.route(ctx, 'DELETE', path + '/:id', async ({ request, url, params }) => {
    const owner = await ctx.identity.requireOwnerView(request, url),
      id = params.id!,
      revision = Number(url.searchParams.get('revision'))
    if (!Number.isSafeInteger(revision) || revision < 1 || !z.uuid().safeParse(id).success)
      throw new HttpError(422, 'invalid_model_profile')
    return ctx.database.transaction(async (c) => {
      const prior = await lock(c, owner, id, revision)
      if (prior[0]?.team) await requireFormalTeam(c, owner, prior[0].team)
      await removeModels(
        c,
        owner.workspace.id,
        prior.map((r) => r.id),
      )
      await c.query('DELETE FROM platform_credentials WHERE workspace_id=$1 AND model_profile=$2', [
        owner.workspace.id,
        id,
      ])
      await appendWorkbenchChange(c, owner.workspace.id, { kind: 'modelSettingsChanged' })
      return { removed: true }
    })
  })
}
