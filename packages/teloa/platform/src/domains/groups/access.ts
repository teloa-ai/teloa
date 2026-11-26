import type { PoolClient } from 'pg'
import type { GroupParticipant, GroupSummary } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

export const groupColumns =
  'g.id,g.name,g.purpose,g.announcement,g.history_visible AS "historyVisible",g.coordinator_id AS "coordinatorId",g.revision'
// Both the target picker and the send transaction check the team's current participants.
export const groupContainsTeam = `EXISTS (SELECT 1 FROM discussion_members member
 JOIN team_employees employee ON employee.id=member.employee_id
 JOIN visible_teams team ON team.id=employee.team_id AND team.workspace_id=g.workspace_id
 WHERE member.group_id=g.id AND member.active AND employee.status<>'retired'
 AND employee.retirement_request IS NULL AND NOT team.is_example AND team.id=$3::uuid)`
export const participantColumns = 'e.id,e.name,t.id AS "teamId",t.name AS "teamName"'

// A member's cursor is the last committed message position at their most recent admission.
// One predicate serves list, search, catch-up, attachment reads and employee turn input.
export const memberHistoryFloor = 'CASE WHEN g.history_visible THEN 0 ELSE member.joined_after END'
export const visibleGroups = `WITH visible_groups AS (
 SELECT g.id,CASE WHEN $3::uuid IS NULL THEN 0 ELSE ${memberHistoryFloor} END AS floor
 FROM discussion_groups g LEFT JOIN LATERAL (
   SELECT m.joined_after FROM discussion_members m JOIN team_employees e ON e.id=m.employee_id
   JOIN visible_teams t ON t.id=e.team_id AND t.workspace_id=g.workspace_id AND NOT t.is_example
   WHERE m.group_id=g.id AND m.employee_id=$3::uuid AND m.active AND e.status<>'retired'
 ) member ON true
 WHERE g.workspace_id=$1 AND g.owner_id=$2 AND ($3::uuid IS NULL OR member.joined_after IS NOT NULL)
), visible_messages AS NOT MATERIALIZED (
 SELECT m.* FROM discussion_messages m JOIN visible_groups g ON g.id=m.group_id AND m.position>g.floor
)`

export async function groupRecord(client: PoolClient, owner: TeamScope, id: string, write = false) {
  const { rows } = await client.query<GroupSummary & { lastPosition: string }>(
    'SELECT ' +
      groupColumns +
      ',g.last_position::text AS "lastPosition" FROM discussion_groups g WHERE g.id::text=$3 AND g.workspace_id=$1 AND g.owner_id=$2 FOR ' +
      (write ? 'UPDATE' : 'SHARE'),
    [owner.workspace.id, owner.userId, id],
  )
  if (!rows[0]) throw new HttpError(404, 'group_not_found')
  return rows[0]
}
export async function participants(client: PoolClient, owner: TeamScope, ids?: string[]) {
  return (
    await client.query<GroupParticipant>(
      'SELECT ' +
        participantColumns +
        ` FROM team_employees e JOIN visible_teams t ON t.id=e.team_id
    JOIN workspaces w ON w.id=t.workspace_id WHERE w.id=$1 AND w.owner_id=$2 AND NOT t.is_example
    AND e.status<>'retired' AND e.retirement_request IS NULL AND ($3::uuid[] IS NULL OR e.id=ANY($3::uuid[])) ORDER BY t.name,e.name,e.id` +
        (ids ? ' FOR SHARE OF e' : ''),
      [owner.workspace.id, owner.userId, ids ?? null],
    )
  ).rows
}
export async function requireGroupView(
  client: PoolClient,
  owner: TeamScope,
  group: string,
  employee: string | null,
) {
  const record = await groupRecord(client, owner, group)
  const result = await client.query(visibleGroups + ' SELECT id FROM visible_groups WHERE id=$4', [
    owner.workspace.id,
    owner.userId,
    employee,
    group,
  ])
  if (!result.rowCount) throw new HttpError(404, 'group_not_found')
  return record
}
