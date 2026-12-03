import type { Context } from 'cordis'
import { registerConversationModels } from './conversation.ts'
import { reasoningChoices, modelCatalog } from './catalog.ts'
import type { PoolClient } from 'pg'
import {
  editModels,
  defaultModelBackoff,
  type WorkspaceModels,
  type ModelPreferences,
  type ModelConfiguration,
  type ConversationModels,
  type ReasoningLevel,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'
export { registerModelProfiles } from './profiles.ts'
export { httpModelRoute } from './catalog.ts'
export { withRuntimeModel, personalModelPlugin, needsModelProvider } from './runtime.ts'
export { recordModelAttempt } from './attempts.ts'
export { modelDiagnosticsPlugin } from './diagnostics.ts'

const defaults: ModelPreferences = {
  primaryId: null,
  auxiliaryId: null,
  backoff: defaultModelBackoff,
  suggestions: true,
}
export class WorkspaceModelSettings {
  async policyForNode(c: PoolClient, owner: TeamScope, supported: boolean) {
    const {
      preferences: { backoff },
    } = await this.current(c, owner)
    if (supported) return backoff
    if (
      backoff.maxRetries !== defaults.backoff.maxRetries ||
      backoff.initialDelayMs !== defaults.backoff.initialDelayMs ||
      backoff.maxDelayMs !== defaults.backoff.maxDelayMs
    )
      throw new HttpError(409, 'node_model_capability_required')
    return null
  }
  async primary(c: PoolClient, owner: TeamScope, conversationId?: string) {
    const { rows } = await c.query<{
      id: string
      available: boolean
      effort: ReasoningLevel | null
      settings: ModelConfiguration
    }>(
      `SELECT chosen.id,CASE WHEN c.composer_effort_model=chosen.id THEN c.composer_effort END AS effort,a.settings,
      a.id IS NOT NULL AND (a.settings->'secret'->>'mode'<>'platform' OR v.id IS NOT NULL) AS available
      FROM workspaces w LEFT JOIN workspace_model_settings s ON s.workspace_id=w.id
      LEFT JOIN conversations c ON c.id=$3 AND c.workspace_id=w.id AND c.owner_id=w.owner_id
      CROSS JOIN LATERAL (SELECT coalesce(c.composer_model_id,(s.preferences->>'primaryId')::uuid) AS id) chosen
      LEFT JOIN team_accounts a ON a.id=chosen.id AND a.workspace_id=w.id AND a.team_id IS NULL AND a.kind='model'
      LEFT JOIN bindable_credentials v ON v.id=(a.settings->'secret'->>'credentialId')::uuid AND v.workspace_id=w.id AND v.team_id IS NULL AND v.revoked_at IS NULL
      WHERE w.id=$1 AND w.owner_id=$2 AND chosen.id IS NOT NULL`,
      [owner.workspace.id, owner.userId, conversationId ?? null],
    )
    const row = rows[0]
    return row
      ? {
          id: row.id,
          available: row.available,
          effort:
            row.effort &&
            row.settings &&
            reasoningChoices(
              row.settings.provider,
              row.settings.model,
              row.settings.detail?.reasoningEfforts,
            ).efforts.includes(row.effort)
              ? row.effort
              : null,
        }
      : null
  }
  async current(
    c: PoolClient,
    owner: TeamScope,
  ): Promise<Pick<WorkspaceModels, 'revision' | 'preferences'>> {
    const row = (
      await c.query<{ revision: number; preferences: ModelPreferences }>(
        'SELECT s.revision,s.preferences FROM workspace_model_settings s JOIN workspaces w ON w.id=s.workspace_id AND w.owner_id=$2 WHERE s.workspace_id=$1',
        [owner.workspace.id, owner.userId],
      )
    ).rows[0]
    return row ?? { revision: 0, preferences: defaults }
  }
  async read(c: PoolClient, owner: TeamScope): Promise<WorkspaceModels> {
    const { rows } = await c.query<WorkspaceModels['choices'][number]>(
      `SELECT a.id,a.name,a.settings->>'model' AS model,a.settings->'secret'->>'mode' AS authentication,
      (a.settings->'secret'->>'mode'<>'platform' OR v.id IS NOT NULL) AS active FROM team_accounts a JOIN workspaces w ON w.id=a.workspace_id AND w.owner_id=$2
      LEFT JOIN bindable_credentials v ON v.id::text=a.settings->'secret'->>'credentialId' AND v.workspace_id=w.id AND v.team_id IS NULL AND v.revoked_at IS NULL
      WHERE a.workspace_id=$1 AND a.team_id IS NULL AND a.kind='model' ORDER BY a.name,a.id`,
      [owner.workspace.id, owner.userId],
    )
    return { ...(await this.current(c, owner)), choices: rows }
  }
  async composerChoices(c: PoolClient, owner: TeamScope): Promise<ConversationModels['choices']> {
    const { rows } = await c.query<{
      id: string
      name: string
      model: string
      active: boolean
      provider: string
      adapter: ModelConfiguration['provider']
      detail: ModelConfiguration['detail']
    }>(
      `SELECT a.id,coalesce(a.settings#>>'{detail,name}',CASE WHEN a.model_profile IS NULL THEN a.name ELSE a.settings->>'model' END) AS name,
       a.settings->>'model' AS model,coalesce(a.profile_name,a.settings->>'provider') AS provider,a.settings->>'provider' AS adapter,a.settings->'detail' AS detail,
       (a.settings#>>'{secret,mode}'<>'platform' OR v.id IS NOT NULL) AS active
       FROM team_accounts a JOIN workspaces w ON w.id=a.workspace_id AND w.owner_id=$2
       LEFT JOIN bindable_credentials v ON v.id::text=a.settings#>>'{secret,credentialId}' AND v.workspace_id=w.id AND v.team_id IS NULL AND v.revoked_at IS NULL
       WHERE a.workspace_id=$1 AND a.team_id IS NULL AND a.kind='model' ORDER BY provider,coalesce(a.model_profile,a.id),a.model_position,a.name,a.id`,
      [owner.workspace.id, owner.userId],
    )
    return rows.map(({ adapter, detail, ...row }) => ({
      ...row,
      ...reasoningChoices(adapter, row.model, detail?.reasoningEfforts),
    }))
  }
  async configure(c: PoolClient, owner: TeamScope, version: number, preferences: ModelPreferences) {
    const lock = await c.query(
      'SELECT id FROM workspaces WHERE id=$1 AND owner_id=$2 FOR NO KEY UPDATE',
      [owner.workspace.id, owner.userId],
    )
    if (!lock.rowCount) throw new HttpError(404, 'workspace_missing')
    const saved = await this.read(c, owner)
    if (saved.revision !== version) throw new HttpError(409, 'model_settings_changed')
    for (const id of [preferences.primaryId, preferences.auxiliaryId]) {
      if (id && !saved.choices.some((m) => m.id === id && m.active))
        throw new HttpError(422, 'model_outside_workspace')
    }
    await c.query(
      'INSERT INTO workspace_model_settings(workspace_id,revision,preferences)VALUES($1,1,$2) ON CONFLICT(workspace_id) DO UPDATE SET revision=workspace_model_settings.revision+1,preferences=EXCLUDED.preferences',
      [owner.workspace.id, preferences],
    )
    await appendWorkbenchChange(c, owner.workspace.id, { kind: 'modelSettingsChanged' })
    return { ...saved, revision: version + 1, preferences }
  }
  async resolve(c: PoolClient, owner: TeamScope, id: string) {
    const row = (
      await c.query<{ settings: ModelConfiguration }>(
        `SELECT a.settings FROM team_accounts a JOIN workspaces w ON w.id=a.workspace_id AND w.owner_id=$3
      WHERE a.id=$1 AND a.workspace_id=$2 AND a.kind='model' AND a.team_id IS NULL FOR SHARE OF a`,
        [id, owner.workspace.id, owner.userId],
      )
    ).rows[0]
    if (!row) throw new HttpError(409, 'model_unavailable')
    return row.settings
  }
}
declare module 'cordis' {
  interface Context {
    workspaceModels: WorkspaceModelSettings
  }
}
export const modelsPlugin = {
  inject: ['http', 'identity', 'database'],
  apply(ctx: Context) {
    const models = new WorkspaceModelSettings()
    ctx.set('workspaceModels', models)
    registerConversationModels(ctx, models)
    ctx.http.route(ctx, 'GET', '/api/settings/model-providers', async ({ request, url }) => {
      await ctx.identity.requireOwnerView(request, url)
      return modelCatalog()
    })
    const path = '/api/settings/models'
    ctx.http.route(ctx, 'GET', path, async ({ request }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) => models.read(c, owner))
    })
    ctx.http.route(ctx, 'PUT', path, async ({ request }) => {
      const owner = await ctx.identity.require(request),
        input = editModels.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_model_settings')
      return ctx.database.transaction((c) =>
        models.configure(c, owner, input.data.expectedRevision, input.data.preferences),
      )
    })
  },
}
