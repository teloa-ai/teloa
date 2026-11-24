import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  CreateHandoff,
  HandoffEdition,
  SupplementHandoff,
  HandoffChange,
  AssignmentSummary,
  DeliveryActor,
} from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { once } from './requests.ts'
import { holdSource } from './hold.ts'
import { clearMaterialWait, requestMaterial, resumeWithMaterial } from './material-waits.ts'
import { resolveSourceUpdates } from './source-updates.ts'
import { event } from './access.ts'

function actor(owner: TeamScope): DeliveryActor {
  return { kind: 'owner', id: owner.userId }
}
export async function selectEdition(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  source: AssignmentSummary,
  share: HandoffEdition,
  sender: string | null,
) {
  const fact = share.factId
    ? await ctx.businessRecords.fact(client, owner, source.teamId, share.factId)
    : null
  if (fact) {
    if (
      fact.recordId !== source.recordId ||
      !share.fields.every((key) => Object.hasOwn(fact.fields, key))
    )
      throw new HttpError(422, 'handoff_fields_not_in_version')
    await ctx.recordVisibility.require(
      client,
      owner,
      source.teamId,
      sender,
      fact.recordTypeId,
      fact.sourceId,
    )
  }
  const report = share.report
    ? await ctx.workDeliveries.detail(client, owner, source, sender, share.report.version)
    : null
  if (report && report.id !== share.report?.id)
    throw new HttpError(409, 'handoff_report_version_changed')
  for (const ref of share.evidence) {
    const fromReport = report?.report.evidence.some(
      (e) =>
        e.id === ref.id && e.recordVersionId === ref.recordVersionId && e.digest === ref.digest,
    )
    if (!fromReport && (!fact || ref.recordVersionId !== fact.recordVersionId))
      throw new HttpError(422, 'handoff_evidence_not_in_version')
    await ctx.evidence.verifyReference(
      client,
      owner,
      source.teamId,
      fromReport ? null : fact!.recordId,
      ref,
      sender,
    )
  }
  return { fact, report }
}
async function addEdition(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  source: AssignmentSummary,
  id: string,
  share: HandoffEdition,
  sender: string | null,
) {
  const { fact, report } = await selectEdition(ctx, client, owner, source, share, sender)
  const edition = randomUUID()
  await client.query(
    `INSERT INTO work_handoff_editions(id,handoff_id,number,fact_id,field_names,report_id,include_body)
    SELECT $1,$2,COALESCE(MAX(number),0)+1,$3,$4,$5,$6 FROM work_handoff_editions WHERE handoff_id=$2`,
    [
      edition,
      id,
      fact?.id ?? null,
      share.fields,
      report?.id ?? null,
      share.report?.includeBody ?? false,
    ],
  )
  for (const ref of share.evidence) {
    await client.query(
      'INSERT INTO work_handoff_files(edition_id,evidence_id,record_version,digest)VALUES($1,$2,$3,$4)',
      [edition, ref.id, ref.recordVersionId, ref.digest],
    )
  }
  return edition
}
export function create(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  team: string,
  task: string,
  input: CreateHandoff,
) {
  return once(client, owner, input.requestId, { team, task, create: input }, async () => {
    const source = await ctx.workDeliveries.task(client, owner, team, task, null, true)
    return dispatch(ctx, client, owner, source, input, null, 'sender')
  })
}
export async function dispatch(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  source: AssignmentSummary,
  input: Omit<CreateHandoff, 'requestId'>,
  sender: string | null,
  reviewer: 'sender' | 'recipient',
) {
  let finalReportId: string | null = null
  if (input.finalReview) {
    const ref = input.share.report
    if (sender || source.state !== 'completed' || !ref)
      throw new HttpError(409, 'final_report_required')
    const accepted = await client.query(
      "SELECT 1 FROM work_report_versions WHERE task_id=$1 AND id=$2 AND version=$3 AND status='accepted' FOR SHARE",
      [source.taskId, ref.id, ref.version],
    )
    if (!accepted.rowCount) throw new HttpError(409, 'final_report_required')
    finalReportId = ref.id
  } else if (['cancelled', 'completed', 'paused'].includes(source.state))
    throw new HttpError(409, 'handoff_source_not_active')
  const target = (
    await client.query<{ teamId: string }>(
      `SELECT e.team_id AS "teamId" FROM team_employees e JOIN visible_teams t ON e.team_id=t.id
      WHERE e.id=$1 AND e.status='active' AND e.retirement_request IS NULL AND t.workspace_id=$2 AND NOT t.is_example AND t.archived_at IS NULL FOR SHARE OF t,e`,
      [input.employeeId, owner.workspace.id],
    )
  ).rows[0]
  if (!target) throw new HttpError(404, 'handoff_recipient_missing')
  if (target.teamId === source.teamId) throw new HttpError(422, 'handoff_requires_another_team')
  if (input.projectId) {
    const project = (
      await client.query<{ state: string }>(
        'SELECT state FROM projects WHERE id=$1 AND workspace_id=$2 AND owner_id=$3 FOR SHARE',
        [input.projectId, owner.workspace.id, owner.userId],
      )
    ).rows[0]
    if (!project) throw new HttpError(404, 'project_not_found')
    if (['archived', 'completed'].includes(project.state))
      throw new HttpError(409, 'project_closed')
    await ctx.projectAssignments.requireMember(
      client,
      owner,
      input.projectId,
      input.employeeId,
      target.teamId,
    )
  }
  await ctx.teamAccess.employeeAccounts(client, owner, target.teamId, input.employeeId)
  const child = await ctx.assignments.direct(
    client,
    owner,
    target.teamId,
    input.employeeId,
    input.title,
    { kind: 'handoff', projectId: input.projectId, goal: input.goal, criteria: input.criteria },
    undefined,
    sender
      ? { kind: 'employee', employeeId: reviewer === 'recipient' ? input.employeeId : sender }
      : { kind: 'owner' },
  )
  const id = child.brief!.id
  await client.query(
    'INSERT INTO work_handoffs(id,workspace_id,source_task,child_task,sender_employee,final_report_id)VALUES($1,$2,$3,$4,$5,$6)',
    [id, owner.workspace.id, source.taskId, child.taskId, sender, finalReportId],
  )
  const edition = await addEdition(ctx, client, owner, source, id, input.share, sender)
  if (!finalReportId) await holdSource(client, owner, source.taskId, source.state)
  await event(
    client,
    id,
    'assigned',
    input.goal,
    sender ? { kind: 'employee', id: sender } : actor(owner),
  )
  return { id, childTask: child.taskId, sourceTask: source.taskId, edition, revision: 1 }
}
export function change(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  id: string,
  input: SupplementHandoff | HandoffChange,
) {
  return once(client, owner, input.requestId, { id, input }, async () => {
    // Worker decisions also lock the child before changing a handoff.
    await client.query(
      'SELECT t.id FROM work_tasks t JOIN work_handoffs h ON h.child_task=t.id WHERE h.workspace_id=$1 AND h.id::text=$2 FOR NO KEY UPDATE OF t',
      [owner.workspace.id, id],
    )
    const h = await ctx.handoffAccess.record(client, owner, id, true)
    if (h.revision !== input.expectedRevision) throw new HttpError(409, 'handoff_changed')
    if ('share' in input) {
      const source = await ctx.workDeliveries.task(client, owner, h.sourceTeam, h.sourceTask, null)
      const edition = await addEdition(ctx, client, owner, source, id, input.share, null)
      if (input.share.factId)
        await resolveSourceUpdates(client, owner, id, 'shared', input.reason, {
          factId: input.share.factId,
          edition,
        })
      const turn = await clearMaterialWait(client, owner, h.id)
      if (turn) await resumeWithMaterial(client, owner, h, turn, edition)
      await event(client, id, 'supplemented', input.reason, actor(owner))
    } else {
      const action = input.action
      if (action.kind === 'request-material')
        await requestMaterial(client, owner, h, input.reason, null)
      if (action.kind === 'withdraw-edition') {
        const res = await client.query(
          'UPDATE work_handoff_editions SET active=false WHERE id=$1 AND handoff_id=$2 AND active',
          [action.editionId, id],
        )
        if (!res.rowCount) throw new HttpError(404, 'handoff_edition_not_visible')
      } else if (action.kind === 'withdraw-file') {
        const res = await client.query(
          'UPDATE work_handoff_files f SET active=false FROM work_handoff_editions e WHERE f.edition_id=e.id AND e.handoff_id=$1 AND e.id=$2 AND f.evidence_id=$3 AND f.active AND e.active',
          [id, action.editionId, action.evidenceId],
        )
        if (!res.rowCount) throw new HttpError(404, 'handoff_file_not_visible')
      }
      if (action.kind === 'keep-source') {
        await resolveSourceUpdates(client, owner, id, 'kept', input.reason, {
          notice: action.noticeId,
        })
        return { id, revision: h.revision }
      }
      await event(client, id, action.kind, input.reason, actor(owner))
    }
    await client.query('UPDATE work_handoffs SET revision=revision+1 WHERE id=$1', [id])
    return { id, revision: h.revision + 1 }
  })
}
