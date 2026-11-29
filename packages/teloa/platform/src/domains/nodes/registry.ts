import { randomUUID, type KeyObject } from 'node:crypto'
import { publicIdentity, publicKeyText, type Binding, type Pairing } from '@teloa/protocol/node'
import type { EnvironmentProfile, PersonalNodeReview } from '@teloa/protocol'
import type { Database } from '../storage/index.ts'
import { HttpError } from '../http/index.ts'
import type { PoolClient } from 'pg'
import { requireFormalTeam, defaultTeamEnvironment } from '../teams/index.ts'
import { defaultAssistantEnvironment } from '../environments/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { lockPublicIdentity } from './skill-host-registration.ts'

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
    const team = typeof body.teamId === 'string' ? body.teamId : null
    const key = publicKeyText.parse(body.nodeKey)
    return this.db.transaction((client) => this.registerIn(client, scope, key, team))
  }
  /** Reusing an admitted identity file must never re-enroll a subsequently revoked Node. */
  async confirmPersonal(scope: Scope, review: PersonalNodeReview) {
    return this.db.transaction(async (client) => {
      const key = [scope.userId, scope.workspace.id, review.digest]
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        'personal-node:' + key.join(':'),
      ])
      const prior = (
        await client.query<Registered & { revoked_at: Date | null }>(
          'SELECT ' +
            columns +
            ',revoked_at FROM node_bindings WHERE node_id=(SELECT node_id FROM personal_node_enrollments WHERE owner_id=$1 AND workspace_id=$2 AND digest=$3) FOR UPDATE',
          key,
        )
      ).rows[0]
      if (prior) {
        const { revoked_at, ...identity } = prior
        if (revoked_at) throw new HttpError(410, 'node_pairing_revoked')
        return this.pairing(identity)
      }
      const pairing = await this.registerIn(client, scope, review.nodeKey, null)
      await client.query(
        'UPDATE node_bindings SET profile=COALESCE(profile,$2::jsonb) WHERE node_id=$1',
        [pairing.binding.nodeId, JSON.stringify(review.profile)],
      )
      await client.query(
        'INSERT INTO personal_node_enrollments(owner_id,workspace_id,digest,node_id,machine) VALUES ($1,$2,$3,$4,$5)',
        [...key, pairing.binding.nodeId, review.machine],
      )
      return pairing
    })
  }
  private async registerIn(client: PoolClient, scope: Scope, nodeKey: string, team: string | null) {
    await lockPublicIdentity(client, nodeKey)
    if (
      nodeKey === this.platformKey ||
      (await client.query('SELECT 1 FROM skill_host_identities WHERE public_key=$1', [nodeKey]))
        .rowCount
    )
      throw new HttpError(409, 'dedicated_node_identity_required')
    let environmentId: string = randomUUID()
    let replaceRevokedDefault = false
    if (team !== null) {
      await requireFormalTeam(client, scope, team)
      const reserved = await defaultTeamEnvironment(client, team)
      const current = await client.query<{ revoked_at: Date | null }>(
        'SELECT revoked_at FROM node_bindings WHERE environment_id=$1',
        [reserved],
      )
      if (!current.rowCount) environmentId = reserved
      else replaceRevokedDefault = current.rows[0]!.revoked_at !== null
    }
    const inserted = await client.query<Registered>(
      `INSERT INTO node_bindings(node_id,platform_id,owner_id,workspace_id,environment_id,team_id,public_key)
        SELECT $1,platform_id,$2,$3,$4,$5,$6 FROM platform_node_identity WHERE singleton
        ON CONFLICT(public_key) WHERE revoked_at IS NULL DO NOTHING RETURNING ` + columns,
      [randomUUID(), scope.userId, scope.workspace.id, environmentId, team, nodeKey],
    )
    const row =
      inserted.rows[0] ??
      (
        await client.query<Registered>(
          'SELECT ' + columns + ' FROM node_bindings WHERE public_key=$1 AND revoked_at IS NULL',
          [nodeKey],
        )
      ).rows[0]
    if (
      !row ||
      row.userId !== scope.userId ||
      row.workspaceId !== scope.workspace.id ||
      row.teamId !== team
    )
      throw new HttpError(409, 'node_key_already_paired')
    if (team && replaceRevokedDefault && inserted.rowCount) {
      // Revoked environment grants and in-flight executions keep their original target.
      await client.query('UPDATE team_environments SET environment_id=$1 WHERE team_id=$2', [
        environmentId,
        team,
      ])
    }
    if (inserted.rowCount)
      await appendWorkbenchChange(client, scope.workspace.id, { kind: 'nodeAvailabilityChanged' })
    return this.pairing(row)
  }
  private async deploymentTeam(client: PoolClient, teamId: string) {
    const team = (
      await client.query<{ workspace_id: string; owner_id: string; is_example: boolean }>(
        'SELECT t.workspace_id,w.owner_id,t.is_example FROM visible_teams t JOIN workspaces w ON w.id=t.workspace_id WHERE t.id::text=$1',
        [teamId],
      )
    ).rows[0]
    if (!team) throw new HttpError(404, 'team_not_found')
    if (team.is_example) throw new HttpError(409, 'formal_team_required')
    return { userId: team.owner_id, workspace: { id: team.workspace_id } }
  }
  async deploymentEnvironment(teamId: string) {
    return this.db.transaction(async (client) => {
      await this.deploymentTeam(client, teamId)
      const environmentId = await defaultTeamEnvironment(client, teamId)
      const host = (
        await client.query<{ nodeId: string; executorKey: string | null; revision: number }>(
          `SELECT n.node_id AS "nodeId",h.executor_key AS "executorKey",h.revision
         FROM node_bindings n JOIN team_skill_hosts h ON h.node_id=n.node_id
         WHERE n.environment_id=$1 AND n.team_id=$2 AND n.revoked_at IS NULL`,
          [environmentId, teamId],
        )
      ).rows[0]
      return { teamId, environmentId, ...(host ? { skillHost: host } : {}) }
    })
  }
  /** Local operator entry point. A generic Node pairing must never replace an active team default. */
  async provisionTeam(teamId: string, nodeKey: string): Promise<Pairing> {
    if (!publicKeyText.safeParse(nodeKey).success) throw new HttpError(400, 'invalid_node_pairing')
    return this.db.transaction(async (client) => {
      const scope = await this.deploymentTeam(client, teamId)
      const expected = await defaultTeamEnvironment(client, teamId)
      const active = (
        await client.query<{ public_key: string }>(
          'SELECT public_key FROM node_bindings WHERE environment_id=$1 AND revoked_at IS NULL',
          [expected],
        )
      ).rows[0]
      if (active && active.public_key !== nodeKey)
        throw new HttpError(409, 'team_environment_already_paired')
      const old = await client.query(
        'SELECT 1 FROM node_bindings WHERE public_key=$1 AND revoked_at IS NOT NULL',
        [nodeKey],
      )
      if (old.rowCount) throw new HttpError(403, 'node_pairing_revoked')
      const result = await this.registerIn(client, scope, nodeKey, teamId)
      const actual = await defaultTeamEnvironment(client, teamId)
      if (result.binding.environmentId !== actual)
        throw new HttpError(409, 'team_environment_already_paired')
      return result
    })
  }
  /** Only trusted deployment configuration can designate this first-install identity. */
  async provisionDefault(nodeKey: string): Promise<Pairing | 'waiting' | 'revoked'> {
    if (!publicKeyText.safeParse(nodeKey).success)
      throw new Error('Invalid provisioned Node identity')
    return this.db.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(1834771601, 3)')
      const known = (
        await client.query<Registered & { revoked_at: Date | null }>(
          'SELECT ' + columns + ',revoked_at FROM node_bindings WHERE deployment_default',
        )
      ).rows[0]
      if (known) {
        if (known.nodeKey !== nodeKey)
          throw new Error('Default Node identity differs from the enrolled identity')
        const { revoked_at, ...binding } = known
        if (revoked_at) return 'revoked'
        return this.pairing(binding)
      }
      const owner = (
        await client.query<{ user_id: string; workspace_id: string }>(
          'SELECT owner_id AS user_id,id AS workspace_id FROM workspaces',
        )
      ).rows[0]
      if (!owner) return 'waiting'
      const withdrawn = await client.query(
        'SELECT 1 FROM node_bindings WHERE public_key=$1 AND revoked_at IS NOT NULL',
        [nodeKey],
      )
      if (withdrawn.rowCount) return 'revoked'
      const paired = await this.registerIn(
        client,
        { userId: owner.user_id, workspace: { id: owner.workspace_id } },
        nodeKey,
        null,
      )
      await client.query('UPDATE node_bindings SET deployment_default=true WHERE node_id=$1', [
        paired.binding.nodeId,
      ])
      return paired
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
  async deploymentAssistant(scope: Scope) {
    const row = (
      await this.db.pool.query<{ id: string }>(
        'SELECT node_id AS id FROM node_bindings WHERE deployment_default AND team_id IS NULL AND revoked_at IS NULL AND owner_id=$1 AND workspace_id=$2',
        [scope.userId, scope.workspace.id],
      )
    ).rows[0]
    if (!row) throw new HttpError(503, 'speech_unavailable')
    return row.id
  }
  async assistantTarget(client: PoolClient, scope: Scope, environmentId: string | null) {
    const id = environmentId ?? (await defaultAssistantEnvironment(client, scope))
    return this.boundTarget(client, scope, id, null)
  }
  async boundTarget(client: PoolClient, scope: Scope, id: string | null, team: string | null) {
    const row = (
      await client.query<Registered>(
        'SELECT ' +
          columns +
          ` FROM node_bindings WHERE owner_id=$1 AND workspace_id=$2
      AND team_id IS NOT DISTINCT FROM $4::uuid AND revoked_at IS NULL AND environment_id=$3 FOR SHARE`,
        [scope.userId, scope.workspace.id, id, team],
      )
    ).rows[0]
    if (!row) throw new HttpError(409, 'environment_unavailable')
    return this.pairing(row).binding
  }
  async list(scope: Scope) {
    const rows = await this.db.pool.query<
      Pick<Binding, 'nodeId' | 'environmentId' | 'teamId'> & {
        teamName: string | null
        revokedAt: Date | null
        endpoint: string | null
        name: string | null
        machine: string | null
        profile: EnvironmentProfile | null
      }
    >(
      `SELECT node_id AS "nodeId",environment_id AS "environmentId",team_id AS "teamId",revoked_at AS "revokedAt",control_endpoint AS endpoint,profile->>'name' AS name,profile,
         (SELECT t.name FROM visible_teams t WHERE t.id=b.team_id AND t.workspace_id=b.workspace_id AND NOT t.is_example) AS "teamName",
         (SELECT machine FROM personal_node_enrollments WHERE node_id=b.node_id ORDER BY reviewed_at DESC LIMIT 1) AS machine
       FROM node_bindings b WHERE owner_id=$1 AND workspace_id=$2 ORDER BY created_at,node_id`,
      [scope.userId, scope.workspace.id],
    )
    return rows.rows
  }
  async revoke(scope: Scope, nodeId: string) {
    await this.db.transaction(async (client) => {
      const { rows } = await client.query<{ revoked: boolean }>(
        'SELECT revoked_at IS NOT NULL AS revoked FROM node_bindings WHERE node_id::text=$1 AND owner_id=$2 AND workspace_id=$3 FOR UPDATE',
        [nodeId, scope.userId, scope.workspace.id],
      )
      if (!rows[0]) throw new HttpError(404, 'node_not_found')
      if (rows[0].revoked) return
      await client.query('UPDATE node_bindings SET revoked_at=now() WHERE node_id=$1', [nodeId])
      await appendWorkbenchChange(client, scope.workspace.id, { kind: 'nodeAvailabilityChanged' })
    })
  }
}
