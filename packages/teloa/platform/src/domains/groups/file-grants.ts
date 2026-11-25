import type { PoolClient } from 'pg'
import type { GroupFileGrantChange, MemberGroupFile } from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import { groupRecord } from './access.ts'

async function member(client: PoolClient, group: string, employee: string) {
  const active = await client.query(
    `SELECT 1 FROM discussion_members m JOIN team_employees e ON e.id=m.employee_id
    JOIN discussion_groups g ON g.id=m.group_id JOIN visible_teams t ON t.id=e.team_id AND t.workspace_id=g.workspace_id AND NOT t.is_example
    WHERE m.group_id=$1 AND m.employee_id::text=$2 AND m.active AND e.status<>'retired' AND e.retirement_request IS NULL FOR SHARE OF e`,
    [group, employee],
  )
  if (!active.rowCount) throw new HttpError(404, 'group_member_not_found')
}
export async function memberFileGrants(
  client: PoolClient,
  owner: TeamScope,
  group: string,
  employee: string,
) {
  await groupRecord(client, owner, group)
  await member(client, group, employee)
  const { rows } = await client.query<MemberGroupFile>(
    `SELECT f.id,f.name,f.media_type AS "mediaType",f.bytes,f.digest,COALESCE(g.active,false) AS active,COALESCE(g.revision,0) AS revision
     FROM discussion_files f LEFT JOIN discussion_file_grants g ON g.file_id=f.id AND g.employee_id=$2
     WHERE f.group_id=$1 AND f.completed_at IS NOT NULL AND f.withdrawn_at IS NULL ORDER BY f.completed_at DESC,f.id LIMIT 200`,
    [group, employee],
  )
  return { files: rows }
}
/** Confirm the changed checkboxes together, keeping unrelated grants and earlier decisions on a stale retry. */
export async function changeFileGrants(
  client: PoolClient,
  owner: TeamScope,
  group: string,
  employee: string,
  changes: GroupFileGrantChange[],
) {
  await groupRecord(client, owner, group, true)
  await member(client, group, employee)
  const { rows } = await client.query<{ id: string; active: boolean; revision: number }>(
    `SELECT f.id,COALESCE(g.active,false) AS active,COALESCE(g.revision,0) AS revision FROM discussion_files f
     LEFT JOIN discussion_file_grants g ON g.file_id=f.id AND g.employee_id=$2 WHERE f.group_id=$1
     AND f.id=ANY($3::uuid[]) AND f.withdrawn_at IS NULL AND f.completed_at IS NOT NULL`,
    [group, employee, changes.map((x) => x.fileId)],
  )
  if (rows.length !== changes.length) throw new HttpError(404, 'group_file_not_found')
  const existing = new Map(rows.map((row) => [row.id, row]))
  const changed = changes.filter((change) => existing.get(change.fileId)!.active !== change.active)
  if (changed.some((change) => existing.get(change.fileId)!.revision !== change.expectedRevision))
    throw new HttpError(409, 'group_file_grant_changed')
  if (changed.length) {
    await client.query(
      `INSERT INTO discussion_file_grants(group_id,employee_id,file_id,active,revision)
      SELECT $1,$2,delta.id,delta.active,delta.revision FROM unnest($3::uuid[],$4::boolean[],$5::integer[]) AS delta(id,active,revision)
      ON CONFLICT(file_id,employee_id) DO UPDATE SET active=EXCLUDED.active,revision=EXCLUDED.revision`,
      [
        group,
        employee,
        changed.map((x) => x.fileId),
        changed.map((x) => x.active),
        changed.map((x) => x.expectedRevision + 1),
      ],
    )
    await appendWorkbenchChange(client, owner.workspace.id, {
      kind: 'groupChanged',
      groupId: group,
    })
  }
  return changes.map((change) => {
    const prior = existing.get(change.fileId)!
    return {
      active: change.active,
      revision: prior.revision + Number(prior.active !== change.active),
    }
  })
}
