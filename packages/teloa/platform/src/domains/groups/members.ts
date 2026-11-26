import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type {
  GroupDetail,
  GroupParticipant,
  GroupSettingsChange,
  NewDiscussionGroup,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { groupRecord, participantColumns, participants } from './access.ts'

export async function groupDetail(
  client: PoolClient,
  owner: TeamScope,
  id: string,
): Promise<GroupDetail> {
  const { name, purpose, announcement, historyVisible, coordinatorId, revision } =
    await groupRecord(client, owner, id)
  const members = await client.query<GroupParticipant>(
    'SELECT ' +
      participantColumns +
      ` FROM discussion_members m JOIN team_employees e ON e.id=m.employee_id
    JOIN visible_teams t ON t.id=e.team_id AND t.workspace_id=$2 AND NOT t.is_example WHERE m.group_id=$1 AND m.active ORDER BY t.name,e.name,e.id`,
    [id, owner.workspace.id],
  )
  return {
    id,
    name,
    purpose,
    announcement,
    historyVisible,
    coordinatorId,
    revision,
    members: members.rows,
  }
}
export async function createGroup(client: PoolClient, owner: TeamScope, input: NewDiscussionGroup) {
  const ids = input.employeeIds.slice().sort()
  const digest = sha256(canonicalJson({ ...input, employeeIds: ids }))
  // Take the request lock before resolving employees so a committed retry returns the original group.
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    owner.workspace.id + ':group:' + input.requestId,
  ])
  const prior = (
    await client.query<{ id: string; input_digest: string }>(
      'SELECT id,input_digest FROM discussion_groups WHERE workspace_id=$1 AND owner_id=$2 AND request_id=$3',
      [owner.workspace.id, owner.userId, input.requestId],
    )
  ).rows[0]
  if (prior) {
    if (prior.input_digest !== digest) throw new HttpError(409, 'group_request_changed')
    return { id: prior.id }
  }
  if ((await participants(client, owner, ids)).length !== ids.length)
    throw new HttpError(404, 'employee_not_found')
  const id = randomUUID()
  await client.query(
    'INSERT INTO discussion_groups(id,workspace_id,owner_id,name,coordinator_id,request_id,input_digest,purpose)VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
    [
      id,
      owner.workspace.id,
      owner.userId,
      input.name,
      input.coordinatorId,
      input.requestId,
      digest,
      input.purpose ?? '',
    ],
  )
  await client.query(
    'INSERT INTO discussion_members(group_id,employee_id,joined_after,active) SELECT $1,employee,0,true FROM unnest($2::uuid[]) employee',
    [id, ids],
  )
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'groupChanged', groupId: id })
  return { id }
}
export async function changeGroup(
  client: PoolClient,
  owner: TeamScope,
  id: string,
  input: GroupSettingsChange,
) {
  const group = await groupRecord(client, owner, id, true),
    change = input.change,
    digest = sha256(canonicalJson(input))
  const prior = (
    await client.query<{ input_digest: string; revision: number }>(
      'SELECT input_digest,revision FROM discussion_changes WHERE group_id=$1 AND request_id=$2',
      [id, input.requestId],
    )
  ).rows[0]
  if (prior) {
    if (prior.input_digest !== digest) throw new HttpError(409, 'group_request_changed')
    return { revision: prior.revision }
  }
  if (group.revision !== input.expectedRevision) throw new HttpError(409, 'group_changed')
  switch (change.kind) {
    case 'settings': {
      const ids = change.employeeIds
      if (change.coordinatorId && !ids.includes(change.coordinatorId))
        throw new HttpError(422, 'coordinator_not_member')
      if ((await participants(client, owner, ids)).length !== ids.length)
        throw new HttpError(404, 'employee_not_found')
      await client.query(
        'UPDATE discussion_members SET active=false WHERE group_id=$1 AND active AND NOT(employee_id=ANY($2::uuid[]))',
        [id, ids],
      )
      await client.query(
        `INSERT INTO discussion_members(group_id,employee_id,joined_after,active)
        SELECT $1,e,$3,true FROM unnest($2::uuid[]) AS e
        ON CONFLICT(group_id,employee_id) DO UPDATE SET joined_after=EXCLUDED.joined_after,active=true WHERE NOT discussion_members.active`,
        [id, ids, group.lastPosition],
      )
      await client.query(
        `UPDATE discussion_groups SET name=$2,history_visible=$3,coordinator_id=$4,
          purpose=COALESCE($5,purpose),announcement=COALESCE($6,announcement) WHERE id=$1`,
        [
          id,
          change.name,
          change.historyVisible,
          change.coordinatorId,
          change.purpose ?? null,
          change.announcement ?? null,
        ],
      )
      break
    }
    case 'history':
      await client.query('UPDATE discussion_groups SET history_visible=$2 WHERE id=$1', [
        id,
        change.enabled,
      ])
      break
    case 'name':
      await client.query('UPDATE discussion_groups SET name=$2 WHERE id=$1', [id, change.name])
      break
    case 'coordinator': {
      if (
        change.employeeId &&
        !(
          await client.query(
            'SELECT 1 FROM discussion_members WHERE group_id=$1 AND employee_id=$2 AND active',
            [id, change.employeeId],
          )
        ).rowCount
      )
        throw new HttpError(422, 'coordinator_not_member')
      await client.query('UPDATE discussion_groups SET coordinator_id=$2 WHERE id=$1', [
        id,
        change.employeeId,
      ])
      break
    }
    case 'member': {
      if (!(await participants(client, owner, [change.employeeId])).length)
        throw new HttpError(404, 'employee_not_found')
      if (change.active)
        await client.query(
          `INSERT INTO discussion_members(group_id,employee_id,joined_after,active)VALUES($1,$2,$3,true)
          ON CONFLICT(group_id,employee_id) DO UPDATE SET joined_after=EXCLUDED.joined_after,active=true WHERE NOT discussion_members.active`,
          [id, change.employeeId, group.lastPosition],
        )
      else {
        await client.query(
          'UPDATE discussion_members SET active=false WHERE group_id=$1 AND employee_id=$2',
          [id, change.employeeId],
        )
        if (group.coordinatorId === change.employeeId)
          await client.query('UPDATE discussion_groups SET coordinator_id=NULL WHERE id=$1', [id])
      }
    }
  }
  if (change.kind === 'member' || change.kind === 'settings')
    await client.query(
      `UPDATE discussion_file_grants g SET active=false, revision=g.revision+1 FROM discussion_members m
       WHERE g.group_id=$1 AND g.active AND m.group_id=g.group_id AND m.employee_id=g.employee_id AND NOT m.active`,
      [id],
    )
  const revision = group.revision + 1
  await client.query('UPDATE discussion_groups SET revision=$2 WHERE id=$1', [id, revision])
  await client.query(
    'INSERT INTO discussion_changes(group_id,request_id,input_digest,revision) VALUES($1,$2,$3,$4)',
    [id, input.requestId, digest, revision],
  )
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'groupChanged', groupId: id })
  return { revision }
}
