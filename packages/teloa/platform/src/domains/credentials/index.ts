import type { IncomingMessage } from 'node:http'
import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  credentialInput,
  credentialRotation,
  credentialMaterial,
  materialKind,
  routeMaterial,
  type ModelRoute,
  type MaterialKind,
  type CredentialMaterial,
} from '@teloa/protocol'
import type { Database } from '../storage/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireTeam, requireFormalTeam, type TeamScope } from '../teams/index.ts'
import { seal, open } from './envelope.ts'
import { platformMaster } from './key.ts'

const columns =
  'id,team_id AS "teamId",name,version,revoked_at AS "revokedAt",updated_at AS "updatedAt",material_kind AS "materialKind",field_names AS fields'
function fieldsOf(value: CredentialMaterial) {
  return typeof value !== 'string' && value.kind === 'headers'
    ? Object.keys(value.fields).sort()
    : []
}
function encodeMaterial(value: CredentialMaterial) {
  return typeof value === 'string' ? value : JSON.stringify(value)
}
export class PlatformCredentials {
  private readonly db: Database
  private readonly path: string | undefined
  constructor(db: Database, path?: string) {
    this.db = db
    this.path = path
  }
  private async master(client: PoolClient) {
    if (!this.path) throw new HttpError(503, 'credential_master_unavailable')
    const { rowCount } = await client.query('SELECT 1 FROM platform_credentials LIMIT 1')
    try {
      return await platformMaster(this.path, !rowCount)
    } catch {
      throw new HttpError(503, 'credential_master_unavailable')
    }
  }
  async add(
    scope: TeamScope,
    input: { name: string; value: CredentialMaterial; teamId?: string | null | undefined },
  ) {
    return this.db.transaction((client) => this.store(client, scope, input, 'binding'))
  }
  async addWebhookKey(client: PoolClient, scope: TeamScope, id: string, value: string) {
    return (await this.store(client, scope, { name: id, value }, 'caller-webhook')).id as string
  }
  async replaceSpeechKey(client: PoolClient, scope: TeamScope, old: string | null, value?: string) {
    if (old)
      await client.query(
        "UPDATE platform_credentials SET revoked_at=clock_timestamp(),updated_at=now(),version=version+1 WHERE id=$1 AND workspace_id=$2 AND purpose='speech-recognition' AND revoked_at IS NULL",
        [old, scope.workspace.id],
      )
    return value
      ? ((await this.store(client, scope, { name: 'MiniMax ASR', value }, 'speech-recognition'))
          .id as string)
      : null
  }
  async useSpeechKey<T>(
    client: PoolClient,
    scope: TeamScope,
    id: string,
    perform: (value: string) => Promise<T>,
  ) {
    return this.openFor(client, scope, null, id, 'speech-recognition', perform)
  }
  async oauthMaterial(client: PoolClient, scope: TeamScope, team: string, id: string) {
    return this.openFor(client, scope, team, id, 'application-oauth', async (value) => value)
  }
  async saveOAuthMaterial(
    client: PoolClient,
    scope: TeamScope,
    team: string,
    material: string,
    id?: string,
  ) {
    if (!id)
      return (
        await this.store(
          client,
          scope,
          { name: 'OAuth', teamId: team, value: material },
          'application-oauth',
        )
      ).id as string
    const envelope = Buffer.from(seal(await this.master(client), id, material))
    const result = await client.query(
      `UPDATE platform_credentials SET encrypted=$4,revoked_at=NULL,updated_at=now(),version=version+1
       WHERE id=$1 AND workspace_id=$2 AND team_id=$3 AND purpose='application-oauth'`,
      [id, scope.workspace.id, team, envelope],
    )
    if (!result.rowCount) throw new HttpError(409, 'oauth_identity_changed')
    return id
  }
  async forgetOAuthMaterial(client: PoolClient, scope: TeamScope, team: string, id: string) {
    await client.query(
      `UPDATE platform_credentials SET encrypted=''::bytea,revoked_at=now(),updated_at=now(),version=version+1
       WHERE id=$1 AND workspace_id=$2 AND team_id=$3 AND purpose='application-oauth' AND revoked_at IS NULL`,
      [id, scope.workspace.id, team],
    )
  }
  private async store(
    client: PoolClient,
    scope: TeamScope,
    input: { name: string; value: CredentialMaterial; teamId?: string | null | undefined },
    purpose: 'binding' | 'caller-webhook' | 'speech-recognition' | 'application-oauth',
  ) {
    if (input.teamId) await requireFormalTeam(client, scope, input.teamId)
    const id = randomUUID(),
      envelope = seal(await this.master(client), id, encodeMaterial(input.value))
    return (
      await client.query(
        'INSERT INTO platform_credentials(id,workspace_id,team_id,name,encrypted,purpose,material_kind,field_names) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ' +
          columns,
        [
          id,
          scope.workspace.id,
          input.teamId ?? null,
          input.name,
          Buffer.from(envelope),
          purpose,
          materialKind(input.value),
          fieldsOf(input.value),
        ],
      )
    ).rows[0]
  }
  /** Each provider owns its ciphertext, including when it replaces a formerly shared credential. */
  async setModelSecret(
    c: PoolClient,
    owner: TeamScope,
    team: string | null,
    profile: string,
    name: string,
    kind: MaterialKind,
    value: CredentialMaterial | null,
  ) {
    if (team) await requireFormalTeam(c, owner, team)
    const existing = (
      await c.query<{ id: string }>(
        'SELECT id FROM platform_credentials WHERE workspace_id=$1 AND model_profile=$2 FOR UPDATE',
        [owner.workspace.id, profile],
      )
    ).rows[0]
    const id = existing?.id ?? randomUUID(),
      master = await this.master(c)
    const encrypted =
      value === null ? Buffer.alloc(0) : Buffer.from(seal(master, id, encodeMaterial(value)))
    await c.query(
      `INSERT INTO platform_credentials(id,workspace_id,team_id,name,encrypted,purpose,material_kind,field_names,model_profile,revoked_at)
      VALUES($1,$2,$3,$4,$5,'binding',$6,$7,$8,CASE WHEN $9 THEN now() END)
      ON CONFLICT(id) DO UPDATE SET encrypted=excluded.encrypted,material_kind=excluded.material_kind,field_names=excluded.field_names,
      name=excluded.name,revoked_at=excluded.revoked_at,version=platform_credentials.version+1,updated_at=now()`,
      [
        id,
        owner.workspace.id,
        team,
        name,
        encrypted,
        kind,
        value === null ? [] : fieldsOf(value),
        profile,
        value === null,
      ],
    )
    return id
  }
  async list(scope: TeamScope) {
    return (
      await this.db.pool.query(
        'SELECT ' +
          columns +
          " FROM platform_credentials WHERE workspace_id=$1 AND purpose='binding' AND model_profile IS NULL ORDER BY name,id",
        [scope.workspace.id],
      )
    ).rows
  }
  async change(scope: TeamScope, id: string, version: number, value?: CredentialMaterial) {
    return this.db.transaction(async (client) => {
      const row = (
        await client.query<{
          version: number
          revoked_at: Date | null
          material_kind: MaterialKind
          field_names: string[]
        }>(
          "SELECT version,revoked_at,material_kind,field_names FROM platform_credentials WHERE id::text=$1 AND workspace_id=$2 AND purpose='binding' AND model_profile IS NULL FOR UPDATE",
          [id, scope.workspace.id],
        )
      ).rows[0]
      if (!row) throw new HttpError(404, 'credential_not_found')
      if (row.version !== version || row.revoked_at) throw new HttpError(409, 'credential_changed')
      if (
        value !== undefined &&
        (materialKind(value) !== row.material_kind ||
          JSON.stringify(fieldsOf(value)) !== JSON.stringify(row.field_names))
      ) {
        throw new HttpError(409, 'credential_fields_changed')
      }
      const envelope =
        value === undefined
          ? null
          : Buffer.from(seal(await this.master(client), id, encodeMaterial(value)))
      const updated = await client.query(
        `UPDATE platform_credentials SET encrypted=COALESCE($2,encrypted),version=version+1,updated_at=now(),revoked_at=CASE WHEN $2::bytea IS NULL THEN now() END WHERE id=$1 RETURNING ` +
          columns,
        [id, envelope],
      )
      return updated.rows[0]
    })
  }
  /** Trusted platform adapters call this only after authorizing their specific account and operation. */
  async use<T>(
    client: PoolClient,
    scope: TeamScope,
    teamId: string | null,
    id: string,
    perform: (value: string) => Promise<T>,
  ): Promise<T> {
    return this.openFor(client, scope, teamId, id, 'binding', perform)
  }
  async useModel<T>(
    client: PoolClient,
    scope: TeamScope,
    teamId: string | null,
    id: string,
    route: ModelRoute,
    perform: (value: CredentialMaterial) => Promise<T>,
  ) {
    const expected = routeMaterial(route)
    return this.openFor(
      client,
      scope,
      teamId,
      id,
      'binding',
      async (raw) => {
        if (expected === 'key') return perform(raw)
        let value: CredentialMaterial
        try {
          value = credentialMaterial.parse(JSON.parse(raw))
        } catch {
          throw new HttpError(409, 'credential_integrity_failed')
        }
        if (typeof value === 'string' || value.kind !== expected)
          throw new HttpError(409, 'credential_integrity_failed')
        if (value.kind === 'aws') return perform(value)
        const fields = value.fields
        const selected = route.headers!.map(({ field }) => {
          if (!Object.hasOwn(fields, field)) throw new HttpError(409, 'credential_incompatible')
          return [field, fields[field]!]
        })
        return perform({ kind: 'headers', fields: Object.fromEntries(selected) })
      },
      expected,
      true,
    )
  }
  async useWebhookKey<T>(
    client: PoolClient,
    scope: TeamScope,
    id: string,
    sign: (key: string) => Promise<T>,
  ) {
    return this.openFor(client, scope, null, id, 'caller-webhook', sign)
  }
  private async openFor<T>(
    client: PoolClient,
    scope: TeamScope,
    teamId: string | null,
    id: string,
    purpose: string,
    perform: (value: string) => Promise<T>,
    expected: MaterialKind = 'key',
    modelUse = false,
  ) {
    if (teamId) await requireTeam(client, scope, teamId)
    const row = (
      await client.query<{ id: string; encrypted: Buffer }>(
        'SELECT id,encrypted FROM platform_credentials WHERE id::text=$1 AND workspace_id=$2 AND (team_id IS NULL OR team_id=$3) AND revoked_at IS NULL AND purpose=$5 AND material_kind=$6 AND ($7 OR model_profile IS NULL) AND EXISTS(SELECT 1 FROM workspaces w WHERE w.id=$2 AND w.owner_id=$4) FOR SHARE',
        [id, scope.workspace.id, teamId, scope.userId, purpose, expected, modelUse],
      )
    ).rows[0]
    if (!row) throw new HttpError(403, 'credential_unavailable')
    const key = await this.master(client)
    let data
    try {
      data = open(key, row.encrypted.toString())
      if (data.fileId !== id) throw new Error('Credential identity differs')
    } catch {
      throw new HttpError(409, 'credential_integrity_failed')
    }
    return perform(data.plaintext)
  }
}
declare module 'cordis' {
  interface Context {
    credentials: PlatformCredentials
  }
}
export const credentialsPlugin = {
  inject: ['database', 'http', 'identity'],
  apply(ctx: Context, options: { masterFile?: string }) {
    const credentials = new PlatformCredentials(ctx.database, options.masterFile)
    ctx.set('credentials', credentials)
    async function ownerOf(request: IncomingMessage, url: URL) {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      return owner
    }
    ctx.http.route(ctx, 'GET', '/api/credentials', async ({ request, url }) => ({
      credentials: await credentials.list(await ownerOf(request, url)),
    }))
    ctx.http.route(ctx, 'POST', '/api/credentials', async ({ request, url }) => {
      const owner = await ownerOf(request, url),
        data = credentialInput.safeParse(await jsonBody(request))
      if (!data.success) throw new HttpError(400, 'invalid_credential')
      return credentials.add(owner, data.data)
    })
    ctx.http.route(ctx, 'POST', '/api/credentials/:id/change', async ({ request, params, url }) => {
      const owner = await ownerOf(request, url),
        data = credentialRotation.safeParse(await jsonBody(request))
      if (!data.success) throw new HttpError(400, 'invalid_credential_change')
      return credentials.change(
        owner,
        params.id!,
        data.data.version,
        data.data.action === 'rotate' ? data.data.value : undefined,
      )
    })
  },
}
