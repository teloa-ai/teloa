import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  versionKey,
  type TeamResource,
  type AssignmentSummary,
  type DeliveryActor,
  type FollowUpGap,
  type WorkFollowUp,
  type WorkReport,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import { recordWorkRound } from '../work-rounds/index.ts'
import { retireTurns } from '../work-queue/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

import type { ReportStore } from './store.ts'

type Selection = { id: string; version: number }
const pending = "origin_accepted AND (decision IS NULL OR decision='reopened')"
export async function validateResolutions(
  client: PoolClient,
  task: AssignmentSummary,
  report: WorkReport,
) {
  const selected = report.resolutions ?? []
  if (!task.parentTaskId) {
    if (selected.length) throw new HttpError(422, 'follow_up_task_required')
    return
  }
  if (!selected.length) throw new HttpError(422, 'follow_up_evidence_required')
  const ids = selected.map((r) => r.gapId)
  const found = await client.query(
    'SELECT id FROM work_current_gaps WHERE child_task=$1 AND id=ANY($2::uuid[]) AND ' + pending,
    [task.taskId, ids],
  )
  if (found.rowCount !== ids.length) throw new HttpError(409, 'follow_up_gap_changed')
}
export async function readFollowUp(
  store: ReportStore,
  client: PoolClient,
  owner: TeamScope,
  task: AssignmentSummary,
  employee: string | null,
  through: string | null = null,
): Promise<WorkFollowUp> {
  const ctx = store.ctx
  const parent = task.parentTaskId ?? task.taskId
  const child = task.occurrence
    ? ((
        await client.query<{ task_id: string }>(
          'SELECT task_id FROM work_assignments WHERE parent_task=$1 AND team_id=$2',
          [parent, task.teamId],
        )
      ).rows[0]?.task_id ?? null)
    : ((
        await client.query<{ task_id: string }>(
          'SELECT child_task AS task_id FROM business_work_rounds WHERE task_id=$1 AND team_id=$2 AND ($3::bigint IS NULL OR position<=$3) ORDER BY position DESC LIMIT 1',
          [parent, task.teamId, through],
        )
      ).rows[0]?.task_id ?? null)
  if (child && employee) {
    await store.task(client, owner, task.teamId, task.parentTaskId ? parent : child, employee)
    const restricted = await client.query(
      'SELECT 1 FROM work_report_gaps g JOIN work_report_evidence e ON e.report_id=g.origin_report WHERE g.child_task=$1 LIMIT 1',
      [child],
    )
    if (restricted.rowCount && task.factId) {
      const fact = await ctx.businessRecords.fact(client, owner, task.teamId, task.factId)
      await ctx.recordVisibility.require(
        client,
        owner,
        task.teamId,
        employee,
        fact.recordTypeId,
        fact.sourceId,
        true,
      )
    }
    if (restricted.rowCount && task.occurrence) {
      const versions = await client.query<{ version: number }>(
        'SELECT DISTINCT r.version FROM work_report_versions r JOIN work_report_gaps g ON g.origin_report=r.id WHERE g.child_task=$1',
        [child],
      )
      const parentTask = await store.task(client, owner, task.teamId, parent, employee)
      for (const { version } of versions.rows)
        await store.detail(client, owner, parentTask, employee, version)
    }
  }
  const history =
    through === null
      ? 'work_current_gaps'
      : `(SELECT raw.*,h.origin_accepted,d.decision,d.report_id AS accepted_report,d.actor,d.reason,d.evidence
      FROM work_report_gaps raw JOIN LATERAL(SELECT * FROM work_gap_history WHERE gap_id=raw.id AND position<=$2 ORDER BY position DESC LIMIT 1)h ON true
      LEFT JOIN work_gap_decisions d ON d.id=h.decision_id)`
  const gaps = (
    await client.query<FollowUpGap>(
      `SELECT g.id,g.key,g.title,g.origin_report AS "originReportId",r.version AS "originVersion",
      CASE WHEN NOT g.origin_accepted THEN 'inactive' WHEN g.decision IS NULL OR g.decision='reopened' THEN 'open' ELSE g.decision END AS status,
      g.accepted_report AS "acceptedReportId",result.version AS "acceptedVersion",g.actor,g.reason,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',e.evidence_id,'recordVersionId',e.record_version,'digest',e.digest) ORDER BY e.ordinal)
        FROM work_report_evidence e WHERE e.report_id=g.accepted_report AND e.evidence_id=ANY(g.evidence)),'[]'::jsonb) AS evidence
      FROM ${history} g JOIN work_report_versions r ON r.id=g.origin_report LEFT JOIN work_report_versions result ON result.id=g.accepted_report
      WHERE g.child_task=$1 ORDER BY r.version,g.key`,
      through === null ? [child] : [child, through],
    )
  ).rows
  for (const gap of gaps)
    for (const ref of gap.evidence) {
      await ctx.evidence.verifyReference(client, owner, task.teamId, task.recordId, ref, employee)
    }
  return { parentTaskId: parent, taskId: child, round: task.round, gaps }
}
export async function acceptFollowUp(
  ctx: Context,
  client: PoolClient,
  owner: TeamScope,
  task: AssignmentSummary,
  selected: Selection,
  actor: DeliveryActor,
  reason: string,
) {
  const record = (
    await client.query<{
      gaps: WorkReport['gaps']
      resolutions: WorkReport['resolutions']
      basis: string
    }>('SELECT gaps,resolutions,basis FROM work_report_versions WHERE id=$1 AND task_id=$2', [
      selected.id,
      task.taskId,
    ])
  ).rows[0]!
  if (task.parentTaskId) {
    for (const item of record.resolutions ?? []) {
      const settled = await client.query(
        "INSERT INTO work_gap_decisions(gap_id,decision,report_id,evidence,actor,reason) SELECT id,'verified',$3,$4,$5,$6 FROM work_current_gaps WHERE child_task=$1 AND id=$2 AND " +
          pending,
        [task.taskId, item.gapId, selected.id, item.evidence, actor, reason],
      )
      if (!settled.rowCount) throw new HttpError(409, 'follow_up_gap_changed')
    }
    await recordWorkRound(client, task.parentTaskId)
    const remains = await client.query(
      'SELECT 1 FROM work_current_gaps WHERE child_task=$1 AND ' + pending + ' LIMIT 1',
      [task.taskId],
    )
    return remains.rowCount ? ('waiting' as const) : ('completed' as const)
  }
  if (record.gaps.length && task.planId) {
    const definition = (
      await client.query<{ definition: TeamResource }>(
        'SELECT definition FROM team_versions WHERE id=$1',
        [task.templateVersionId],
      )
    ).rows[0]!.definition
    const alias = definition.kind === 'task-template' && definition.definition.followUpOnGaps
    if (alias) {
      const dependency = definition.dependencies.find((d) => d.name === alias)?.resource
      const template =
        dependency &&
        (await ctx.teamResources.adopted(client, task.teamId)).find(
          (r) => versionKey(r.resource) === versionKey(dependency),
        )
      if (template?.resource.kind !== 'task-template')
        throw new HttpError(409, 'follow_up_template_missing')
      let child = (
        await client.query<{ task_id: string }>(
          'SELECT task_id FROM work_assignments WHERE parent_task=$1',
          [task.taskId],
        )
      ).rows[0]?.task_id
      if (!child) {
        const origin = task.occurrence
          ? { teamId: task.teamId, occurrenceId: task.occurrence.id }
          : await ctx.businessRecords.fact(client, owner, task.teamId, record.basis)
        child = (
          await ctx.assignments.create(
            client,
            owner,
            origin,
            {
              planId: task.planId,
              templateId: template.id,
              templateVersionId: template.versionId,
              employeeId: task.employeeId,
              title: template.resource.title,
              reviewer: task.reviewer,
            },
            undefined,
            false,
            undefined,
            task,
          )
        ).taskId
      }
      for (const { key, title } of record.gaps) {
        await client.query(
          'INSERT INTO work_report_gaps(id,child_task,origin_report,key,title)VALUES($1,$2,$3,$4,$5) ON CONFLICT(origin_report,key) DO NOTHING',
          [randomUUID(), child, selected.id, key, title],
        )
      }
      await client.query(
        "UPDATE work_tasks SET state='waiting' WHERE id=$1 AND state='completed' AND EXISTS (SELECT 1 FROM work_current_gaps WHERE child_task=$1 AND " +
          pending +
          ')',
        [child],
      )
    }
  }
  await recordWorkRound(client, task.taskId)
  return 'completed' as const
}

export async function endFollowUp(
  store: ReportStore,
  client: PoolClient,
  owner: TeamScope,
  task: AssignmentSummary,
  input: { requestId: string; gaps: string[]; reason: string },
) {
  const digest = sha256(canonicalJson({ task: task.taskId, input }))
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,108))', [
    owner.workspace.id + ':' + input.requestId,
  ])
  const saved = (
    await client.query<{ digest: string; receipt: WorkFollowUp }>(
      'SELECT digest,receipt FROM work_gap_requests WHERE workspace_id=$1 AND request_id=$2',
      [owner.workspace.id, input.requestId],
    )
  ).rows[0]
  if (saved) {
    if (saved.digest !== digest) throw new HttpError(409, 'follow_up_request_changed')
    return saved.receipt
  }
  if (!task.parentTaskId) throw new HttpError(409, 'follow_up_task_required')
  const changes = await client.query(
    "INSERT INTO work_gap_decisions(gap_id,decision,actor,reason) SELECT id,'ended',$3,$4 FROM work_current_gaps WHERE child_task=$1 AND id=ANY($2::uuid[]) AND " +
      pending,
    [task.taskId, input.gaps, { kind: 'owner', id: owner.userId }, input.reason],
  )
  if (changes.rowCount !== input.gaps.length) throw new HttpError(409, 'follow_up_gap_changed')
  // An in-flight submission can no longer be accepted as written if the owner closed one of its gaps.
  const superseded = await client.query<{ id: string }>(
    `UPDATE work_report_versions r SET status='superseded' WHERE task_id=$1 AND status='submitted' AND
    EXISTS(SELECT 1 FROM jsonb_array_elements(r.resolutions) item WHERE item->>'gapId'=ANY($2::text[])) RETURNING id`,
    [task.taskId, input.gaps],
  )
  if (superseded.rowCount) {
    const id = superseded.rows[0]!.id
    await client.query(
      "INSERT INTO work_report_decisions(report_id,decision,actor,reason)VALUES($1,'end-follow-up',$2,$3)",
      [id, { kind: 'owner', id: owner.userId }, input.reason],
    )
    await retireTurns(client, task.taskId, 'review', 'owner_ended_follow_up')
    await store.attention(client, owner, task, id, false)
    await client.query(
      "UPDATE work_tasks SET state='waiting' WHERE id=$1 AND state='awaiting-review'",
      [task.taskId],
    )
  }
  const result = await readFollowUp(store, client, owner, task, null)
  if (!result.gaps.some((g) => g.status === 'open')) {
    await client.query("UPDATE work_tasks SET state='completed' WHERE id=$1", [task.taskId])
    await retireTurns(client, task.taskId, null, 'owner_ended_follow_up')
    await client.query(
      "UPDATE attention_entries SET resolved_at=now() WHERE workspace_id=$1 AND source_kind='work-report' AND source_id IN(SELECT id FROM work_report_versions WHERE task_id=$2) AND resolved_at IS NULL",
      [owner.workspace.id, task.taskId],
    )
    await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
  }
  await recordWorkRound(client, task.parentTaskId)
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
  await client.query(
    'INSERT INTO work_gap_requests(workspace_id,request_id,digest,receipt) VALUES($1,$2,$3,$4)',
    [owner.workspace.id, input.requestId, digest, result],
  )
  return result
}
