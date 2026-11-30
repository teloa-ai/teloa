import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type {
  ProjectDetail,
  ProjectMember,
  ProjectSummary,
  ProjectDirectoryQuery,
  ProjectDirectory,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { projectCommandReceipt } from '@teloa/protocol'
import { markTeamCoordinators, type TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { projectTaskProgress } from '../work-directory/index.ts'
import { ownedProjectReports } from '../deliveries/index.ts'
import { ownedProjectArtifactCopies } from '../publications/index.ts'

export const projectColumns = `p.id,p.title,p.goal,p.scope,p.out_of_scope AS "outOfScope",p.acceptance,p.due_date::text AS "dueDate",p.state,p.leader_id AS "leaderId",p.needs_leader AS "needsLeader",p.revision,p.created_at AS "createdAt",p.updated_at AS "updatedAt"`
export const memberColumns = `e.id,e.name,e.status,t.id AS "teamId",t.name AS "teamName",(t.archived_at IS NOT NULL) AS "teamArchived",
  (e.status='active' AND e.retirement_request IS NULL AND t.archived_at IS NULL) AS "canReceiveWork"`
export async function candidates(
  client: PoolClient,
  owner: TeamScope,
  ids?: string[],
  existingProject?: string,
): Promise<ProjectMember[]> {
  // Keep status and membership changes ordered. Employee suspension locks the same row before notifying projects.
  return (
    await client.query<ProjectMember>(
      'SELECT ' +
        memberColumns +
        ` FROM team_employees e JOIN visible_teams t ON t.id=e.team_id JOIN workspaces w ON w.id=t.workspace_id
    WHERE w.id=$1 AND w.owner_id=$2 AND NOT t.is_example AND ($3::uuid[] IS NULL OR e.id=ANY($3))
      AND ((e.status<>'retired' AND e.retirement_request IS NULL) OR EXISTS (
        SELECT 1 FROM project_members m WHERE m.project_id::text=$4 AND m.employee_id=e.id))
    ORDER BY e.id` +
        (ids ? ' FOR SHARE OF t,e' : ''),
      [owner.workspace.id, owner.userId, ids ?? null, existingProject ?? null],
    )
  ).rows
}
export async function projectRecord(
  client: PoolClient,
  owner: TeamScope,
  id: string,
  lock: boolean | 'snapshot' = false,
) {
  const row = (
    await client.query<ProjectSummary>(
      'SELECT ' +
        projectColumns +
        ' FROM projects p WHERE p.workspace_id=$1 AND p.owner_id=$2 AND p.id::text=$3' +
        (lock === 'snapshot' ? '' : lock ? ' FOR UPDATE' : ' FOR SHARE'),
      [owner.workspace.id, owner.userId, id],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'project_not_found')
  return row
}
export async function projectDetail(
  client: PoolClient,
  owner: TeamScope,
  id: string,
): Promise<ProjectDetail> {
  const project = await projectRecord(client, owner, id)
  const { rows } = await client.query<ProjectMember>(
    'SELECT ' +
      memberColumns +
      ` FROM project_members m JOIN team_employees e ON e.id=m.employee_id JOIN visible_teams t ON t.id=e.team_id AND t.workspace_id=$2 WHERE m.project_id=$1 ORDER BY t.name,e.name,e.id`,
    [id, owner.workspace.id],
  )
  const progress = await projectTaskProgress(client, owner, [id])
  const outputs = await client.query<ProjectDetail['outputs']>(
    `SELECT (SELECT count(*)::int FROM (${ownedProjectReports}) reports) AS reports,
       count(*) FILTER (WHERE withdrawn_at IS NULL)::int AS "availableCopies",
       count(*) FILTER (WHERE withdrawn_at IS NOT NULL)::int AS "withdrawnCopies"
     FROM (${ownedProjectArtifactCopies}) copies`,
    [id, owner.workspace.id, owner.userId],
  )
  return {
    ...project,
    members: await markTeamCoordinators(client, rows),
    progress: progress.get(id) ?? { completed: 0, total: 0, attention: 0 },
    outputs: outputs.rows[0]!,
  }
}
export async function directory(
  client: PoolClient,
  owner: TeamScope,
  q: ProjectDirectoryQuery,
): Promise<ProjectDirectory> {
  const { rows } = await client.query<{
    items: Omit<ProjectDirectory['items'][number], 'progress'>[]
    total: number
  }>(
    'WITH matches AS (SELECT ' +
      projectColumns +
      `,COALESCE(teams.items,'[]'::jsonb) AS teams
     FROM projects p LEFT JOIN LATERAL (
       SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name) ORDER BY t.name,t.id) AS items
       FROM visible_teams t WHERE t.workspace_id=p.workspace_id AND EXISTS (
         SELECT 1 FROM project_members m JOIN team_employees e ON e.id=m.employee_id WHERE m.project_id=p.id AND e.team_id=t.id)
     ) teams ON true WHERE p.workspace_id=$1 AND p.owner_id=$2 AND ($3='all' OR (p.state='archived')=($3='yes'))
       AND ($4::uuid IS NULL OR teams.items @> jsonb_build_array(jsonb_build_object('id',$4::uuid)))
       AND strpos(lower(p.title||' '||p.goal),lower($6))>0 AND ($7::text IS NULL OR p.state=$7)
     ),page AS (SELECT * FROM matches WHERE $5::uuid IS NULL OR id<$5 ORDER BY id DESC LIMIT 51)
     SELECT (SELECT count(*)::int FROM matches) AS total, COALESCE(jsonb_agg(to_jsonb(page) ORDER BY id DESC),'[]'::jsonb) AS items FROM page`,
    [
      owner.workspace.id,
      owner.userId,
      q.archived ?? (q.state ? 'all' : 'no'),
      q.team ?? null,
      q.cursor ?? null,
      q.q,
      q.state ?? null,
    ],
  )
  const { items, total } = rows[0]!,
    visible = items.slice(0, 50)
  const counts = await projectTaskProgress(
    client,
    owner,
    visible.map((p) => p.id),
  )
  return {
    items: visible.map((p) => ({
      ...p,
      progress: counts.get(p.id) ?? { completed: 0, total: 0, attention: 0 },
    })),
    total,
    next: items.length > 50 ? visible.at(-1)!.id : null,
  }
}
export async function commitProjectRequest<T>(
  client: PoolClient,
  owner: TeamScope,
  requestId: string,
  operation: object,
  write: () => Promise<{ projectId: string; receipt: T }>,
): Promise<T> {
  const digest = sha256(canonicalJson(operation))
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    owner.workspace.id + ':project:' + requestId,
  ])
  const prior = (
    await client.query<{ digest: string; receipt: T }>(
      'SELECT digest,receipt FROM project_requests WHERE workspace_id=$1 AND request_id=$2',
      [owner.workspace.id, requestId],
    )
  ).rows[0]
  if (prior) {
    if (prior.digest !== digest) throw new HttpError(409, 'project_request_changed')
    return prior.receipt
  }
  const { projectId, receipt } = await write()
  await client.query(
    'INSERT INTO project_requests(workspace_id,request_id,project_id,digest,receipt)VALUES($1,$2,$3,$4,$5)',
    [owner.workspace.id, requestId, projectId, digest, JSON.stringify(receipt)],
  )
  return receipt
}
export async function readProjectCommand(client: PoolClient, owner: TeamScope, requestId: string) {
  await client.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))', [
    owner.workspace.id + ':project:' + requestId,
  ])
  const { rows } = await client.query<{ requestId: string; digest: string; receipt: object }>(
    `SELECT r.request_id AS "requestId", r.digest, r.receipt
       FROM project_requests r JOIN projects p ON p.id=r.project_id AND p.workspace_id=r.workspace_id
       WHERE r.workspace_id=$1 AND p.owner_id=$2 AND r.request_id=$3 AND r.receipt->>'id'=p.id::text`,
    [owner.workspace.id, owner.userId, requestId],
  )
  if (!rows[0]) throw new HttpError(404, 'project_receipt_not_found')
  const { receipt, ...command } = rows[0]
  return projectCommandReceipt.parse({ ...receipt, ...command })
}
export async function recordChange(
  client: PoolClient,
  owner: TeamScope,
  id: string,
  revision: number,
  kind: string,
  summary: string,
) {
  await client.query(
    'INSERT INTO project_changes(id,project_id,revision,kind,summary)VALUES($1,$2,$3,$4,$5)',
    [randomUUID(), id, revision, kind, summary],
  )
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'projectChanged', projectId: id })
}
export async function leaderNotice(
  client: PoolClient,
  owner: TeamScope,
  id: string,
  title: string,
  needed: boolean,
) {
  const result = needed
    ? await client.query(
        `INSERT INTO attention_entries(id,owner_id,workspace_id,source_kind,source_id,category,title)
    VALUES($1,$2,$3,'project-leader',$4,'project-leader',$5) ON CONFLICT(workspace_id,source_kind,source_id) DO UPDATE SET resolved_at=NULL,title=EXCLUDED.title
    WHERE attention_entries.resolved_at IS NOT NULL OR attention_entries.title<>EXCLUDED.title`,
        [randomUUID(), owner.userId, owner.workspace.id, id, title],
      )
    : await client.query(
        "UPDATE attention_entries SET resolved_at=clock_timestamp() WHERE workspace_id=$1 AND owner_id=$2 AND source_kind='project-leader' AND source_id=$3 AND resolved_at IS NULL",
        [owner.workspace.id, owner.userId, id],
      )
  if (result.rowCount)
    await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
}
