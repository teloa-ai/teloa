import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { EventEmitter } from 'node:events'
import type { PoolClient } from 'pg'
import type { DeploymentSession } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { Database } from '../storage/index.ts'
import { hashPassword, matches } from './password.ts'

export type Principal = Extract<DeploymentSession, { status: 'signed-in' }>
const digest = (token: string) => createHash('sha256').update(token).digest()
const newSecret = () => randomBytes(32).toString('base64url')

function passwordInput(value: unknown) {
  if (typeof value !== 'string' || !value.length || Buffer.byteLength(value) > 1024)
    throw new HttpError(400, 'invalid_password')
  return value
}

export function sessionToken(request: IncomingMessage) {
  return (
    request.headers.cookie
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('teloa_session='))
      ?.slice('teloa_session='.length) ?? ''
  )
}

async function issue(client: PoolClient, userId: string) {
  const token = newSecret()
  await client.query(
    "INSERT INTO web_sessions(id,owner_id,token_hash,expires_at) VALUES ($1,$2,$3,now()+interval '30 days')",
    [randomUUID(), userId, digest(token)],
  )
  return token
}

export class Identity {
  readonly sessionsChanged = new EventEmitter<{ revoked: [sessionId: string | null] }>()
  private readonly db: Database
  constructor(database: Database) {
    this.db = database
  }

  // Only the deployment-local administration command can mint this first-use proof.
  async createSetupCode() {
    return this.db.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(1834771601, 2)')
      if ((await client.query('SELECT id FROM deployment_users')).rowCount)
        throw new HttpError(409, 'already_initialized')
      const code = newSecret()
      await client.query(
        "INSERT INTO setup_grants(singleton,token_hash,expires_at) VALUES(true,$1,now()+interval '30 minutes') ON CONFLICT(singleton) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at",
        [digest(code)],
      )
      return code
    })
  }

  async initialize(password: unknown, proof: unknown) {
    const value = passwordInput(password)
    if (typeof proof !== 'string' || proof.length !== 43)
      throw new HttpError(403, 'invalid_setup_code')
    return this.db.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(1834771601, 2)')
      if ((await client.query('SELECT id FROM deployment_users')).rowCount)
        throw new HttpError(409, 'already_initialized')
      const grant = await client.query(
        'DELETE FROM setup_grants WHERE token_hash=$1 AND expires_at>now() RETURNING singleton',
        [digest(proof)],
      )
      if (!grant.rowCount) throw new HttpError(403, 'invalid_setup_code')
      const userId = randomUUID(),
        workspaceId = randomUUID()
      await client.query('INSERT INTO deployment_users(id,password_hash) VALUES ($1,$2)', [
        userId,
        await hashPassword(value),
      ])
      await client.query('INSERT INTO workspaces(id,owner_id) VALUES ($1,$2)', [
        workspaceId,
        userId,
      ])
      await client.query(
        "INSERT INTO teams(id,workspace_id,name,is_general) VALUES ($1,$2,'通用团队',true)",
        [randomUUID(), workspaceId],
      )
      return issue(client, userId)
    })
  }

  async login(password: unknown) {
    const value = passwordInput(password)
    return this.db.transaction(async (client) => {
      const row = (
        await client.query<{ id: string; password_hash: string }>(
          'SELECT id,password_hash FROM deployment_users FOR SHARE',
        )
      ).rows[0]
      if (!row || !(await matches(value, row.password_hash)))
        throw new HttpError(401, 'invalid_credentials')
      return issue(client, row.id)
    })
  }

  async resetPassword(password: unknown) {
    const hash = await hashPassword(passwordInput(password))
    await this.db.transaction(async (client) => {
      const account = await client.query(
        'UPDATE deployment_users SET password_hash=$1 RETURNING id',
        [hash],
      )
      if (!account.rowCount) throw new HttpError(409, 'setup_required')
      await client.query('DELETE FROM web_sessions')
    })
    this.sessionsChanged.emit('revoked', null)
  }

  async current(token: string): Promise<DeploymentSession> {
    if (token.length === 43) {
      const row = (
        await this.db.pool.query<{
          user_id: string
          workspace_id: string
          team_id: string
          session_id: string
        }>(
          `SELECT s.id session_id,s.owner_id user_id,w.id workspace_id,t.id team_id FROM web_sessions s
          JOIN workspaces w ON w.owner_id=s.owner_id JOIN teams t ON t.workspace_id=w.id AND t.is_general
          WHERE s.token_hash=$1 AND s.expires_at>now()`,
          [digest(token)],
        )
      ).rows[0]
      if (row)
        return {
          status: 'signed-in',
          userId: row.user_id,
          sessionId: row.session_id,
          workspace: { id: row.workspace_id, generalTeamId: row.team_id },
        }
    }
    const exists = await this.db.pool.query('SELECT id FROM deployment_users')
    return { status: exists.rowCount ? 'signed-out' : 'setup-required' }
  }

  async require(request: IncomingMessage): Promise<Principal> {
    const state = await this.current(sessionToken(request))
    if (state.status !== 'signed-in') throw new HttpError(401, 'login_required')
    return state
  }

  async requireOwnerView(request: IncomingMessage, url: URL): Promise<Principal> {
    const owner = await this.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    return owner
  }

  async sessions(owner: string) {
    const result = await this.db.pool.query(
      'SELECT id,created_at AS "createdAt",expires_at AS "expiresAt" FROM web_sessions WHERE owner_id=$1 AND expires_at>now() ORDER BY created_at,id',
      [owner],
    )
    return result.rows
  }

  async revoke(owner: string, session: string) {
    const removed = await this.db.pool.query(
      'DELETE FROM web_sessions WHERE owner_id=$1 AND id::text=$2',
      [owner, session],
    )
    if (!removed.rowCount) throw new HttpError(404, 'session_not_found')
    this.sessionsChanged.emit('revoked', session)
  }
}
