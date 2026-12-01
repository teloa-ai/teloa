import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type {
  ProjectAdjustment,
  ProjectAdjustmentDetail,
  ProjectAdjustmentReceipt,
  ProjectAdjustmentSettings,
  ProjectFields,
  ReviewProjectAdjustment,
  SubmitProjectAdjustment,
} from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { projectMilestones, recordMilestonePlanChange, writeMilestonePlan } from './milestones.ts'
import { applyProjectChange } from './settings.ts'
import { candidates, commitProjectRequest, projectRecord } from './store.ts'

const adjustmentColumns = `id,project_id AS "projectId",project_revision AS "projectRevision",author_id AS "authorId",
  previous,settings,reason,impact,status,created_at AS "createdAt",review`

type Project = Awaited<ReturnType<typeof projectRecord>>
type MilestoneDrafts = NonNullable<ProjectAdjustmentSettings['milestones']>

function planSnapshot(stages: MilestoneDrafts) {
  return stages.map(({ id, title, acceptance, taskIds }) => ({
    id,
    title,
    acceptance,
    taskIds: taskIds && [...taskIds].sort(),
  }))
}

function plansMatch(previous: MilestoneDrafts | undefined, current: MilestoneDrafts) {
  return (
    !!previous && JSON.stringify(planSnapshot(previous)) === JSON.stringify(planSnapshot(current))
  )
}

async function editablePlan(client: PoolClient, owner: TeamScope, project: Project) {
  const { rows } = await client.query<{ id: string; final: boolean }>(
    'SELECT DISTINCT milestone_id AS id,final FROM project_milestone_deliveries WHERE project_id=$1',
    [project.id],
  )
  if (rows.some((stage) => stage.final)) throw new HttpError(409, 'project_milestone_plan_fixed')
  if (project.state !== 'planning' && project.state !== 'running')
    throw new HttpError(409, 'project_closed')
  const { milestones } = await projectMilestones(client, owner, project.id)
  return { milestones, fixedStages: new Set(rows.map((stage) => stage.id)) }
}

function requireFixedStages(
  previous: MilestoneDrafts,
  next: MilestoneDrafts,
  fixedStages: ReadonlySet<string>,
) {
  if (!fixedStages.size) return
  const fixed = (stages: MilestoneDrafts) =>
    stages.filter((stage) => stage.id && fixedStages.has(stage.id))
  const finalId = next.at(-1)?.id
  if (!plansMatch(fixed(previous), fixed(next)) || (finalId && fixedStages.has(finalId)))
    throw new HttpError(409, 'project_milestone_fixed')
}

async function draftPlan(
  client: PoolClient,
  owner: TeamScope,
  project: Project,
  drafts: MilestoneDrafts,
) {
  const { milestones, fixedStages } = await editablePlan(client, owner, project)
  const existing = new Map(
    milestones.filter((stage) => !stage.implicit).map((stage) => [stage.id, stage]),
  )
  const next = drafts.map(({ id, title, acceptance, taskIds }) => {
    const stage = id ? existing.get(id) : undefined
    if (id && !stage) throw new HttpError(404, 'project_milestone_not_found')
    return { id: id ?? randomUUID(), title, acceptance, taskIds: taskIds ?? stage?.taskIds ?? [] }
  })
  requireFixedStages(milestones, next, fixedStages)
  const ids = next.flatMap((stage) => stage.taskIds)
  if (ids.length !== new Set(ids).size) throw new HttpError(409, 'project_task_multiple_milestones')
  if (ids.length) {
    const available = await client.query(
      `SELECT a.task_id FROM work_assignments a JOIN work_briefs b ON b.id=a.brief_id AND b.team_id=a.team_id
       JOIN visible_teams t ON t.id=a.team_id AND t.workspace_id=$3
       WHERE b.project_id=$1 AND a.task_id=ANY($2::uuid[])`,
      [project.id, ids, owner.workspace.id],
    )
    if (available.rowCount !== ids.length) throw new HttpError(404, 'project_task_not_found')
  }
  return { previous: planSnapshot(milestones), next }
}

async function projectFields(
  client: PoolClient,
  project: Awaited<ReturnType<typeof projectRecord>>,
): Promise<ProjectFields> {
  const { rows: members } = await client.query<{ employeeId: string }>(
    'SELECT employee_id AS "employeeId" FROM project_members WHERE project_id=$1 ORDER BY employee_id',
    [project.id],
  )
  return {
    title: project.title,
    goal: project.goal,
    scope: project.scope,
    outOfScope: project.outOfScope,
    acceptance: project.acceptance,
    dueDate: project.dueDate,
    employeeIds: members.map((member) => member.employeeId),
    leaderId: project.leaderId,
  }
}

export async function projectAdjustment(
  client: PoolClient,
  owner: TeamScope,
  projectId: string,
  id: string,
): Promise<ProjectAdjustmentDetail> {
  const project = await projectRecord(client, owner, projectId)
  const adjustment = await readAdjustment(client, project.id, id)
  const members = await client.query<ProjectAdjustmentDetail['members'][number]>(
    `SELECT e.id,e.name FROM team_employees e JOIN visible_teams t ON t.id=e.team_id
     WHERE t.workspace_id=$1 AND e.id=ANY($2::uuid[])`,
    [
      owner.workspace.id,
      [
        adjustment.authorId,
        ...(adjustment.previous.employeeIds ?? []),
        ...(adjustment.settings.employeeIds ?? []),
      ],
    ],
  )
  const tasks = await client.query<ProjectAdjustmentDetail['tasks'][number]>(
    `SELECT t.id,t.team_id AS "teamId",t.title FROM work_tasks t JOIN work_assignments a ON a.task_id=t.id AND a.team_id=t.team_id
     JOIN work_briefs b ON b.id=a.brief_id AND b.team_id=a.team_id
     WHERE b.project_id=$1 AND t.id=ANY($2::uuid[])`,
    [
      project.id,
      [
        ...adjustment.impact.taskIds,
        ...[adjustment.previous.milestones, adjustment.settings.milestones].flatMap(
          (stages) => stages?.flatMap((stage) => stage.taskIds ?? []) ?? [],
        ),
      ],
    ],
  )
  return {
    ...adjustment,
    currentRevision: project.revision,
    ...(adjustment.status === 'proposed' && adjustment.settings.milestones
      ? {
          milestonePlanChanged: !plansMatch(
            adjustment.previous.milestones,
            (await projectMilestones(client, owner, project.id)).milestones,
          ),
        }
      : {}),
    members: members.rows,
    tasks: tasks.rows,
  }
}

async function readAdjustment(client: PoolClient, project: string, id: string, write = false) {
  const { rows } = await client.query<ProjectAdjustment>(
    `SELECT ${adjustmentColumns} FROM project_adjustments WHERE project_id=$1 AND id::text=$2` +
      (write ? ' FOR UPDATE' : ''),
    [project, id],
  )
  if (!rows[0]) throw new HttpError(404, 'project_adjustment_not_found')
  return rows[0]
}

export async function projectAdjustments(
  client: PoolClient,
  owner: TeamScope,
  projectId: string,
  before: string | null,
) {
  const project = await projectRecord(client, owner, projectId)
  if (before) await readAdjustment(client, project.id, before)
  const { rows } = await client.query<
    Omit<ProjectAdjustment, 'previous' | 'settings' | 'impact' | 'review'>
  >(
    `WITH anchor AS (SELECT created_at,id FROM project_adjustments WHERE project_id=$1 AND id=$2)
     SELECT id,project_id AS "projectId",project_revision AS "projectRevision",author_id AS "authorId",
       status,reason,created_at AS "createdAt" FROM project_adjustments
     WHERE project_id=$1 AND ($2::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM anchor))
     ORDER BY created_at DESC,id DESC LIMIT 21`,
    [project.id, before],
  )
  const items = rows.slice(0, 20)
  return { items, next: rows.length > 20 ? items.at(-1)!.id : null }
}

export function decideAdjustment(
  client: PoolClient,
  owner: TeamScope,
  projectId: string,
  adjustmentId: string,
  { requestId, ...input }: ReviewProjectAdjustment,
): Promise<ProjectAdjustmentReceipt> {
  return commitProjectRequest(
    client,
    owner,
    requestId,
    { kind: 'review-adjustment', projectId, adjustmentId, ...input },
    async () => {
      const project = await projectRecord(client, owner, projectId, 'snapshot')
      const adjustment = await readAdjustment(client, project.id, adjustmentId, true)
      if (adjustment.status !== 'proposed') throw new HttpError(409, 'project_adjustment_changed')
      let applied: number | null = null
      if (input.decision === 'adopt') {
        if (project.revision !== adjustment.projectRevision)
          throw new HttpError(409, 'project_changed')
        if (project.state === 'completed' || project.state === 'archived')
          throw new HttpError(409, 'project_closed')
        const { milestones, ...settings } = adjustment.settings
        if (Object.keys(settings).length) {
          const fields = await projectFields(client, project)
          fields.goal = settings.goal ?? fields.goal
          fields.scope = settings.scope ?? fields.scope
          fields.outOfScope = settings.outOfScope ?? fields.outOfScope
          if (settings.dueDate !== undefined) fields.dueDate = settings.dueDate
          fields.employeeIds = settings.employeeIds ?? fields.employeeIds
          // Removing the former lead hands the project back to the owner through the normal settings path.
          if (fields.leaderId && !fields.employeeIds.includes(fields.leaderId))
            fields.leaderId = null
          const result = await applyProjectChange(client, owner, project.id, {
            expectedRevision: adjustment.projectRevision,
            change: { kind: 'settings', fields },
          })
          applied = result.revision
        }
        if (milestones) {
          const current = await projectRecord(client, owner, project.id, true)
          if (current.revision !== (applied ?? adjustment.projectRevision))
            throw new HttpError(409, 'project_changed')
          const { milestones: previous, fixedStages } = await editablePlan(client, owner, current)
          if (!plansMatch(adjustment.previous.milestones, previous))
            throw new HttpError(409, 'project_changed')
          const next = milestones.map((stage) => ({ ...stage, taskIds: stage.taskIds ?? [] }))
          requireFixedStages(previous, next, fixedStages)
          await writeMilestonePlan(client, owner, project.id, next, fixedStages)
          applied ??= await recordMilestonePlanChange(client, owner, current)
        }
      }
      const status = input.decision === 'adopt' ? 'adopted' : 'returned'
      await client.query(
        `UPDATE project_adjustments SET status=$2,review=jsonb_build_object('reviewerId',$3::uuid,'reason',$4::text,
       'reviewedAt',clock_timestamp(),'appliedRevision',$5::integer) WHERE id=$1`,
        [adjustment.id, status, owner.userId, input.reason, applied],
      )
      await client.query('UPDATE attention_entries SET resolved_at=clock_timestamp() WHERE id=$1', [
        adjustment.id,
      ])
      await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
      return {
        projectId: project.id,
        receipt: {
          id: project.id,
          revision: applied ?? project.revision,
          adjustmentId: adjustment.id,
        },
      }
    },
  )
}

/** The caller has authenticated the employee and supplies their project membership pinned at input. */
export function proposeAdjustment(
  client: PoolClient,
  owner: TeamScope,
  projectId: string,
  actor: { id: string; membership: string },
  { requestId, ...input }: SubmitProjectAdjustment,
  executionId?: string,
): Promise<ProjectAdjustmentReceipt> {
  return commitProjectRequest(
    client,
    owner,
    requestId,
    { kind: 'propose-adjustment', projectId, actor, ...input },
    async () => {
      const [employee] = await candidates(client, owner, [actor.id])
      const project = await projectRecord(client, owner, projectId, true)
      const member = await client.query(
        'SELECT 1 FROM project_members WHERE project_id=$1 AND employee_id=$2 AND membership_id=$3',
        [project.id, actor.id, actor.membership],
      )
      if (!employee?.canReceiveWork || project.leaderId !== actor.id || !member.rowCount)
        throw new HttpError(403, 'project_adjustment_leader_required')
      if (project.state === 'archived' || project.state === 'completed')
        throw new HttpError(409, 'project_closed')
      if (project.revision !== input.expectedRevision) throw new HttpError(409, 'project_changed')
      if (input.impact.taskIds.length) {
        const tasks = await client.query(
          `SELECT a.task_id FROM work_assignments a JOIN work_briefs b ON b.id=a.brief_id AND b.team_id=a.team_id
         WHERE b.project_id=$1 AND a.task_id=ANY($2::uuid[])`,
          [project.id, input.impact.taskIds],
        )
        if (tasks.rowCount !== input.impact.taskIds.length)
          throw new HttpError(404, 'project_task_not_found')
      }
      const { milestones, ...settings } = input.settings
      const current = await projectFields(client, project)
      const previous: ProjectAdjustmentSettings = Object.fromEntries(
        Object.keys(settings).map((key) => [key, current[key as keyof typeof settings]]),
      )
      const plan = milestones ? await draftPlan(client, owner, project, milestones) : undefined
      if (plan) previous.milestones = plan.previous
      const id = randomUUID()
      await client.query(
        `INSERT INTO project_adjustments(id,project_id,project_revision,author_id,previous,settings,reason,impact,status,dialogue_execution_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,'proposed',$9)`,
        [
          id,
          project.id,
          project.revision,
          actor.id,
          JSON.stringify(previous),
          JSON.stringify(plan ? { ...settings, milestones: plan.next } : settings),
          input.reason,
          JSON.stringify(input.impact),
          executionId ?? null,
        ],
      )
      await client.query(
        `INSERT INTO attention_entries(id,owner_id,workspace_id,source_kind,source_id,category,title)
       VALUES($1,$2,$3,'project-adjustment',$1,'review',$4)`,
        [id, owner.userId, owner.workspace.id, project.title],
      )
      await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
      return {
        projectId: project.id,
        receipt: { id: project.id, revision: project.revision, adjustmentId: id },
      }
    },
  )
}
