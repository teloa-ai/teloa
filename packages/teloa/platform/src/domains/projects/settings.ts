import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type {
  CreateProject,
  ChangeProject,
  ProjectMember,
  ProjectFields,
  ProjectSummary,
} from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import { confirmProjectSource } from './creation-source.ts'
import {
  candidates,
  commitProjectRequest,
  leaderNotice,
  projectRecord,
  recordChange,
} from './store.ts'

async function roster(
  client: PoolClient,
  owner: TeamScope,
  fields: ProjectFields,
  existingProject?: string,
) {
  const members = await candidates(client, owner, fields.employeeIds, existingProject)
  if (members.length !== fields.employeeIds.length)
    throw new HttpError(404, 'project_employee_not_found')
  if (fields.leaderId && !members.some((e) => e.id === fields.leaderId && e.canReceiveWork))
    throw new HttpError(422, 'project_leader_inactive')
  return members
}
function leadership(fields: ProjectFields, members: ProjectMember[], previous?: ProjectSummary) {
  if (fields.leaderId) return { leader: fields.leaderId, needed: false }
  if (previous?.leaderId && fields.employeeIds.includes(previous.leaderId))
    return { leader: previous.leaderId, needed: false }
  if (previous?.needsLeader || previous?.leaderId) return { leader: null, needed: true }
  const active = members.filter((e) => e.canReceiveWork)
  if (active.length > 1) throw new HttpError(422, 'project_leader_required')
  return { leader: active[0]?.id ?? null, needed: false }
}
async function setMembers(client: PoolClient, id: string, ids: string[]) {
  await client.query(
    `WITH removed AS (
      DELETE FROM project_members WHERE project_id=$1 AND NOT(employee_id=ANY($2::uuid[]))
      RETURNING project_id,employee_id
    ) INSERT INTO project_removed_members SELECT project_id,employee_id FROM removed ON CONFLICT DO NOTHING`,
    [id, ids],
  )
  await client.query(
    'INSERT INTO project_members(project_id,employee_id) SELECT $1,e FROM unnest($2::uuid[]) e ON CONFLICT DO NOTHING',
    [id, ids],
  )
}
export function startProject(client: PoolClient, owner: TeamScope, input: CreateProject) {
  const { fields, origin } = input
  return commitProjectRequest(
    client,
    owner,
    input.requestId,
    { kind: 'create', fields, ...(origin && { origin }) },
    async () => {
      if (origin) await confirmProjectSource(client, owner, origin)
      const members = await roster(client, owner, fields),
        { leader } = leadership(fields, members),
        id = randomUUID()
      await client.query(
        'INSERT INTO projects(id,workspace_id,owner_id,title,goal,scope,acceptance,due_date,leader_id,out_of_scope) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [
          id,
          owner.workspace.id,
          owner.userId,
          fields.title,
          fields.goal,
          fields.scope,
          fields.acceptance,
          fields.dueDate,
          leader,
          fields.outOfScope ?? '',
        ],
      )
      await setMembers(client, id, fields.employeeIds)
      if (origin) {
        const linked = await client.query(
          'INSERT INTO project_creation_sources(project_id,conversation_id,message_id,title) VALUES($1,$2,$3,$4) ON CONFLICT(conversation_id,message_id) DO NOTHING',
          [id, origin.conversationId, origin.messageId, fields.title],
        )
        if (!linked.rowCount) throw new HttpError(409, 'project_proposal_already_created')
      }
      await recordChange(client, owner, id, 0, 'created', fields.title)
      return { projectId: id, receipt: { id, revision: 0 } }
    },
  )
}
export function editProject(
  client: PoolClient,
  owner: TeamScope,
  id: string,
  input: ChangeProject,
) {
  return commitProjectRequest(
    client,
    owner,
    input.requestId,
    { id, expectedRevision: input.expectedRevision, change: input.change },
    async () => ({ projectId: id, receipt: await applyProjectChange(client, owner, id, input) }),
  )
}

export async function applyProjectChange(
  client: PoolClient,
  owner: TeamScope,
  id: string,
  input: Omit<ChangeProject, 'requestId'>,
) {
  const change = input.change,
    members = change.kind === 'settings' ? await roster(client, owner, change.fields, id) : []
  const previous = await projectRecord(client, owner, id, true)
  if (previous.revision !== input.expectedRevision) throw new HttpError(409, 'project_changed')
  const revision = previous.revision + 1
  if (change.kind === 'settings') {
    if (previous.state === 'archived') throw new HttpError(409, 'project_archived')
    const f = change.fields,
      { leader, needed } = leadership(f, members, previous)
    await setMembers(client, id, f.employeeIds)
    await client.query(
      'UPDATE projects SET title=$2,goal=$3,scope=$4,acceptance=$5,due_date=$6,leader_id=$7,needs_leader=$8,revision=$9,out_of_scope=$10,updated_at=clock_timestamp() WHERE id=$1',
      [
        id,
        f.title,
        f.goal,
        f.scope,
        f.acceptance,
        f.dueDate,
        leader,
        needed,
        revision,
        f.outOfScope ?? previous.outOfScope,
      ],
    )
    await leaderNotice(client, owner, id, f.title, needed && previous.state !== 'completed')
    await recordChange(client, owner, id, revision, 'settings', f.title)
  } else {
    if (
      (change.action === 'start' && previous.state !== 'planning') ||
      (change.action === 'archive' && previous.state === 'archived') ||
      (change.action === 'restore' && previous.state !== 'archived')
    )
      throw new HttpError(409, 'project_state_changed')
    const { rows } = await client.query<{ state: string }>(
      `UPDATE projects SET
    state=CASE $2 WHEN 'start' THEN 'running' WHEN 'archive' THEN 'archived' ELSE archived_from END,
    archived_from=CASE WHEN $2='archive' THEN state ELSE NULL END,
    revision=$3,updated_at=clock_timestamp() WHERE id=$1 RETURNING state`,
      [id, change.action, revision],
    )
    await leaderNotice(
      client,
      owner,
      id,
      previous.title,
      previous.needsLeader && !['completed', 'archived'].includes(rows[0]!.state),
    )
    await recordChange(client, owner, id, revision, 'state:' + rows[0]!.state, change.reason)
  }
  return { id, revision }
}
export async function releaseLeader(client: PoolClient, owner: TeamScope, employee: string) {
  const { rows } = await client.query<{
    id: string
    title: string
    state: string
    revision: number
  }>(
    'SELECT id,title,state,revision FROM projects WHERE workspace_id=$1 AND owner_id=$2 AND leader_id=$3 ORDER BY id FOR UPDATE',
    [owner.workspace.id, owner.userId, employee],
  )
  for (const p of rows) {
    await client.query(
      'UPDATE projects SET leader_id=NULL,needs_leader=true,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1',
      [p.id],
    )
    await leaderNotice(client, owner, p.id, p.title, !['completed', 'archived'].includes(p.state))
    await recordChange(client, owner, p.id, p.revision + 1, 'leader-unavailable', employee)
  }
}
