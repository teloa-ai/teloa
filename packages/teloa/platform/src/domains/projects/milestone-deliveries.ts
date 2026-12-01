import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type {
  MilestoneDelivery,
  MilestoneDeliveryHistory,
  MilestoneDeliveryReceipt,
  ProjectSummary,
  ReviewMilestoneDelivery,
  SubmitMilestoneDelivery,
} from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import {
  candidates,
  commitProjectRequest,
  leaderNotice,
  projectRecord,
  recordChange,
} from './store.ts'

const deliveryColumns = `id,project_id AS "projectId",milestone_id AS "milestoneId",version,title,body,criteria,author,final,status,created_at AS "createdAt",review`

async function milestoneDefinition(client: PoolClient, project: ProjectSummary, milestone: string) {
  const { rows } = await client.query<{ id: string; acceptance: string; final: boolean }>(
    `SELECT id,acceptance,NOT EXISTS(SELECT 1 FROM project_milestones later
       WHERE later.project_id=s.project_id AND later.position>s.position) AS final
     FROM project_milestones s WHERE s.project_id=$1 ORDER BY position`,
    [project.id],
  )
  if (!rows.length && milestone === project.id)
    return { stageId: null, acceptance: project.acceptance, final: true }
  const stage = rows.find((row) => row.id === milestone)
  if (!stage) throw new HttpError(404, 'project_milestone_not_found')
  return { stageId: stage.id, acceptance: stage.acceptance, final: stage.final }
}

export async function milestoneDelivery(
  client: PoolClient,
  owner: TeamScope,
  projectId: string,
  id: string,
): Promise<MilestoneDelivery> {
  const project = await projectRecord(client, owner, projectId)
  const { rows } = await client.query<Omit<MilestoneDelivery, 'reports'>>(
    `SELECT ${deliveryColumns} FROM project_milestone_deliveries WHERE project_id=$1 AND id::text=$2`,
    [project.id, id],
  )
  if (!rows[0]) throw new HttpError(404, 'milestone_delivery_not_found')
  const reports = await client.query<MilestoneDelivery['reports'][number]>(
    `SELECT r.id AS "reportId",r.version,r.title,a.task_id AS "taskId",a.team_id AS "teamId"
       FROM project_milestone_delivery_reports evidence JOIN work_report_versions r ON r.id=evidence.report_id
       JOIN work_assignments a ON a.task_id=r.task_id JOIN visible_teams t ON t.id=a.team_id AND t.workspace_id=$2
       WHERE evidence.delivery_id=$1 ORDER BY evidence.ordinal`,
    [id, owner.workspace.id],
  )
  return { ...rows[0], reports: reports.rows }
}

export async function milestoneDeliveryHistory(
  client: PoolClient,
  owner: TeamScope,
  projectId: string,
  milestone: string,
  before: number | null,
): Promise<MilestoneDeliveryHistory> {
  const project = await projectRecord(client, owner, projectId)
  await milestoneDefinition(client, project, milestone)
  const { rows } = await client.query<
    Pick<MilestoneDelivery, 'id' | 'version' | 'title' | 'final' | 'status' | 'createdAt'>
  >(
    `SELECT id,version,title,final,status,created_at AS "createdAt" FROM project_milestone_deliveries
     WHERE project_id=$1 AND milestone_id=$2 AND ($3::integer IS NULL OR version<$3) ORDER BY version DESC LIMIT 21`,
    [project.id, milestone, before],
  )
  const items = rows.slice(0, 20)
  return { items, next: rows.length > 20 ? items.at(-1)!.version : null }
}

async function updateMilestoneState(
  client: PoolClient,
  owner: TeamScope,
  project: ProjectSummary,
  kind: string,
  title: string,
) {
  const { rows } = await client.query<{ state: 'running' | 'review' | 'completed' }>(
    `WITH arranged AS (SELECT id,position FROM project_milestones WHERE project_id=$1),
      stages AS (SELECT id,NOT EXISTS(SELECT 1 FROM arranged later WHERE later.position>s.position) AS final
        FROM arranged s UNION ALL SELECT $1::uuid,true WHERE NOT EXISTS(SELECT 1 FROM arranged)),
      outcomes AS (SELECT s.final,COALESCE(d.status,'missing') AS status FROM stages s LEFT JOIN LATERAL
        (SELECT status FROM project_milestone_deliveries WHERE project_id=$1 AND milestone_id=s.id ORDER BY version DESC LIMIT 1) d ON true)
     SELECT CASE WHEN bool_or(final AND status='submitted') THEN 'review'
       WHEN bool_and(status='accepted') THEN 'completed' ELSE 'running' END AS state FROM outcomes`,
    [project.id],
  )
  const state = rows[0]!.state
  const revision = project.revision + 1
  await client.query(
    'UPDATE projects SET state=$2,revision=$3,updated_at=clock_timestamp() WHERE id=$1',
    [project.id, state, revision],
  )
  if (state === 'completed') await leaderNotice(client, owner, project.id, project.title, false)
  await recordChange(client, owner, project.id, revision, kind, title)
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
  return revision
}

/** Employee callers supply the identity already bound to an issued project execution. */
export function submitProjectMilestone(
  client: PoolClient,
  owner: TeamScope,
  projectId: string,
  milestone: string,
  actor: MilestoneDelivery['author'],
  { requestId, ...input }: SubmitMilestoneDelivery,
  dialogue?: { executionId: string; authorizeEvidence: () => Promise<void> },
): Promise<MilestoneDeliveryReceipt> {
  return commitProjectRequest(
    client,
    owner,
    requestId,
    { kind: 'submit-milestone', projectId, milestone, actor, ...input },
    async () => {
      const staff = actor.kind === 'employee' ? await candidates(client, owner, [actor.id]) : []
      const project = await projectRecord(client, owner, projectId, true)
      const canSubmit =
        actor.kind === 'employee'
          ? !!staff[0]?.canReceiveWork && project.leaderId === actor.id
          : actor.id === owner.userId && project.leaderId === null
      if (!canSubmit) throw new HttpError(403, 'milestone_leader_required')
      if (project.state === 'archived' || project.state === 'completed')
        throw new HttpError(409, 'project_closed')
      if (input.expectedRevision !== project.revision) throw new HttpError(409, 'project_changed')
      const stage = await milestoneDefinition(client, project, milestone)
      const prior = (
        await client.query<{ version: number; status: MilestoneDelivery['status'] }>(
          `SELECT version,status FROM project_milestone_deliveries WHERE project_id=$1 AND milestone_id=$2 ORDER BY version DESC LIMIT 1`,
          [project.id, milestone],
        )
      ).rows[0]
      if ((prior?.version ?? 0) !== input.baseVersion || (prior && prior.status !== 'returned'))
        throw new HttpError(409, 'milestone_delivery_changed')
      await dialogue?.authorizeEvidence()
      const deliveryId = randomUUID(),
        version = input.baseVersion + 1
      const criteria = stage.acceptance
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
      await client.query(
        `INSERT INTO project_milestone_deliveries(id,project_id,milestone_id,stage_id,version,title,body,criteria,author,final,status,dialogue_execution_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'submitted',$11)`,
        [
          deliveryId,
          project.id,
          milestone,
          stage.stageId,
          version,
          input.title,
          input.body,
          JSON.stringify(criteria),
          JSON.stringify(actor),
          stage.final,
          dialogue?.executionId ?? null,
        ],
      )
      if (input.reports.length) {
        const result = await client.query(
          `INSERT INTO project_milestone_delivery_reports(delivery_id,ordinal,report_id)
         SELECT $1,i.ordinal,r.id FROM jsonb_to_recordset($2::jsonb) AS i(task uuid,version integer,ordinal integer)
         JOIN work_report_versions r ON r.task_id=i.task AND r.version=i.version
         JOIN work_assignments a ON a.task_id=r.task_id
         JOIN work_briefs b ON b.id=a.brief_id AND b.team_id=a.team_id
         JOIN visible_teams t ON t.id=a.team_id AND t.workspace_id=$4 WHERE b.project_id=$3`,
          [
            deliveryId,
            JSON.stringify(
              input.reports.map(({ taskId, version }, ordinal) => ({
                task: taskId,
                version,
                ordinal,
              })),
            ),
            project.id,
            owner.workspace.id,
          ],
        )
        if (result.rowCount !== input.reports.length)
          throw new HttpError(404, 'milestone_report_not_found')
      }
      await client.query(
        `INSERT INTO attention_entries(id,owner_id,workspace_id,source_kind,source_id,category,title)
       VALUES($1,$2,$3,'project-milestone',$1,'review',$4)`,
        [deliveryId, owner.userId, owner.workspace.id, input.title],
      )
      const revision = await updateMilestoneState(
        client,
        owner,
        project,
        'milestone-submitted',
        input.title,
      )
      return { projectId: project.id, receipt: { id: project.id, revision, deliveryId, version } }
    },
  )
}

export function decideProjectMilestone(
  client: PoolClient,
  owner: TeamScope,
  projectId: string,
  id: string,
  { requestId, ...input }: ReviewMilestoneDelivery,
): Promise<MilestoneDeliveryReceipt> {
  return commitProjectRequest(
    client,
    owner,
    requestId,
    { kind: 'review-milestone', projectId, id, ...input },
    async () => {
      const project = await projectRecord(client, owner, projectId, true)
      if (project.state === 'archived') throw new HttpError(409, 'project_closed')
      const { rows } = await client.query<
        Pick<MilestoneDelivery, 'version' | 'title' | 'criteria' | 'status'>
      >(
        'SELECT version,title,criteria,status FROM project_milestone_deliveries WHERE project_id=$1 AND id::text=$2',
        [project.id, id],
      )
      const delivery = rows[0]
      if (!delivery) throw new HttpError(404, 'milestone_delivery_not_found')
      if (delivery.status !== 'submitted') throw new HttpError(409, 'milestone_delivery_changed')
      if (
        input.checks.length !== delivery.criteria.length ||
        (input.decision === 'accept' && input.checks.some((checked) => !checked))
      )
        throw new HttpError(422, 'milestone_criteria_unchecked')
      const status = input.decision === 'accept' ? 'accepted' : 'returned'
      await client.query(
        `UPDATE project_milestone_deliveries SET status=$2,review=jsonb_build_object('reviewerId',$3::uuid,
       'checks',$4::jsonb,'reason',$5::text,'reviewedAt',clock_timestamp()) WHERE id::text=$1`,
        [id, status, owner.userId, JSON.stringify(input.checks), input.reason],
      )
      await client.query(
        'UPDATE attention_entries SET resolved_at=clock_timestamp() WHERE id::text=$1',
        [id],
      )
      const revision = await updateMilestoneState(
        client,
        owner,
        project,
        'milestone-' + status,
        delivery.title,
      )
      return {
        projectId: project.id,
        receipt: { id: project.id, revision, deliveryId: id, version: delivery.version },
      }
    },
  )
}
