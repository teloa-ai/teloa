import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { OpenEmployeeDialogue } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'

export async function member(c: PoolClient, owner: TeamScope, team: string, employee: string) {
  const row = (
    await c.query<{
      id: string
      name: string
      team: string
      teamName: string
      status: string
      retiring: boolean
      archived: boolean
    }>(
      `SELECT e.id,e.name,t.id AS team,t.name AS "teamName",e.status,e.retirement_request IS NOT NULL AS retiring,t.archived_at IS NOT NULL AS archived
     FROM team_employees e JOIN visible_teams t ON t.id=e.team_id JOIN workspaces w ON w.id=t.workspace_id
     WHERE e.id::text=$1 AND t.id::text=$2 AND w.id=$3 AND w.owner_id=$4 AND NOT t.is_example FOR SHARE OF e,t`,
      [employee, team, owner.workspace.id, owner.userId],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'employee_not_found')
  return row
}
async function projectMember(
  c: PoolClient,
  owner: TeamScope,
  project: string,
  employee: string,
  lock: boolean,
) {
  const row = (
    await c.query<{
      id: string
      title: string
      goal: string
      scope: string
      acceptance: string
      state: string
      revision: number
      membership: string
      leaderId: string | null
    }>(
      `SELECT p.id,p.title,p.goal,p.scope,p.acceptance,p.state,p.revision,p.leader_id AS "leaderId",m.membership_id AS membership
     FROM projects p JOIN project_members m ON m.project_id=p.id
     WHERE p.id=$1 AND p.workspace_id=$2 AND p.owner_id=$3 AND m.employee_id=$4` +
        (lock ? ' FOR SHARE OF p,m' : ''),
      [project, owner.workspace.id, owner.userId, employee],
    )
  ).rows[0]
  if (!row) throw new HttpError(403, 'employee_not_project_member')
  if (row.state === 'archived') throw new HttpError(409, 'project_archived')
  return row
}
export async function activeMember(
  c: PoolClient,
  owner: TeamScope,
  team: string,
  employee: string,
  project: string | null,
  existingExecution = false,
  lockProject = true,
) {
  const person = await member(c, owner, team, employee)
  if (person.archived || person.status !== 'active' || (person.retiring && !existingExecution))
    throw new HttpError(409, 'employee_unavailable')
  const projectContext = project
    ? await projectMember(c, owner, project, employee, lockProject)
    : null
  return { person, project: projectContext }
}
export async function dialogue(c: PoolClient, owner: TeamScope, id: string) {
  const row = (
    await c.query<{
      employee: string
      team: string
      project: string | null
      environment: string | null
    }>(
      `SELECT d.employee_id AS employee,p.team_id AS team,d.project_id AS project,e.environment_id AS environment
     FROM employee_dialogues d JOIN directory_conversations v ON v.id=d.conversation_id JOIN team_employees p ON p.id=d.employee_id
     LEFT JOIN team_environments e ON e.team_id=p.team_id WHERE v.id::text=$1 AND v.owner_id=$2 AND v.workspace_id=$3 FOR SHARE OF d,p`,
      [id, owner.userId, owner.workspace.id],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'employee_dialogue_not_found')
  return row
}
export async function openDialogue(
  c: PoolClient,
  owner: TeamScope,
  team: string,
  employee: string,
  input: OpenEmployeeDialogue,
) {
  const project = input.projectId ?? null,
    digest = sha256(
      canonicalJson([
        team,
        employee,
        project,
        input.mode,
        ...(input.projectOptions ? [input.projectOptions] : []),
      ]),
    )
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    owner.workspace.id + ':employee-dialogue:' + input.requestId,
  ])
  const receipt = (
    await c.query<{ id: string; digest: string }>(
      'SELECT conversation_id AS id,digest FROM employee_dialogue_requests WHERE workspace_id=$1 AND request_id=$2',
      [owner.workspace.id, input.requestId],
    )
  ).rows[0]
  if (receipt) {
    if (receipt.digest !== digest) throw new HttpError(409, 'dialogue_request_changed')
    return { id: receipt.id }
  }
  await member(c, owner, team, employee)
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    owner.workspace.id + ':employee-dialogue:' + employee + ':' + (project ?? ''),
  ])
  let id: string | undefined
  if (input.mode === 'recent')
    id = (
      await c.query<{ id: string }>(
        `SELECT v.id FROM employee_dialogues d JOIN conversations v ON v.id=d.conversation_id AND v.archived_at IS NULL
     WHERE v.owner_id=$1 AND v.workspace_id=$2 AND d.employee_id=$3 AND d.project_id IS NOT DISTINCT FROM $4::uuid
     ORDER BY coalesce((SELECT max(created_at) FROM conversation_messages m WHERE m.conversation_id=v.id),v.created_at) DESC,v.id LIMIT 1`,
        [owner.userId, owner.workspace.id, employee, project],
      )
    ).rows[0]?.id
  if (!id) {
    const current = await activeMember(c, owner, team, employee, project)
    if (current.project?.state === 'completed' && current.project.leaderId !== employee)
      throw new HttpError(409, 'project_closed')
    id = randomUUID()
    await c.query(
      'INSERT INTO conversations(id,owner_id,workspace_id,owner_title) VALUES($1,$2,$3,$4)',
      [id, owner.userId, owner.workspace.id, input.projectOptions?.title ?? null],
    )
    await c.query(
      'INSERT INTO employee_dialogues(conversation_id,employee_id,project_id,include_project_memory)VALUES($1,$2,$3,$4)',
      [id, employee, project, input.projectOptions?.includeMemory ?? true],
    )
    await appendWorkbenchChange(c, owner.workspace.id, { kind: 'conversationDirectoryChanged' })
  }
  await c.query(
    'INSERT INTO employee_dialogue_requests(workspace_id,request_id,conversation_id,digest)VALUES($1,$2,$3,$4)',
    [owner.workspace.id, input.requestId, id, digest],
  )
  return { id }
}

/** Reading prior owner-visible messages is independent of sending new content to the employee. */
export async function requireActiveParent(c: PoolClient, owner: TeamScope, id: string) {
  const row = (
    await c.query<{ employee: string; team: string; project: string | null }>(
      `SELECT e.id AS employee,e.team_id AS team,d.project_id AS project FROM employee_dialogues d JOIN team_employees e ON e.id=d.employee_id
     JOIN conversations v ON v.id=d.conversation_id WHERE d.conversation_id::text=$1 AND v.owner_id=$2 AND v.workspace_id=$3`,
      [id, owner.userId, owner.workspace.id],
    )
  ).rows[0]
  if (row) await activeMember(c, owner, row.team, row.employee, row.project)
}
