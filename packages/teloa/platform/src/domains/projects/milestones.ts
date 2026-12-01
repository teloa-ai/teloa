import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { ConfirmProjectMilestones, ProjectMilestonePlan } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { commitProjectRequest, projectRecord, recordChange } from './store.ts'

export async function projectMilestones(
  client: PoolClient,
  owner: TeamScope,
  id: string,
): Promise<ProjectMilestonePlan> {
  const project = await projectRecord(client, owner, id)
  const { rows: definitions } = await client.query<{
    id: string
    title: string
    acceptance: string
  }>('SELECT id,title,acceptance FROM project_milestones WHERE project_id=$1 ORDER BY position', [
    project.id,
  ])
  const { rows: tasks } = await client.query<{ id: string; milestone: string | null }>(
    `SELECT a.task_id AS id,m.milestone_id AS milestone FROM work_assignments a
     JOIN work_briefs b ON b.id=a.brief_id AND b.team_id=a.team_id
     JOIN visible_teams t ON t.id=a.team_id AND t.workspace_id=$2
     LEFT JOIN project_milestone_tasks m ON m.task_id=a.task_id AND m.project_id=b.project_id
     WHERE b.project_id=$1 ORDER BY a.task_id`,
    [project.id, owner.workspace.id],
  )
  const byMilestone = new Map<string | null, string[]>()
  for (const task of tasks) {
    const selected = byMilestone.get(task.milestone)
    if (selected) selected.push(task.id)
    else byMilestone.set(task.milestone, [task.id])
  }
  const unassigned = byMilestone.get(null) ?? []
  const canArrange =
    (project.state === 'planning' || project.state === 'running') &&
    !definitions.length &&
    !(await hasMilestoneDeliveries(client, id))
  return {
    projectId: project.id,
    revision: project.revision,
    canArrange,
    milestones: definitions.length
      ? definitions.map((stage, position) => ({
          ...stage,
          implicit: false,
          final: position === definitions.length - 1,
          taskIds: byMilestone.get(stage.id) ?? [],
        }))
      : [
          {
            id: project.id,
            title: project.title,
            acceptance: project.acceptance,
            implicit: true,
            final: true,
            taskIds: unassigned,
          },
        ],
    unassignedTaskIds: definitions.length ? unassigned : [],
  }
}

async function hasMilestoneDeliveries(client: PoolClient, project: string) {
  const { rows } = await client.query<{ exists: boolean }>(
    'SELECT EXISTS(SELECT 1 FROM project_milestone_deliveries WHERE project_id=$1)',
    [project],
  )
  return rows[0]!.exists
}

type MilestoneDraft = ConfirmProjectMilestones['milestones'][number] & {
  id?: string | undefined
}

/** The caller locks the project and validates its submitted stages before saving the plan. */
export async function writeMilestonePlan(
  client: PoolClient,
  owner: TeamScope,
  id: string,
  milestones: MilestoneDraft[],
  fixedStages: ReadonlySet<string> = new Set(),
) {
  const stages = milestones.map((stage, position) => ({
    ...stage,
    id: stage.id ?? randomUUID(),
    position,
  }))
  await client.query('DELETE FROM project_milestones WHERE project_id=$1 AND id<>ALL($2::uuid[])', [
    id,
    stages.map((stage) => stage.id),
  ])
  // Move the retained positions out of the way before assigning their new order.
  await client.query(
    `UPDATE project_milestones SET position=position+(
       SELECT COALESCE(max(position),-1)+1 FROM project_milestones WHERE project_id=$1
     ) WHERE project_id=$1`,
    [id],
  )
  const saved = await client.query(
    `INSERT INTO project_milestones(id,project_id,position,title,acceptance)
     SELECT id,$1,position,title,acceptance FROM jsonb_to_recordset($2::jsonb)
       AS s(id uuid,position integer,title text,acceptance text)
     ON CONFLICT(id) DO UPDATE SET position=excluded.position,title=excluded.title,acceptance=excluded.acceptance
       WHERE project_milestones.project_id=excluded.project_id`,
    [id, JSON.stringify(stages)],
  )
  if (saved.rowCount !== stages.length) throw new HttpError(409, 'project_changed')
  await client.query(
    'DELETE FROM project_milestone_tasks WHERE project_id=$1 AND milestone_id<>ALL($2::uuid[])',
    [id, [...fixedStages]],
  )
  const links = stages
    .filter((stage) => !fixedStages.has(stage.id))
    .flatMap((stage) => stage.taskIds.map((taskId) => ({ stage: stage.id, task: taskId })))
  if (!links.length) return
  const result = await client.query(
    `INSERT INTO project_milestone_tasks(project_id,milestone_id,task_id)
     SELECT b.project_id,link.stage,a.task_id FROM jsonb_to_recordset($2::jsonb) AS link(stage uuid,task uuid)
     JOIN work_assignments a ON a.task_id=link.task JOIN work_briefs b ON b.id=a.brief_id AND b.team_id=a.team_id
     JOIN visible_teams t ON t.id=a.team_id AND t.workspace_id=$3 WHERE b.project_id=$1`,
    [id, JSON.stringify(links), owner.workspace.id],
  )
  if (result.rowCount !== links.length) throw new HttpError(404, 'project_task_not_found')
}

export async function recordMilestonePlanChange(
  client: PoolClient,
  owner: TeamScope,
  project: Awaited<ReturnType<typeof projectRecord>>,
) {
  const revision = project.revision + 1
  await client.query('UPDATE projects SET revision=$2,updated_at=clock_timestamp() WHERE id=$1', [
    project.id,
    revision,
  ])
  await recordChange(client, owner, project.id, revision, 'milestones', project.title)
  return revision
}

export function confirmMilestones(
  client: PoolClient,
  owner: TeamScope,
  id: string,
  { requestId, ...input }: ConfirmProjectMilestones,
) {
  return commitProjectRequest(
    client,
    owner,
    requestId,
    { kind: 'milestones', id, ...input },
    async () => {
      const project = await projectRecord(client, owner, id, true)
      if (project.revision !== input.expectedRevision) throw new HttpError(409, 'project_changed')
      if (project.state !== 'planning' && project.state !== 'running')
        throw new HttpError(409, 'project_closed')
      if (
        (await client.query('SELECT 1 FROM project_milestones WHERE project_id=$1 LIMIT 1', [id]))
          .rowCount ||
        (await hasMilestoneDeliveries(client, id))
      )
        throw new HttpError(409, 'project_milestones_require_adjustment')
      await writeMilestonePlan(client, owner, id, input.milestones)
      const revision = await recordMilestonePlanChange(client, owner, project)
      return { projectId: id, receipt: { id, revision } }
    },
  )
}

export async function selectedMilestone(client: PoolClient, project: string, id: string) {
  const { rows } = await client.query<{ explicit: boolean; selected: boolean | null }>(
    'SELECT count(*)>0 AS explicit,bool_or(id=$2) AS selected FROM project_milestones WHERE project_id=$1',
    [project, id],
  )
  if (rows[0]?.selected) return id
  if (!rows[0]?.explicit && id === project) return null
  throw new HttpError(404, 'project_milestone_not_found')
}
