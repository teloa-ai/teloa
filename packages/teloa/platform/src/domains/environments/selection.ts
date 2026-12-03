import type { PoolClient } from 'pg'
import type { DialogueEmployee, EnvironmentProfile } from '@teloa/protocol'
import type { Binding, ExecutionPlace } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

export async function selection(
  client: PoolClient,
  owner: TeamScope,
  conversation: string,
  lock: 'read' | 'change' = 'read',
) {
  // Acquire the parent lock in its own statement so the following snapshot sees a concurrent change.
  const locked = await client.query(
    'SELECT id FROM directory_conversations WHERE id::text=$1 AND owner_id=$2 AND workspace_id=$3 FOR ' +
      (lock === 'change' ? 'UPDATE' : 'SHARE'),
    [conversation, owner.userId, owner.workspace.id],
  )
  if (!locked.rowCount) throw new HttpError(404, 'conversation_not_found')
  const row = (
    await client.query<{
      revision: number
      employee: DialogueEmployee | null
      fixed: boolean
      activity: string
      teamId: string | null
      environmentId: string | null
    }>(
      `SELECT CASE WHEN d.conversation_id IS NOT NULL THEN jsonb_build_object('id',person.id,'name',person.name,'avatarKey',person.avatar_key,'available',NOT EXISTS(SELECT 1 FROM employee_retirements retiring WHERE retiring.employee_id=person.id) AND EXISTS(SELECT 1 FROM active_employee_dialogues live WHERE live.conversation_id=d.conversation_id),'teamId',person.team_id,'projectId',d.project_id,'projectTitle',project.title) END AS employee, coalesce(p.revision,0) AS revision,employee.team_id IS NOT NULL AS fixed,coalesce(employee.team_id,p.team_id) AS "teamId",
     CASE WHEN employee.team_id IS NULL THEN p.environment_id ELSE employee.environment_id END AS "environmentId",
     coalesce((SELECT run.state FROM executions run JOIN conversation_messages input ON input.id=run.input_id
       WHERE run.conversation_id=c.id AND run.state NOT IN ('completed','failed','cancelled')
       ORDER BY input.sequence DESC,run.continuation_of IS NOT NULL DESC LIMIT 1),'idle') AS activity
     FROM directory_conversations c LEFT JOIN conversation_places p ON p.conversation_id=c.id
     LEFT JOIN employee_dialogues d ON d.conversation_id=c.id LEFT JOIN current_employee_profiles person ON person.id=d.employee_id LEFT JOIN projects project ON project.id=d.project_id
     LEFT JOIN LATERAL(SELECT team_id,environment_id FROM employee_conversation_targets WHERE conversation_id=c.id LIMIT 1) employee ON true
     WHERE c.id=$1`,
      [conversation],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'conversation_not_found')
  const { employee, ...context } = row
  return { ...context, canAssignFromMessage: true, ...(employee ? { employee } : {}) }
}
export async function workspaceTarget(
  client: PoolClient,
  owner: TeamScope,
  id: string,
  assistantOnly: boolean,
  lock: 'share' | 'update' = 'share',
) {
  const target = (
    await client.query<{ nodeId: string; profile: EnvironmentProfile | null }>(
      `SELECT b.node_id AS "nodeId",b.profile FROM node_bindings b WHERE b.environment_id::text=$1 AND b.owner_id=$2 AND b.workspace_id=$3
     AND b.revoked_at IS NULL AND (b.team_id IS NULL OR (NOT $4::boolean AND EXISTS (SELECT 1 FROM visible_teams t
       WHERE t.id=b.team_id AND t.workspace_id=$3 AND NOT t.is_example))) FOR ${lock === 'update' ? 'UPDATE' : 'SHARE'} OF b`,
      [id, owner.userId, owner.workspace.id, assistantOnly],
    )
  ).rows[0]
  if (!target) throw new HttpError(404, 'environment_unavailable')
  return target
}
export async function directoryFor(client: PoolClient, conversation: string, environment: string) {
  return (
    (
      await client.query<{ path: string }>(
        'SELECT path FROM conversation_directories WHERE conversation_id=$1 AND environment_id=$2',
        [conversation, environment],
      )
    ).rows[0]?.path ?? null
  )
}
export async function defaultAssistantEnvironment(client: PoolClient, owner: TeamScope) {
  return (
    (
      await client.query<{ id: string }>(
        `SELECT environment_id AS id FROM node_bindings WHERE workspace_id=$1 AND owner_id=$2 AND team_id IS NULL AND (revoked_at IS NULL OR deployment_default)
     ORDER BY deployment_default DESC,created_at,node_id LIMIT 1`,
        [owner.workspace.id, owner.userId],
      )
    ).rows[0]?.id ?? null
  )
}
export async function primaryAssistantEnvironment(client: PoolClient, owner: TeamScope) {
  const primary = (
    await client.query<{ id: string }>(
      'SELECT id FROM main_conversations WHERE workspace_id=$1 AND owner_id=$2 AND is_primary_assistant FOR SHARE',
      [owner.workspace.id, owner.userId],
    )
  ).rows[0]
  return primary ? (await selection(client, owner, primary.id)).environmentId : null
}
export async function executionPlaceFor(
  client: PoolClient,
  owner: TeamScope,
  conversation: string,
  binding: Binding,
  teamId: string | null,
  supported: boolean,
): Promise<ExecutionPlace | undefined> {
  const target = await workspaceTarget(
    client,
    owner,
    binding.environmentId,
    binding.teamId === null,
  )
  const directory = await directoryFor(client, conversation, binding.environmentId)
  if (supported && !target.profile) throw new HttpError(409, 'environment_profile_pending')
  if (!supported || !target.profile) {
    if ((teamId && !binding.teamId) || directory || target.profile)
      throw new HttpError(409, 'node_workspace_capability_required')
    return
  }
  let team: ExecutionPlace['team'] = null
  if (teamId) {
    team =
      (
        await client.query<{ id: string; name: string }>(
          'SELECT id,name FROM visible_teams WHERE id=$1 AND workspace_id=$2 AND NOT is_example FOR SHARE',
          [teamId, owner.workspace.id],
        )
      ).rows[0] ?? null
    if (!team) throw new HttpError(409, 'team_context_unavailable')
  }
  return { directory: directory ?? target.profile.directory, team }
}
