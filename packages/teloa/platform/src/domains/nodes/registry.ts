import { randomUUID, type KeyObject } from 'node:crypto'
import { publicIdentity, publicKeyText, type Binding, type Pairing } from '@teloa/protocol/node'
import type { Database } from '../storage/index.ts'
import { HttpError } from '../http/index.ts'
import type { PoolClient } from 'pg'

interface Scope {
  userId: string
  workspace: { id: string }
}
const columns = `platform_id AS "platformId", owner_id AS "userId", workspace_id AS "workspaceId",
  node_id AS "nodeId", environment_id AS "environmentId", team_id AS "teamId", public_key AS "nodeKey"`
type Registered = Binding & { nodeKey: string }

export class NodeRegistry {
  readonly platformKey: string
  private readonly db: Database
  constructor(db: Database, key: KeyObject) {
    this.db = db
    this.platformKey = publicIdentity(key)
  }
  async initialize() {
    const row = await this.db.pool.query<{ public_key: string }>(
      `INSERT INTO platform_node_identity(platform_id,public_key) VALUES ($1,$2) ON CONFLICT(singleton)
       DO UPDATE SET singleton=EXCLUDED.singleton RETURNING public_key`,
      [randomUUID(), this.platformKey],
    )
    if (row.rows[0]?.public_key !== this.platformKey)
      throw new Error('Restore the matching platform Node signing key')
  }
  private pairing({ nodeKey, ...binding }: Registered): Pairing {
    return { binding, nodeKey, platformKey: this.platformKey }
  }
  async register(scope: Scope, body: Record<string, unknown>) {
    if (
      Object.keys(body).some((k) => k !== 'nodeKey' && k !== 'teamId') ||
      !publicKeyText.safeParse(body.nodeKey).success ||
      (body.teamId !== undefined && body.teamId !== null && typeof body.teamId !== 'string')
    )
      throw new HttpError(400, 'invalid_node_pairing')
    const team = body.teamId ?? null
    return this.db.transaction(async (client) => {
      if (team !== null) {
        const target = await client.query(
          'SELECT id FROM teams WHERE id::text=$1 AND workspace_id=$2',
          [team, scope.workspace.id],
        )
        if (!target.rowCount) throw new HttpError(404, 'team_not_found')
      }
      const inserted = await client.query<Registered>(
        `INSERT INTO node_bindings(node_id,platform_id,owner_id,workspace_id,environment_id,team_id,public_key)
        SELECT $1,platform_id,$2,$3,$4,$5,$6 FROM platform_node_identity WHERE singleton
        ON CONFLICT(public_key) WHERE revoked_at IS NULL DO NOTHING RETURNING ` + columns,
        [randomUUID(), scope.userId, scope.workspace.id, randomUUID(), team, body.nodeKey],
      )
      const row =
        inserted.rows[0] ??
        (
          await client.query<Registered>(
            'SELECT ' + columns + ' FROM node_bindings WHERE public_key=$1 AND revoked_at IS NULL',
            [body.nodeKey],
          )
        ).rows[0]
      if (
        !row ||
        row.userId !== scope.userId ||
        row.workspaceId !== scope.workspace.id ||
        row.teamId !== team
      )
        throw new HttpError(409, 'node_key_already_paired')
      return this.pairing(row)
    })
  }
  async active(nodeId: string): Promise<Pairing | undefined> {
    const row = (
      await this.db.pool.query<Registered>(
        'SELECT ' + columns + ' FROM node_bindings WHERE node_id::text=$1 AND revoked_at IS NULL',
        [nodeId],
      )
    ).rows[0]
    return row ? this.pairing(row) : undefined
  }
  async assistantTarget(client: PoolClient, scope: Scope, environmentId: string | null) {
    const row = (
      await client.query<Registered>(
        'SELECT ' +
          columns +
          ` FROM node_bindings WHERE owner_id=$1 AND workspace_id=$2
      AND team_id IS NULL AND revoked_at IS NULL AND ($3::uuid IS NULL OR environment_id=$3)
      ORDER BY created_at,node_id LIMIT 1`,
        [scope.userId, scope.workspace.id, environmentId],
      )
    ).rows[0]
    if (!row) throw new HttpError(409, 'environment_unavailable')
    return this.pairing(row).binding
  }
  async list(scope: Scope) {
    const rows = await this.db.pool.query<
      Pick<Binding, 'nodeId' | 'environmentId' | 'teamId'> & { revokedAt: Date | null }
    >(
      `SELECT node_id AS "nodeId",environment_id AS "environmentId",team_id AS "teamId",revoked_at AS "revokedAt"
       FROM node_bindings WHERE owner_id=$1 AND workspace_id=$2 ORDER BY created_at,node_id`,
      [scope.userId, scope.workspace.id],
    )
    return rows.rows
  }
  async revoke(scope: Scope, nodeId: string) {
    const result = await this.db.pool.query(
      'UPDATE node_bindings SET revoked_at=COALESCE(revoked_at,now()) WHERE node_id::text=$1 AND owner_id=$2 AND workspace_id=$3',
      [nodeId, scope.userId, scope.workspace.id],
    )
    if (!result.rowCount) throw new HttpError(404, 'node_not_found')
  }
}
