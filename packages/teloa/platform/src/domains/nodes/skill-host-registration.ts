import {
  skillHostRegistration,
  teamSkillHostPin,
  type Binding,
  type SkillHostPin,
} from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { Database } from '../storage/index.ts'
import type { PoolClient } from 'pg'

export async function findOwnedSkillHostPin(
  client: Pick<PoolClient, 'query'>,
  scope: { userId: string; workspace: { id: string } },
  team: string,
): Promise<SkillHostPin | null> {
  const { rows } = await client.query<SkillHostPin>(
    `SELECT jsonb_build_object('platformId',n.platform_id,'workspaceId',n.workspace_id,'userId',n.owner_id,
       'environmentId',n.environment_id,'teamId',n.team_id,'nodeId',n.node_id) AS binding,
       p.public_key AS "platformKey",h.executor_key AS "executorKey",h.revision
     FROM visible_teams t JOIN team_environments e ON e.team_id=t.id
     JOIN node_bindings n ON n.team_id=t.id AND n.environment_id=e.environment_id AND n.workspace_id=t.workspace_id
     JOIN platform_node_identity p ON p.platform_id=n.platform_id JOIN team_skill_hosts h ON h.node_id=n.node_id
     WHERE n.owner_id=$1 AND t.workspace_id=$2 AND t.id::text=$3 AND NOT t.is_example
       AND n.revoked_at IS NULL AND h.executor_key IS NOT NULL`,
    [scope.userId, scope.workspace.id, team],
  )
  return rows[0] ? teamSkillHostPin.parse(rows[0]) : null
}
export async function ownedSkillHostPin(
  db: Database,
  scope: { userId: string; workspace: { id: string } },
  team: string,
) {
  const pin = await findOwnedSkillHostPin(db.pool, scope, team)
  if (!pin) throw new HttpError(404, 'team_skill_host_unavailable')
  return pin
}

export async function lockPublicIdentity(client: PoolClient, key: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    'node-identity-role:' + key,
  ])
}

/** Local deployment operator only. The public identity comes from the executor's private state volume. */
export async function registerTeamSkillHost(db: Database, teamId: string, input: unknown) {
  const registration = skillHostRegistration.safeParse(input)
  if (!registration.success) throw new HttpError(400, 'invalid_skill_host_registration')
  const { nodeId, executorKey, previousRevision } = registration.data
  return db.transaction(async (client) => {
    if (executorKey) await lockPublicIdentity(client, executorKey)
    const target = (
      await client.query<Binding & { platformKey: string; nodeKey: string }>(
        `SELECT n.platform_id AS "platformId", n.owner_id AS "userId", n.workspace_id AS "workspaceId",
       n.node_id AS "nodeId", n.environment_id AS "environmentId", n.team_id AS "teamId",
       p.public_key AS "platformKey", n.public_key AS "nodeKey"
       FROM node_bindings n JOIN platform_node_identity p ON p.platform_id=n.platform_id
       JOIN visible_teams t ON t.id=n.team_id AND t.workspace_id=n.workspace_id AND NOT t.is_example
       JOIN team_environments e ON e.team_id=n.team_id AND e.environment_id=n.environment_id
       WHERE n.node_id=$1 AND n.team_id::text=$2 AND n.revoked_at IS NULL FOR UPDATE OF n`,
        [nodeId, teamId],
      )
    ).rows[0]
    if (!target) throw new HttpError(404, 'team_environment_not_paired')
    const { platformKey, nodeKey, ...binding } = target
    if (
      executorKey &&
      (executorKey === platformKey ||
        executorKey === nodeKey ||
        (
          await client.query('SELECT 1 FROM node_bindings WHERE public_key=$1 LIMIT 1', [
            executorKey,
          ])
        ).rowCount)
    )
      throw new HttpError(409, 'dedicated_skill_host_identity_required')
    const prior = (
      await client.query<{ executor_key: string | null; revision: number }>(
        'SELECT executor_key,revision FROM team_skill_hosts WHERE node_id=$1',
        [nodeId],
      )
    ).rows[0]
    const revision = prior?.revision ?? 0
    if (
      (prior?.executor_key ?? null) === executorKey &&
      (previousRevision === revision || previousRevision + 1 === revision)
    )
      return { binding, platformKey, executorKey, revision }
    if (previousRevision !== revision) throw new HttpError(409, 'skill_host_registration_changed')
    if (executorKey)
      await client.query(
        'INSERT INTO skill_host_identities(public_key) VALUES($1) ON CONFLICT DO NOTHING',
        [executorKey],
      )
    await client.query(
      `INSERT INTO team_skill_hosts(node_id,executor_key,revision) VALUES($1,$2,$3)
      ON CONFLICT(node_id) DO UPDATE SET executor_key=excluded.executor_key,revision=excluded.revision,updated_at=clock_timestamp()`,
      [nodeId, executorKey, revision + 1],
    )
    await appendWorkbenchChange(client, binding.workspaceId, { kind: 'workChanged' })
    return { binding, platformKey, executorKey, revision: revision + 1 }
  })
}
