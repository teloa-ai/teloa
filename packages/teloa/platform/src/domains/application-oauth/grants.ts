import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  ApplicationOAuthConfig,
  ApplicationOAuthIdentity,
  ApplicationOAuthView,
} from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'
import {
  remainingTokenMs,
  storedTokenExpiry,
  sameScopes,
  refreshToken,
  type Server,
  type Material,
} from './provider.ts'

export type Selection = { team: string; app: string; connection: string; identity: string }
type Grant = {
  state: Exclude<ApplicationOAuthIdentity['state'], 'unconfigured'>
  login_hint: NonNullable<ApplicationOAuthIdentity['loginHint']> | null
  revision: number
  subject: string
  endpoint: string
  credential_id: string
  config: ApplicationOAuthConfig
  current_scopes: string[] | null
  server: Server
  expires_at: Date
  updated_at: Date
}
const keyWhere = 'team_id=$1 AND application_id=$2 AND connection_id=$3 AND identity_id=$4'
const key = (s: Selection) => [s.team, s.app, s.connection, s.identity]
const changed = () => new HttpError(409, 'oauth_identity_changed')
function currentAccess(access: string, expires: Date) {
  if (expires.getTime() <= Date.now()) throw new HttpError(409, 'oauth_short_token_required')
  return access
}
const declaredScopes = "COALESCE(v.definition#>'{definition,oauthScopes}', '[]'::jsonb)"
async function readGrant(c: PoolClient, s: Selection, lock = false) {
  return (
    await c.query<Grant>(
      `SELECT g.*, (SELECT ${declaredScopes} FROM team_resources r JOIN team_versions v ON v.id=r.version_id
       WHERE r.id=g.application_id AND r.team_id=g.team_id AND v.definition#>>'{definition,authentication}'='oauth') AS current_scopes
       FROM team_application_oauth g WHERE ` +
        keyWhere +
        (lock ? ' FOR UPDATE OF g' : ''),
      key(s),
    )
  ).rows[0]
}
export class ApplicationGrants {
  constructor(private readonly ctx: Context) {}
  async ready(c: PoolClient, s: Selection, endpoint: string) {
    const grant = await readGrant(c, s)
    return (
      !!grant &&
      grant.endpoint === endpoint &&
      grant.current_scopes !== null &&
      sameScopes(grant.config.scopes, grant.current_scopes) &&
      (grant.state === 'active' || grant.state === 'refreshing')
    )
  }
  async view(
    c: PoolClient,
    owner: TeamScope,
    team: string,
    app: string,
    connection?: string | null,
  ): Promise<ApplicationOAuthView> {
    await requireFormalTeam(c, owner, team)
    const application = (
      await c.query<{ id: string; bound: string | null; scopes: string[] }>(
        `SELECT r.id,b.account_id AS bound, ${declaredScopes} AS scopes FROM team_resources r
      JOIN team_versions v ON v.id=r.version_id LEFT JOIN team_resource_bindings b ON b.resource_id=r.id AND b.kind='connection'
      WHERE r.team_id=$1 AND r.id::text=$2 AND r.kind='application' AND v.definition#>>'{definition,authentication}'='oauth'`,
        [team, app],
      )
    ).rows[0]
    if (!application) throw new HttpError(404, 'oauth_application_not_found')
    const accounts = await c.query<{
      id: string
      name: string
      kind: ApplicationOAuthIdentity['kind']
      url: string | null
    }>(
      `SELECT id,name,kind,settings->>'url' AS url FROM team_accounts
       WHERE workspace_id=$1 AND (team_id=$2 OR team_id IS NULL) AND kind IN ('connection','account','collector') ORDER BY name,id`,
      [owner.workspace.id, team],
    )
    const connections = accounts.rows.flatMap((a) =>
      a.kind === 'connection' && a.url ? [{ id: a.id, name: a.name, url: a.url }] : [],
    )
    const selected = connections.find((a) => a.id === (connection ?? application.bound)) ?? null
    if (connection && !selected) throw new HttpError(404, 'oauth_connection_not_found')
    const scopes = application.scopes
    if (!selected) return { scopes, connections, connection: null, identities: [] }
    const stored = (
      await c.query<
        Pick<ApplicationOAuthIdentity, 'state' | 'subject' | 'revision' | 'config'> & {
          identity_id: string
          login_hint: Grant['login_hint']
        }
      >(
        'SELECT identity_id,state,subject,revision,config,login_hint FROM team_application_oauth WHERE team_id=$1 AND application_id=$2 AND connection_id=$3',
        [team, app, selected.id],
      )
    ).rows
    const grants = new Map(stored.map((g) => [g.identity_id, g]))
    const identities = accounts.rows
      .filter((a) => a.kind !== 'connection' || a.id === selected.id)
      .map((a) => {
        const g = grants.get(a.id)
        return {
          identityId: a.id,
          name: a.name,
          kind: a.kind,
          revision: g?.revision ?? 0,
          state:
            g &&
            (g.state === 'active' || g.state === 'refreshing') &&
            g.config &&
            !sameScopes(g.config.scopes, scopes)
              ? 'login-required'
              : (g?.state ?? 'unconfigured'),
          subject: g?.subject ?? null,
          ...(g?.login_hint && { loginHint: g.login_hint }),
          config: g?.config ?? null,
        } as ApplicationOAuthIdentity
      })
    return { scopes, connections, connection: selected, identities }
  }
  async check(c: PoolClient, owner: TeamScope, s: Selection, revision: number) {
    const team = await requireFormalTeam(c, owner, s.team)
    if (team.archivedAt) throw new HttpError(409, 'team_archived')
    const view = await this.view(c, owner, s.team, s.app, s.connection)
    const identity = view.identities.find((row) => row.identityId === s.identity)
    if (!identity || !view.connection) throw new HttpError(404, 'oauth_identity_not_found')
    if (identity.revision !== revision) throw changed()
    return { identity, endpoint: view.connection.url, scopes: view.scopes }
  }
  async save(
    owner: TeamScope,
    s: Selection,
    revision: number,
    endpoint: string,
    config: ApplicationOAuthConfig,
    server: Server,
    token: Awaited<ReturnType<typeof refreshToken>>,
  ) {
    return this.ctx.database.transaction(async (c) => {
      // Two first logins can both start at revision zero. Serialize adoption even before a grant row exists.
      await c.query('SELECT id FROM team_resources WHERE team_id=$1 AND id=$2 FOR UPDATE', [
        s.team,
        s.app,
      ])
      const current = await this.check(c, owner, s, revision)
      if (current.endpoint !== endpoint) throw changed()
      if (!sameScopes(config.scopes, current.scopes))
        throw new HttpError(409, 'oauth_scope_changed')
      const old = await readGrant(c, s, true)
      if (
        old &&
        old.state !== 'revoked' &&
        (old.subject !== token.subject ||
          old.config.issuer !== config.issuer ||
          (old.config.grant ?? 'authorization_code') !== config.grant)
      )
        throw new HttpError(409, 'oauth_subject_changed')
      const credential = await this.ctx.credentials.saveOAuthMaterial(
        c,
        owner,
        s.team,
        JSON.stringify(token.material),
        old?.credential_id,
      )
      await c.query(
        `INSERT INTO team_application_oauth(team_id,application_id,connection_id,identity_id,revision,state,endpoint,subject,config,server,credential_id,expires_at)
        VALUES($1,$2,$3,$4,$5,'active',$6,$7,$8,$9,$10,$11)
        ON CONFLICT(team_id,application_id,connection_id,identity_id) DO UPDATE SET revision=EXCLUDED.revision,state='active',refresh_claim=NULL,login_hint=NULL,
        endpoint=EXCLUDED.endpoint,subject=EXCLUDED.subject,config=EXCLUDED.config,server=EXCLUDED.server,credential_id=EXCLUDED.credential_id,
        expires_at=EXCLUDED.expires_at,updated_at=clock_timestamp()`,
        [
          ...key(s),
          revision + 1,
          endpoint,
          token.subject,
          config,
          server,
          credential,
          storedTokenExpiry(token.expires),
        ],
      )
    })
  }
  async revoke(owner: TeamScope, s: Selection, revision: number) {
    return this.ctx.database.transaction(async (c) => {
      await requireFormalTeam(c, owner, s.team)
      const g = await readGrant(c, s, true)
      if (!g) throw new HttpError(404, 'oauth_identity_not_found')
      if (g.state === 'revoked' && g.revision === revision + 1) return { revision: g.revision }
      if (g.revision !== revision || g.state === 'revoked') throw changed()
      await this.ctx.credentials.forgetOAuthMaterial(c, owner, s.team, g.credential_id)
      await c.query(
        "UPDATE team_application_oauth SET state='revoked',refresh_claim=NULL,login_hint=NULL,revision=revision+1,updated_at=clock_timestamp() WHERE " +
          keyWhere,
        key(s),
      )
      return { revision: revision + 1 }
    })
  }
  private claim(owner: TeamScope, s: Selection, endpoint: string) {
    return this.ctx.database.independentTransaction(async (c) => {
      await requireFormalTeam(c, owner, s.team)
      const g = await readGrant(c, s, true)
      if (!g || g.endpoint !== endpoint || g.state === 'revoked')
        throw new HttpError(409, 'oauth_login_required')
      if (g.state === 'login-required')
        throw new HttpError(409, g.login_hint ?? 'oauth_login_required')
      if (!g.current_scopes || !sameScopes(g.config.scopes, g.current_scopes))
        throw new HttpError(409, 'oauth_scope_changed')
      if (g.state === 'refreshing') {
        if (Date.now() - g.updated_at.getTime() < 60000) return { kind: 'waiting' as const }
        await c.query(
          "UPDATE team_application_oauth SET state='login-required',refresh_claim=NULL WHERE " +
            keyWhere,
          key(s),
        )
        return { kind: 'login' as const }
      }
      const old = JSON.parse(
        await this.ctx.credentials.oauthMaterial(c, owner, s.team, g.credential_id),
      ) as Material
      if (g.expires_at.getTime() > Date.now() + 5000)
        return { kind: 'ready' as const, access: old.access, expires: g.expires_at }
      if (!old.refresh && !(g.config.grant === 'client_credentials' && old.clientSecret)) {
        await c.query(
          "UPDATE team_application_oauth SET state='login-required',refresh_claim=NULL WHERE " +
            keyWhere,
          key(s),
        )
        return { kind: 'login' as const }
      }
      const claim = randomUUID()
      // A rotating refresh token may already be consumed if a response is lost. Commit the claim before contacting its issuer.
      await c.query(
        "UPDATE team_application_oauth SET state='refreshing',refresh_claim=$5,updated_at=clock_timestamp() WHERE " +
          keyWhere,
        [...key(s), claim],
      )
      return { kind: 'refresh' as const, g, old, claim }
    })
  }
  /** Called by trusted tool components after checking the operation and its exact account binding. */
  async access(owner: TeamScope, s: Selection, endpoint: string): Promise<string> {
    const db = this.ctx.database,
      deadline = Date.now() + 25000
    let result = await this.claim(owner, s, endpoint)
    while (result.kind === 'waiting') {
      if (Date.now() >= deadline) throw new HttpError(409, 'oauth_refresh_in_progress')
      await delay(200)
      result = await this.claim(owner, s, endpoint)
    }
    if (result.kind === 'login') throw new HttpError(409, 'oauth_login_required')
    if (result.kind === 'ready') return currentAccess(result.access, result.expires)
    const { g, old, claim } = result
    let renewed: Awaited<ReturnType<typeof refreshToken>>
    try {
      renewed = await refreshToken(g.server, g.config, old)
      if (renewed.subject !== g.subject) throw new HttpError(409, 'oauth_subject_changed')
      await db.independentTransaction(async (c) => {
        const current = await readGrant(c, s, true)
        if (!current?.current_scopes || !sameScopes(g.config.scopes, current.current_scopes))
          throw new HttpError(409, 'oauth_scope_changed')
        const updated = await c.query(
          "UPDATE team_application_oauth SET state='active',refresh_claim=NULL,expires_at=$6,updated_at=clock_timestamp() WHERE " +
            keyWhere +
            ' AND refresh_claim=$5',
          [...key(s), claim, storedTokenExpiry(renewed.expires)],
        )
        if (!updated.rowCount) throw changed()
        await this.ctx.credentials.saveOAuthMaterial(
          c,
          owner,
          s.team,
          JSON.stringify(renewed.material),
          g.credential_id,
        )
      })
    } catch (error) {
      await db.independentTransaction((c) =>
        c.query(
          "UPDATE team_application_oauth SET state='login-required',refresh_claim=NULL,login_hint=$6,updated_at=clock_timestamp() WHERE " +
            keyWhere +
            ' AND refresh_claim=$5',
          [
            ...key(s),
            claim,
            error instanceof HttpError && error.message === 'oauth_short_token_required'
              ? error.message
              : null,
          ],
        ),
      )
      throw error
    }
    // A database wait can outlive the access token. Keep the rotated refresh token for the next call.
    if (remainingTokenMs(renewed.expires) <= 0)
      throw new HttpError(409, 'oauth_short_token_required')
    return renewed.material.access
  }
}
