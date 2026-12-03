import {
  pluginInventory,
  type PluginInventory,
  nodeComponents,
  type ComponentTarget,
  type NodeComponents,
} from '@teloa/protocol'
import type { Binding } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import type { Database } from '../storage/index.ts'
import type { TeamScope } from '../teams/index.ts'

export async function recordComponents(
  db: Database,
  binding: Binding,
  id: string,
  components: NodeComponents,
  current: () => boolean,
) {
  return db.transaction(async (c) => {
    const locked = await c.query(
      'SELECT 1 FROM node_bindings WHERE node_id=$1 AND workspace_id=$2 AND owner_id=$3 AND revoked_at IS NULL FOR UPDATE',
      [binding.nodeId, binding.workspaceId, binding.userId],
    )
    if (!locked.rowCount || !current()) return
    await c.query(
      `INSERT INTO node_component_reports(node_id,observation_id,received_at,components) VALUES ($1,$2,clock_timestamp(),$3)
      ON CONFLICT(node_id) DO UPDATE SET observation_id=excluded.observation_id,received_at=excluded.received_at,components=excluded.components,
      plugins=CASE WHEN node_component_reports.components=excluded.components THEN node_component_reports.plugins END,
      plugins_at=CASE WHEN node_component_reports.components=excluded.components THEN node_component_reports.plugins_at END,
      plugin_observation_id=CASE WHEN node_component_reports.components=excluded.components THEN node_component_reports.plugin_observation_id END`,
      [binding.nodeId, id, components],
    )
    await appendWorkbenchChange(c, binding.workspaceId, { kind: 'nodeAvailabilityChanged' })
  })
}

const ownedBindings = `FROM node_bindings b LEFT JOIN node_component_reports r ON r.node_id=b.node_id
    LEFT JOIN visible_teams t ON t.id=b.team_id AND t.workspace_id=b.workspace_id WHERE b.owner_id=$1 AND b.workspace_id=$2
    AND (b.team_id IS NULL OR (t.id IS NOT NULL AND NOT t.is_example))`

export async function savePluginInventory(
  db: Database,
  node: string,
  observation: string,
  inventory: PluginInventory,
) {
  const { rowCount } = await db.pool.query(
    `UPDATE node_component_reports r SET plugin_observation_id=$2,plugins_at=clock_timestamp(),plugins=$3
     FROM node_bindings b WHERE r.node_id=$1 AND b.node_id=r.node_id AND b.revoked_at IS NULL AND r.observation_id=$2`,
    [node, observation, inventory],
  )
  return !!rowCount
}

export async function ownedPluginReport(db: Database, owner: TeamScope, node: string) {
  const { rows } = await db.pool.query<{
    revoked: boolean
    report: string | null
    at: Date | null
    plugins: unknown
  }>(
    `SELECT b.revoked_at IS NOT NULL AS revoked,r.plugin_observation_id AS report,r.plugins_at AS at,r.plugins ${ownedBindings} AND b.node_id=$3`,
    [owner.userId, owner.workspace.id, node],
  )
  const row = rows[0]
  if (!row) return null
  return {
    revoked: row.revoked,
    report: row.report,
    observation:
      row.at && row.plugins
        ? { at: row.at.toISOString(), inventory: pluginInventory.parse(row.plugins) }
        : null,
  }
}

export async function ownedComponentTargets(
  db: Database,
  owner: TeamScope,
  online: (node: string) => boolean,
  current: (node: string, observation: string) => boolean,
): Promise<ComponentTarget[]> {
  type Row = Pick<
    ComponentTarget,
    'nodeId' | 'environmentId' | 'kind' | 'name' | 'teamId' | 'teamName' | 'revoked'
  > & {
    observationId: string | null
    receivedAt: Date | null
    components: unknown
  }
  const { rows } = await db.pool.query<Row>(
    `SELECT b.node_id AS "nodeId", b.environment_id AS "environmentId", b.profile->>'name' AS name, b.profile->>'kind' AS kind,
    b.team_id AS "teamId",t.name AS "teamName",b.revoked_at IS NOT NULL AS revoked,r.observation_id AS "observationId",
    r.received_at AS "receivedAt",r.components ${ownedBindings} ORDER BY b.created_at,b.node_id`,
    [owner.userId, owner.workspace.id],
  )
  return rows.map(({ observationId, receivedAt, components, ...binding }) => ({
    ...binding,
    online: !binding.revoked && online(binding.nodeId),
    observation:
      observationId && receivedAt
        ? {
            current: !binding.revoked && current(binding.nodeId, observationId),
            at: receivedAt.toISOString(),
            components: nodeComponents.parse(components),
          }
        : null,
  }))
}
